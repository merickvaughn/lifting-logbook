import { Injectable, Logger } from '@nestjs/common';
import type {
  MacrocycleStatus,
  NextMacrocycleMax,
  NextMacrocycleMaxSource,
  NextMacrocycleResponse,
  StartNextMacrocycleRequest,
} from '@lifting-logbook/types';
import {
  currentMaxLookup,
  liftIdFor,
  macrocycleLengthError,
  toIsoDate,
  type MacrocycleDashboard,
  type TrainingMax,
} from '@lifting-logbook/core';
import { RepositoryBundle } from '../ports';
import { InvalidRequestError, RequestConflictError } from '../ports/errors';
import { dashboardOrNull, lockForMacrocycleWrite, notCurrent } from './macrocycle-history.util';
import { liftNamesOf } from './effective-slot-map.util';
import {
  buildHistoryEntries,
  type ChosenMax,
  MacrocycleGenerationResult,
  MacrocycleGenerationService,
  round2dp,
  withChosenMaxes,
} from './macrocycle-generation.service';
import { assertOwnsProgram } from './program.pipe';

interface Candidate {
  weight: number;
  /** Newer wins. On the same program the recalculation counts as now, as the start stores it. */
  at: number;
  source: NextMacrocycleMaxSource;
}

/**
 * The next macrocycle, on the lifter's program or another (#2316): what it would start from, and
 * starting it. A training max belongs to the lift (#2319), so the preview suggests each lift's
 * newest max in any program until the data model stores one per lift.
 */
@Injectable()
export class NextMacrocycleService {
  private readonly logger = new Logger(NextMacrocycleService.name);

  constructor(private readonly generation: MacrocycleGenerationService) {}

  async preview(repos: RepositoryBundle, program: string, from: string): Promise<NextMacrocycleResponse> {
    await assertOwnsProgram(repos, program);
    const [ending, target, spec, allMaxes, customLifts] = await Promise.all([
      dashboardOrNull(repos, from),
      program === from ? Promise.resolve(null) : dashboardOrNull(repos, program),
      repos.liftingProgramSpec.getProgramSpec(program),
      repos.trainingMax.getAllTrainingMaxes(),
      repos.customLift.list(),
    ]);
    const maxesOf = (p: string): TrainingMax[] =>
      allMaxes.filter((m) => m.program === p).map(({ lift, weight, dateUpdated }) => ({ lift, weight, dateUpdated }));

    const candidates = new Map<string, Candidate[]>();
    const add = (lift: string, candidate: Candidate) => {
      const id = liftIdFor(lift);
      candidates.set(id, [...(candidates.get(id) ?? []), candidate]);
    };
    for (const max of allMaxes) {
      add(max.lift, {
        weight: max.weight,
        at: max.dateUpdated.getTime(),
        source: { kind: 'stored', program: max.program, date: toIsoDate(max.dateUpdated) },
      });
    }
    // Only a max the end moves is a recalculation; one it leaves is the stored max. Newer sets can
    // still reach the same weight again, and the end then stores it with their date.
    const addRecalculated = async (ended: string, dashboard: MacrocycleDashboard) => {
      const stored = maxesOf(ended);
      // By the exact name: a lift stored under two spellings comes back as two rows, and only the
      // newer can have moved.
      const weightBefore = new Map(stored.map((max) => [max.lift, max.weight]));
      const recalculated = await this.generation.previewEndOfMacrocycleMaxes(repos, dashboard, stored, customLifts);
      for (const max of recalculated) {
        const before = weightBefore.get(max.lift);
        const moved = before === undefined || round2dp(before) !== round2dp(max.weight);
        add(max.lift, {
          weight: max.weight,
          at: moved && program === from ? Number.POSITIVE_INFINITY : max.dateUpdated.getTime(),
          source: moved
            ? { kind: 'recalculated', program: ended, macrocycleNum: dashboard.macrocycleNum }
            : { kind: 'stored', program: ended, date: toIsoDate(max.dateUpdated) },
        });
      }
    };
    // A switch ends both programs' macrocycles (#2366), and either can hold the lifter's latest sets,
    // so each recalculated max is as new as the set that moved it.
    if (ending) await addRecalculated(from, ending);
    if (target) await addRecalculated(program, target);

    // The program's planned lifts in plan order, then any it has a max for and doesn't plan.
    const lifts = new Map<string, string>();
    for (const row of spec) {
      if (row.lift.startsWith('complex:')) continue;
      const id = liftIdFor(row.lift);
      if (!lifts.has(id)) lifts.set(id, row.lift);
    }
    const targetMaxes = maxesOf(program);
    const storedFor = currentMaxLookup(targetMaxes);
    for (const max of targetMaxes) {
      const id = liftIdFor(max.lift);
      if (!lifts.has(id)) lifts.set(id, max.lift);
    }

    const names = liftNamesOf(customLifts);
    const maxes: NextMacrocycleMax[] = [...lifts].map(([id, specLift]) => {
      const stored = storedFor(specLift);
      const newest = (candidates.get(id) ?? []).reduce<Candidate | null>(
        (best, c) => (best === null || newer(c, best, program) ? c : best),
        null,
      );
      return {
        // A stored max's spelling is what its sets and the settings page match on.
        lift: stored?.lift ?? specLift,
        name: names.get(id) ?? specLift,
        stored: stored ? stored.weight : null,
        suggested: newest && { weight: newest.weight, source: newest.source },
        unit: 'lbs',
      };
    });
    return {
      program,
      ending: ending && { program: from, macrocycleNum: ending.macrocycleNum },
      alsoEnding: target && { program, macrocycleNum: target.macrocycleNum },
      maxes,
    };
  }

  /**
   * Ends `fromProgram`'s current macrocycle, if any, and starts `program`'s next one, as one
   * request: its writes share the request's transaction, so a failure leaves nothing written.
   * When `program` is another program that still has a current macrocycle, that one ends too.
   */
  async start(
    repos: RepositoryBundle,
    dto: StartNextMacrocycleRequest,
  ): Promise<{ activeProgram: string; endedStatus: MacrocycleStatus | null } & Omit<MacrocycleGenerationResult, 'endedStatus'>> {
    const { fromProgram, program, macrocycleDate } = dto;
    const chosen: readonly ChosenMax[] = dto.trainingMaxes ?? [];
    await assertOwnsProgram(repos, program);
    const { lengthWeeks } = dto;
    if (lengthWeeks !== undefined) {
      const refused = macrocycleLengthError(program, await repos.liftingProgramSpec.getProgramSpec(program), lengthWeeks);
      if (refused) throw new InvalidRequestError(refused);
    }
    await lockForMacrocycleWrite(repos);
    const { activeProgram } = await repos.userSettings.getSettings();
    if (activeProgram && activeProgram !== fromProgram) throw activeProgramChanged();
    const ending = await dashboardOrNull(repos, fromProgram);
    assertCurrent(fromProgram, ending, dto.expectedMacrocycleNum);

    let target = ending;
    let leftStatus: MacrocycleStatus | null = null;
    if (program !== fromProgram) {
      target = await dashboardOrNull(repos, program);
      assertCurrent(program, target, dto.expectedTargetMacrocycleNum);
      if (ending) leftStatus = await this.generation.endMacrocycle(repos, fromProgram, new Date(macrocycleDate));
    }
    const result = target
      ? await this.generation.startNewMacrocycle(repos, program, { macrocycleDate, ...(lengthWeeks !== undefined && { lengthWeeks }) }, undefined, chosen)
      : await this.startFirst(repos, program, macrocycleDate, chosen, lengthWeeks);
    await repos.userSettings.upsertSettings({ activeProgram: program });
    // On a switch the start may also end a macrocycle the target program still had. The lifter
    // asked to end `fromProgram`'s, so that one's status is the answer.
    const endedStatus = program === fromProgram ? (result.endedStatus ?? null) : leftStatus;

    this.logger.log(
      {
        program,
        fromProgram,
        switched: program !== fromProgram,
        // Absent when that program had no current macrocycle to end.
        endedMacrocycleNum: ending?.macrocycleNum,
        alsoEndedMacrocycleNum: program === fromProgram ? undefined : target?.macrocycleNum,
        macrocycleNum: result.dashboard.macrocycleNum,
        chosenMaxes: chosen.length,
        // Absent when the macrocycle runs its program's own length (#2675).
        lengthWeeks,
      },
      'Started the next macrocycle (#2316)',
    );
    return { activeProgram: program, ...result, endedStatus };
  }

  /**
   * The program's first macrocycle, or its next after one that ended: nothing recalculates, so
   * the chosen maxes are stored as they are, each change a history entry dated the start.
   */
  private async startFirst(
    repos: RepositoryBundle,
    program: string,
    macrocycleDate: string,
    chosen: readonly ChosenMax[],
    lengthWeeks: number | undefined,
  ): Promise<MacrocycleGenerationResult> {
    const result = await this.generation.initializeFirstMacrocycle(repos, program, { macrocycleDate, ...(lengthWeeks !== undefined && { lengthWeeks }) });
    if (chosen.length > 0) {
      const date = result.dashboard.macrocycleDate;
      const before = await repos.trainingMax.getTrainingMaxes(program);
      const after = withChosenMaxes(before, chosen, date);
      const entries = buildHistoryEntries(before, after, date, 'program');
      if (entries.length > 0) {
        const changed = new Set(entries.map((e) => e.lift));
        await repos.trainingMax.saveTrainingMaxes(program, after.filter((m) => changed.has(m.lift)));
        await repos.trainingMaxHistory.appendHistoryEntries(program, entries);
      }
    }
    return result;
  }
}

/** Equal dates go to the program being started, so the order the maxes were read in can't decide. */
function newer(c: Candidate, best: Candidate, program: string): boolean {
  if (c.at !== best.at) return c.at > best.at;
  return c.source.program === program && best.source.program !== program;
}

/**
 * The request names the macrocycle it believes `program` has current, or none. Anything else is a
 * 409 `macrocycle-not-current`, so a stale page can't end a macrocycle the lifter didn't see.
 */
function assertCurrent(program: string, current: MacrocycleDashboard | null, expected: number | undefined): void {
  if (current?.macrocycleNum === expected) return;
  if (current) throw notCurrent(program, current.macrocycleNum);
  throw new RequestConflictError(
    `'${program}' has no current macrocycle now. Reload the page to see it.`,
    { code: 'macrocycle-not-current', fields: { macrocycleNum: null } },
  );
}

function activeProgramChanged(): RequestConflictError {
  return new RequestConflictError(
    'Your active program changed since this page loaded. Reload the page to see it.',
    { code: 'data-changed' },
  );
}
