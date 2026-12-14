import { ForbiddenException, Injectable } from '@nestjs/common';
import type {
  NextMacrocycleMax,
  NextMacrocycleMaxSource,
  NextMacrocycleResponse,
  StartNextMacrocycleRequest,
} from '@lifting-logbook/types';
import { liftIdFor, toIsoDate, type MacrocycleDashboard, type TrainingMax } from '@lifting-logbook/core';
import { RepositoryBundle } from '../ports';
import { dashboardOrNull, lockForMacrocycleWrite, notCurrent } from './macrocycle-history.util';
import { liftNamesFor } from './effective-slot-map.util';
import { buildHistoryEntries, MacrocycleGenerationResult, MacrocycleGenerationService } from './macrocycle-generation.service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Candidate {
  weight: number;
  /** Newer wins; a recalculation counts as now, so it beats every stored max. */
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
  constructor(private readonly generation: MacrocycleGenerationService) {}

  async preview(repos: RepositoryBundle, program: string, from: string): Promise<NextMacrocycleResponse> {
    await assertOwnsProgram(repos, program);
    const ending = await dashboardOrNull(repos, from);
    const [spec, targetMaxes, allMaxes, names, recalculated] = await Promise.all([
      repos.liftingProgramSpec.getProgramSpec(program),
      repos.trainingMax.getTrainingMaxes(program),
      repos.trainingMax.getAllTrainingMaxes(),
      liftNamesFor(repos),
      ending ? this.generation.previewEndOfMacrocycleMaxes(repos, from) : Promise.resolve([]),
    ]);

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
    if (ending) {
      for (const max of recalculated) {
        add(max.lift, {
          weight: max.weight,
          at: Number.POSITIVE_INFINITY,
          source: { kind: 'recalculated', program: from, macrocycleNum: ending.macrocycleNum },
        });
      }
    }

    // The program's planned lifts in plan order, then any it has a max for and doesn't plan.
    const lifts = new Map<string, string>();
    for (const row of spec) {
      if (row.lift.startsWith('complex:')) continue;
      const id = liftIdFor(row.lift);
      if (!lifts.has(id)) lifts.set(id, row.lift);
    }
    const storedById = new Map(targetMaxes.map((m) => [liftIdFor(m.lift), m]));
    for (const [id, max] of storedById) if (!lifts.has(id)) lifts.set(id, max.lift);

    const maxes: NextMacrocycleMax[] = [...lifts].map(([id, specLift]) => {
      const stored = storedById.get(id);
      const newest = (candidates.get(id) ?? []).reduce<Candidate | null>(
        (best, c) => (best === null || c.at > best.at ? c : best),
        null,
      );
      return {
        // A stored max's spelling is what its sets and the settings page match on.
        lift: stored?.lift ?? specLift,
        name: names.get(id) ?? specLift,
        stored: stored?.weight ?? null,
        suggested: newest && { weight: newest.weight, source: newest.source },
        unit: 'lbs',
      };
    });
    return {
      program,
      ending: ending && { program: from, macrocycleNum: ending.macrocycleNum },
      maxes,
    };
  }

  /**
   * Ends `fromProgram`'s current macrocycle, if any, and starts `program`'s next one, as one
   * request: its writes share the request's transaction, so a failure leaves nothing written.
   */
  async start(
    repos: RepositoryBundle,
    dto: StartNextMacrocycleRequest,
  ): Promise<{ activeProgram: string } & MacrocycleGenerationResult> {
    const { fromProgram, program, macrocycleDate } = dto;
    await assertOwnsProgram(repos, program);
    await lockForMacrocycleWrite(repos);
    const ending = await dashboardOrNull(repos, fromProgram);
    if (dto.expectedMacrocycleNum !== undefined && ending?.macrocycleNum !== dto.expectedMacrocycleNum) {
      throw notCurrent(fromProgram, ending?.macrocycleNum ?? 0);
    }

    let result: MacrocycleGenerationResult;
    if (program === fromProgram) {
      result = await this.startOn(repos, program, macrocycleDate, ending);
    } else {
      if (ending) await this.generation.endMacrocycle(repos, fromProgram, new Date(macrocycleDate));
      result = await this.startOn(repos, program, macrocycleDate, await dashboardOrNull(repos, program));
    }

    if (dto.trainingMaxes && dto.trainingMaxes.length > 0) {
      await saveChosenMaxes(repos, program, dto.trainingMaxes, result.dashboard.macrocycleDate);
    }
    await repos.userSettings.upsertSettings({ activeProgram: program });
    return { activeProgram: program, ...result };
  }

  /** The program's next macrocycle after its current one, or its first when none is current. */
  private startOn(
    repos: RepositoryBundle,
    program: string,
    macrocycleDate: string,
    current: MacrocycleDashboard | null,
  ): Promise<MacrocycleGenerationResult> {
    return current
      ? this.generation.startNewMacrocycle(repos, program, { macrocycleDate })
      : this.generation.initializeFirstMacrocycle(repos, program, { macrocycleDate });
  }
}

/** A custom program is the caller's, or a 403 that doesn't confirm it exists (as `switch` does). */
async function assertOwnsProgram(repos: RepositoryBundle, program: string): Promise<void> {
  if (UUID_PATTERN.test(program) && !(await repos.customProgram.exists(program))) {
    throw new ForbiddenException('Program not found');
  }
}

/**
 * The lifter's chosen maxes, stored over the recalculation. Only a changed weight is an update
 * (as PATCH training-maxes does, #1118), and each change is a history entry dated the start.
 */
async function saveChosenMaxes(
  repos: RepositoryBundle,
  program: string,
  chosen: NonNullable<StartNextMacrocycleRequest['trainingMaxes']>,
  date: Date,
): Promise<void> {
  const before = await repos.trainingMax.getTrainingMaxes(program);
  const byId = new Map(before.map((m) => [liftIdFor(m.lift), m]));
  const now = new Date();
  const changed: TrainingMax[] = [];
  for (const { lift, weight } of chosen) {
    const existing = byId.get(liftIdFor(lift));
    if (existing?.weight === weight) continue;
    changed.push({ lift: existing?.lift ?? lift, weight, dateUpdated: now });
  }
  if (changed.length === 0) return;
  await repos.trainingMax.saveTrainingMaxes(program, changed);
  const entries = buildHistoryEntries(before, changed, date, 'program');
  if (entries.length > 0) await repos.trainingMaxHistory.appendHistoryEntries(program, entries);
}
