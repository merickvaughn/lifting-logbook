import {
  LiftingProgramSpec,
  PRESET_BASE_SPECS,
  classifyAndCount,
  keptGroupTiming,
  keptSetReps,
  programSpecNaturalKey,
  programSpecRowKind,
  storedActivation,
} from '@lifting-logbook/core';
import {
  ILiftingProgramSpecRepository,
  SaveProgramSpecResult,
} from '../../ports/ILiftingProgramSpecRepository';
import { InvalidRequestError, RecordNotFoundError } from '../../ports/errors';
import { assertGroupsHaveMembers, assertOneWarmUpBasis, keptWarmUpBasis, programWarmUpBasis, rowsAfterImport } from '../../custom-programs/custom-program-rows';
import { InMemoryCustomProgramRepository } from './custom-program.adapter';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class InMemoryLiftingProgramSpecRepository
  implements ILiftingProgramSpecRepository
{
  /** The built-in programs' specs. A custom program's rows live in `customProgramStore`. */
  private readonly specByProgram: Map<string, LiftingProgramSpec[]>;

  /**
   * With `customProgramStore`, a program created through the custom-programs port has its rows in
   * that store, so it can be read, imported into, switched to and exported, as the Prisma adapters
   * share the `CustomProgramSpec` table (#1667). An import into a custom-program id the store
   * doesn't hold is refused with a 404, as the Prisma adapter refuses one the user doesn't own
   * (#1761). Without a store (the Prisma factories' built-in-only instance) every import is refused.
   */
  constructor(
    _preSeed = false,
    private readonly customProgramStore?: InMemoryCustomProgramRepository,
  ) {
    // Program specs are global (not per-user), so always seed them. Seed every
    // built-in preset from the single source of truth (PRESET_BASE_SPECS) so a
    // newly added preset is served automatically, with no second wiring step
    // here (issue #739). `.slice()` hands out a copy so callers cannot mutate
    // the shared module-level constant.
    this.specByProgram = new Map(
      Object.entries(PRESET_BASE_SPECS).map(
        ([program, spec]): [string, LiftingProgramSpec[]] => [program, spec.slice()],
      ),
    );
  }

  /** The custom-program store, when it holds this program's rows. */
  private storeFor(program: string): InMemoryCustomProgramRepository | undefined {
    return this.customProgramStore?.has(program) ? this.customProgramStore : undefined;
  }

  async getProgramSpec(program: string): Promise<LiftingProgramSpec[]> {
    return this.storeFor(program)?.programSpec(program) ?? this.specByProgram.get(program) ?? [];
  }

  async assertWritable(program: string): Promise<void> {
    this.writableStore(program);
  }

  /** The store holding a custom program's rows: a 400 for a built-in program, a 404 for an unknown id. */
  private writableStore(program: string): InMemoryCustomProgramRepository {
    if (!UUID_PATTERN.test(program)) {
      throw new InvalidRequestError('Program spec import requires a custom program');
    }
    const store = this.storeFor(program);
    if (!store) throw new RecordNotFoundError(`Custom program ${program} not found`);
    return store;
  }

  async saveProgramSpec(
    program: string,
    rows: LiftingProgramSpec[],
  ): Promise<SaveProgramSpecResult> {
    const store = this.writableStore(program);

    const current = store.storedSpec(program);
    const existingByKey = new Map(current.map((r) => [programSpecNaturalKey(r), r]));
    const byKey = new Map(existingByKey);
    const programBasis = programWarmUpBasis(existingByKey.values());
    // Before any write, so a refused import changes nothing (#1739).
    const after = rowsAfterImport(existingByKey, rows);
    assertGroupsHaveMembers(after);
    assertOneWarmUpBasis(after);

    // Shared classify/dedupe/tally loop + program-spec classifier (#532) so this
    // adapter's counts match the Prisma adapter's and the preview path's. The
    // deduped key is handed back by the shared loop, so it is reused here rather
    // than recomputed (#537).
    const result = await classifyAndCount(
      rows,
      (r) => programSpecNaturalKey(r),
      (r) => programSpecRowKind(r, existingByKey),
      (r, _kind, key) => {
        // Stores what the Prisma adapter's upsert stores (#1210): never the imported row's
        // progression fields, but the stored row's, except a `repsLow` the new `reps` falls below;
        // and the stored `loadPct` when the file has no `Load %` column (#1526), and the stored
        // `holdsMax` when it has no `Holds Max?` column (#1527), and the stored `group` when it has
        // no `Group` column (#1739), and the stored `lastSet` when it has no `Last Set` column
        // (#1740), and the stored start-on `modifications` (#1155) when it has no `Modifications`
        // column (#1539). Never a parse-only `lastSetProblem`.
        const {
          progression: _p,
          repsLow: _r,
          lastSetProblem: _l,
          groupTimingProblem: _t,
          groupTiming,
          loadPct,
          holdsMax,
          group,
          lastSet,
          modifications,
          ascending,
          setReps,
          warmUpBasis,
          warmUpProblem: _w,
          warmUpBasisProblem: _b,
          ...imported
        } = r;
        const stored = existingByKey.get(key);
        const keptLoadPct = loadPct === undefined ? stored?.loadPct : loadPct;
        const keptHoldsMax = holdsMax === undefined ? stored?.holdsMax : holdsMax;
        const keptGroup = group === undefined ? stored?.group : group;
        // And the stored `groupTiming` with no `Group Timing` column (#2064), while still in its group.
        const keptTiming = keptGroupTiming(groupTiming, stored?.groupTiming, keptGroup, stored?.group);
        const keptLastSet = lastSet === undefined ? stored?.lastSet : lastSet;
        const keptModifications = modifications === undefined ? stored?.modifications : modifications;
        // And the stored `ascending` and `setReps` with no `Ascending?` or `Set Reps` column (#1819).
        const keptAscending = ascending === undefined ? stored?.ascending : ascending;
        const keptReps = setReps === undefined ? keptSetReps(stored?.setReps, r.sets) : setReps;
        // And the stored warm-up basis with no `Warm-Up Of` column (#2697): a new row the program's.
        const keptBasis = warmUpBasis === undefined ? keptWarmUpBasis(stored, programBasis) : warmUpBasis;
        byKey.set(key, {
          ...imported,
          // A name or nothing (#973), as `storedRow` stores for every other custom-program write.
          activation: storedActivation(imported.activation),
          ...(keptLoadPct != null && { loadPct: keptLoadPct }),
          ...(keptHoldsMax === true && { holdsMax: true }),
          ...(keptGroup != null && { group: keptGroup }),
          ...(keptTiming !== null && { groupTiming: keptTiming }),
          ...(keptLastSet != null && { lastSet: keptLastSet }),
          ...(keptAscending === true && { ascending: true }),
          ...(keptReps != null && keptReps.length > 0 && { setReps: [...keptReps] }),
          ...(keptBasis === 'training_max' && { warmUpBasis: 'training_max' as const }),
          ...(stored?.progression !== undefined && { progression: stored.progression }),
          // Absent for none, as a stored row reads (`toLiftingSpec`).
          ...(keptModifications !== undefined &&
            keptModifications.length > 0 && { modifications: [...keptModifications] }),
          ...(stored?.repsLow !== undefined && stored.repsLow <= r.reps && { repsLow: stored.repsLow }),
        });
      },
    );

    store.replaceSpec(program, [...byKey.values()]);
    return result;
  }

  /** Custom programs' rows, for the data export (#1547), by name. */
  customPrograms(): { id: string; name: string; specs: LiftingProgramSpec[] }[] {
    return this.customProgramStore?.exportRows() ?? [];
  }

  /** Removes rows from a custom program; a program that is gone has none to remove. */
  async deleteSpecRows(program: string, naturalKeys: string[]): Promise<void> {
    const store = this.storeFor(program);
    if (naturalKeys.length === 0 || !store) return;
    const keySet = new Set(naturalKeys);
    store.replaceSpec(program, store.storedSpec(program).filter((r) => !keySet.has(programSpecNaturalKey(r))));
  }
}
