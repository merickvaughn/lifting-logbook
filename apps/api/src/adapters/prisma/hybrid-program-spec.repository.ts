import {
  LiftingProgramSpec,
  classifyAndCount,
  formatGroupTiming,
  keptGroupTiming,
  keptSetReps,
  programSpecNaturalKey,
  parseProgramSpecNaturalKey,
  programSpecRowKind,
  normalizeAmrap,
  storedActivation,
  withLengthWeeks,
} from '@lifting-logbook/core';
import {
  ILiftingProgramSpecRepository,
  SaveProgramSpecResult,
} from '../../ports/ILiftingProgramSpecRepository';
import { PrismaClient } from '@prisma/client';
import { assertGroupsHaveMembers, assertOneWarmUpBasis, programWarmUpBasis, rowsAfterImport, toLiftingSpec } from '../../custom-programs/custom-program-rows';
import { InMemoryLiftingProgramSpecRepository } from '../in-memory/lifting-program-spec.adapter';
import { lastSetJson } from './custom-program.repository';
import { IMPORT_BATCH_TX_OPTIONS, runInteractive } from './prisma-tx.util';
import { InvalidRequestError, RecordNotFoundError } from '../../ports/errors';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An imported row's group timing as the column stores it (#2064): core keptGroupTiming, the rule
 * `rowsAfterImport` checks, written as core formatGroupTiming's text, or null for none.
 */
function storedTimingText(r: LiftingProgramSpec, stored: LiftingProgramSpec | undefined): string | null {
  const group = r.group === undefined ? stored?.group : r.group;
  const timing = keptGroupTiming(r.groupTiming, stored?.groupTiming, group, stored?.group);
  return timing && formatGroupTiming(timing);
}

/** The 400 for a built-in program: its spec is immutable seed data. */
function assertCustomProgram(program: string): void {
  if (!UUID_PATTERN.test(program)) {
    throw new InvalidRequestError('Program spec import requires a custom program');
  }
}

export class HybridLiftingProgramSpecRepository implements ILiftingProgramSpecRepository {
  // The built-in spec data is user-independent. It defaults to a fresh in-memory
  // repo for standalone construction (tests), but the factory injects a shared
  // instance so the seed map is built once per process rather than per request.
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
    private readonly inMemory: ILiftingProgramSpecRepository = new InMemoryLiftingProgramSpecRepository(),
  ) {}

  async getProgramSpec(program: string): Promise<LiftingProgramSpec[]> {
    if (UUID_PATTERN.test(program)) {
      return this.getCustomSpec(program);
    }
    return this.inMemory.getProgramSpec(program);
  }

  private async getCustomSpec(id: string): Promise<LiftingProgramSpec[]> {
    // Guard on the owning program's userId — a bare where:{ programId } would let
    // any authenticated user read another user's custom program spec by UUID.
    const program = await this.prisma.customProgram.findFirst({
      where: { id, userId: this.userId },
      select: { lengthWeeks: true, specs: { orderBy: [{ week: 'asc' }, { order: 'asc' }] } },
    });
    if (!program) return [];
    // The program's length rides on its rows, so every `programLengthWeeks(program, spec)`
    // reader tiles the block to it (#1552).
    return withLengthWeeks(program.specs.map((s) => toLiftingSpec(s)), program.lengthWeeks);
  }

  async assertWritable(program: string): Promise<void> {
    assertCustomProgram(program);
    await this.assertOwned(this.prisma, program);
  }

  /** The 404 for a custom program this user doesn't own. */
  private async assertOwned(client: Pick<PrismaClient, 'customProgram'>, program: string): Promise<void> {
    const owner = await client.customProgram.findFirst({
      where: { id: program, userId: this.userId },
      select: { id: true },
    });
    if (!owner) throw new RecordNotFoundError(`Custom program ${program} not found`);
  }

  /**
   * Idempotently writes spec rows for a custom program (see interface docs).
   * Built-in templates are immutable seed data and are rejected.
   *
   * Classifies each row against a single up-front snapshot read and writes via an
   * `upsert` on the `(programId, week, offset, lift, order)` unique constraint
   * (issue #488), so an identical re-import yields `created: 0` and two concurrent
   * imports racing past the same snapshot cannot both create a duplicate row — the
   * loser updates instead of hitting a unique violation. Shares the classify/dedupe/
   * tally loop and the program-spec classifier with the preview path and the
   * in-memory adapter (issue #532), so preview and commit can never disagree on
   * counts. Named `saveProgramSpec` (vs `importTrainingMaxes`/`importGoals`)
   * intentionally — see the asymmetry note on the port interface.
   */
  async saveProgramSpec(
    program: string,
    rows: LiftingProgramSpec[],
  ): Promise<SaveProgramSpecResult> {
    // Before the transaction, so a built-in program never opens one.
    assertCustomProgram(program);

    return runInteractive(
      this.prisma,
      async (tx) => {
        await this.assertOwned(tx, program);

        // One up-front read instead of a per-row findFirst (#532): the natural-key
        // unique index (#488) makes the upsert race-safe, so the find-then-write per
        // row — and its hand-duplicated where-clause — is no longer needed.
        const existingRows = await tx.customProgramSpec.findMany({
          where: { programId: program },
        });
        const existingByKey = new Map(
          existingRows.map((row) => [programSpecNaturalKey(row), toLiftingSpec(row)]),
        );
        const programBasis = programWarmUpBasis(existingByKey.values());
        // A row's basis to write: its own, else for a new row the program's; undefined keeps the stored.
        const basisOf = (r: LiftingProgramSpec) =>
          r.warmUpBasis !== undefined || existingByKey.has(programSpecNaturalKey(r)) ? r.warmUpBasis : programBasis;
        // Before any write, so a refused import changes nothing (#1739).
        const after = rowsAfterImport(existingByKey, rows);
        assertGroupsHaveMembers(after);
        assertOneWarmUpBasis(after);

        // Counts are best-effort under a same-program concurrent-import race: a row the
        // snapshot classified as `create` whose upsert actually updated a row a racing
        // import just inserted still tallies as `created`. The data outcome is correct
        // (the unique index prevents duplicates); only the created/updated split can skew
        // in that rare window. importTrainingMaxes/importGoals share this property.
        return classifyAndCount(
          rows,
          (r) => programSpecNaturalKey(r),
          (r) => programSpecRowKind(r, existingByKey),
          (r, _kind, key) => {
            const data = {
              programId: program,
              week: r.week,
              offset: r.offset,
              lift: r.lift,
              increment: r.increment,
              order: r.order,
              sets: r.sets,
              reps: r.reps,
              amrap: normalizeAmrap(r.amrap),
              warmUpPct: r.warmUpPct,
              wtDecrementPct: r.wtDecrementPct,
              // A name or nothing (#973), as `storedRow` stores for every other custom-program write.
              activation: storedActivation(r.activation),
              weekType: r.weekType ?? null,
              // A file with no `Load %` column leaves `loadPct` out, so the upsert keeps a stored
              // value on update (#1526); a blank cell is null and clears it.
              ...(r.loadPct !== undefined && { loadPct: r.loadPct }),
              // `holdsMax` the same way for a file with no `Holds Max?` column (#1527).
              // Stored as true or null, one meaning for "moves the max", as the in-memory adapter.
              ...(r.holdsMax !== undefined && { holdsMax: r.holdsMax === true ? true : null }),
              // And `group` for a file with no `Group` column (#1739).
              ...(r.group !== undefined && { group: r.group }),
              // And its timing (#2064), stored as core formatGroupTiming's text, by the rule the
              // check above used (core keptGroupTiming): with no `Group Timing` column the stored
              // timing is kept only while the row stays in its stored group.
              groupTiming: storedTimingText(r, existingByKey.get(programSpecNaturalKey(r))),
              // And the last-set plan for a file with no `Last Set` column (#1740), which the
              // validator has checked; null clears it.
              ...(r.lastSet !== undefined && { lastSet: lastSetJson(r.lastSet) }),
              // And the start-on `modifications` (#1155) for a file with no `Modifications` column
              // (#1539); a blank cell is [] and clears them.
              ...(r.modifications !== undefined && { modifications: r.modifications }),
              // And `ascending` and `setReps` for a file with no `Ascending?` or `Set Reps`
              // column (#1819). Stored as true or null, and as [] for no per-set targets.
              ...(r.ascending !== undefined && { ascending: r.ascending === true ? true : null }),
              ...(r.setReps !== undefined && { setReps: r.setReps ?? [] }),
              // And the warm-up basis for a file with no `Warm-Up Of` column (#2697), stored as
              // 'training_max' or null, one meaning for the top set. A new row from such a file
              // takes the program's, so it can't split the program's one basis.
              ...(basisOf(r) !== undefined && { warmUpBasis: basisOf(r) === 'training_max' ? 'training_max' : null }),
              // No `progression`/`repsLow` (#1210): a spec import never carries them, and the
              // upsert leaves an omitted column alone on update, so a re-import keeps a stored
              // override, such as a backfilled `amrap_gated`. A created row gets null.
            };
            // ...except a stored `repsLow` the imported `reps` falls below, which is cleared:
            // the bottom of a range can't be above its top.
            const storedRepsLow = existingByKey.get(key)?.repsLow;
            const lowCleared = storedRepsLow !== undefined && storedRepsLow > r.reps ? { ...data, repsLow: null } : data;
            // ...and kept per-set targets (#1819) once the imported `sets` no longer matches them.
            const storedSetReps = existingByKey.get(key)?.setReps;
            const update =
              r.setReps === undefined && storedSetReps && keptSetReps(storedSetReps, r.sets) === null
                ? { ...lowCleared, setReps: [] }
                : lowCleared;
            return tx.customProgramSpec.upsert({
              where: {
                programId_week_offset_lift_order: {
                  programId: program,
                  week: r.week,
                  offset: r.offset,
                  lift: r.lift,
                  order: r.order,
                },
              },
              create: data,
              update,
            });
          },
        );
      },
      IMPORT_BATCH_TX_OPTIONS,
    );
  }

  async deleteSpecRows(program: string, naturalKeys: string[]): Promise<void> {
    if (naturalKeys.length === 0 || !UUID_PATTERN.test(program)) return;
    const parsed = naturalKeys.flatMap((k) => {
      const p = parseProgramSpecNaturalKey(k);
      return p ? [p] : [];
    });
    if (parsed.length === 0) return;
    await this.prisma.customProgramSpec.deleteMany({
      where: {
        programId: program,
        OR: parsed.map((p) => ({
          week: p.week,
          offset: p.offset,
          lift: p.lift,
          order: p.order,
        })),
      },
    });
  }
}
