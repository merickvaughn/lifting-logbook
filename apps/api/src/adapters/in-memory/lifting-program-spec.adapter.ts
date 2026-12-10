import {
  LiftingProgramSpec,
  PRESET_BASE_SPECS,
  classifyAndCount,
  keptSetReps,
  programSpecNaturalKey,
  programSpecRowKind,
} from '@lifting-logbook/core';
import {
  ILiftingProgramSpecRepository,
  SaveProgramSpecResult,
} from '../../ports/ILiftingProgramSpecRepository';
import { InvalidRequestError } from '../../ports/errors';
import { assertGroupsHaveMembers, rowsAfterImport } from '../../custom-programs/custom-program-rows';
import { InMemoryCustomProgramRepository } from './custom-program.adapter';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class InMemoryLiftingProgramSpecRepository
  implements ILiftingProgramSpecRepository
{
  // Protected so a test can seed a stored override, which no import can write (#1210).
  protected specByProgram: Map<string, LiftingProgramSpec[]>;

  /**
   * With `customProgramStore`, a program created through the custom-programs port has its rows in
   * that store, so it can be read, imported into, switched to and exported, as the Prisma adapters
   * share the `CustomProgramSpec` table (#1667). Any other custom-program id is still accepted and
   * held here, as before the port existed: the in-memory e2e specs import into ids they never create.
   * That fallback is for those specs only, and has no owner check; #1761 removes it.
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
    if (!UUID_PATTERN.test(program)) {
      throw new InvalidRequestError('Program spec import requires a custom program');
    }
  }

  private storedRows(program: string): LiftingProgramSpec[] {
    return this.storeFor(program)?.storedSpec(program) ?? [...(this.specByProgram.get(program) ?? [])];
  }

  private storeRows(program: string, rows: LiftingProgramSpec[]): void {
    const store = this.storeFor(program);
    if (store) store.replaceSpec(program, rows);
    else this.specByProgram.set(program, rows);
  }

  async saveProgramSpec(
    program: string,
    rows: LiftingProgramSpec[],
  ): Promise<SaveProgramSpecResult> {
    await this.assertWritable(program);

    const current = this.storedRows(program);
    const existingByKey = new Map(current.map((r) => [programSpecNaturalKey(r), r]));
    const byKey = new Map(existingByKey);
    // Before any write, so a refused import changes nothing (#1739).
    assertGroupsHaveMembers(rowsAfterImport(existingByKey, rows));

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
          loadPct,
          holdsMax,
          group,
          lastSet,
          modifications,
          ascending,
          setReps,
          ...imported
        } = r;
        const stored = existingByKey.get(key);
        const keptLoadPct = loadPct === undefined ? stored?.loadPct : loadPct;
        const keptHoldsMax = holdsMax === undefined ? stored?.holdsMax : holdsMax;
        const keptGroup = group === undefined ? stored?.group : group;
        const keptLastSet = lastSet === undefined ? stored?.lastSet : lastSet;
        const keptModifications = modifications === undefined ? stored?.modifications : modifications;
        // And the stored `ascending` and `setReps` with no `Ascending?` or `Set Reps` column (#1819).
        const keptAscending = ascending === undefined ? stored?.ascending : ascending;
        const keptReps = setReps === undefined ? keptSetReps(stored?.setReps, r.sets) : setReps;
        byKey.set(key, {
          ...imported,
          ...(keptLoadPct != null && { loadPct: keptLoadPct }),
          ...(keptHoldsMax === true && { holdsMax: true }),
          ...(keptGroup != null && { group: keptGroup }),
          ...(keptLastSet != null && { lastSet: keptLastSet }),
          ...(keptAscending === true && { ascending: true }),
          ...(keptReps != null && keptReps.length > 0 && { setReps: [...keptReps] }),
          ...(stored?.progression !== undefined && { progression: stored.progression }),
          // Absent for none, as a stored row reads (`toLiftingSpec`).
          ...(keptModifications !== undefined &&
            keptModifications.length > 0 && { modifications: [...keptModifications] }),
          ...(stored?.repsLow !== undefined && stored.repsLow <= r.reps && { repsLow: stored.repsLow }),
        });
      },
    );

    this.storeRows(program, [...byKey.values()]);
    return result;
  }

  /**
   * Custom programs' rows, for the data export (#1547): the store's by name, then any held here,
   * which have no names, so each is named by its id.
   */
  customPrograms(): { id: string; name: string; specs: LiftingProgramSpec[] }[] {
    const held = [...this.specByProgram]
      .filter(([program]) => UUID_PATTERN.test(program))
      .map(([id, specs]) => ({ id, name: id, specs }));
    return [...(this.customProgramStore?.exportRows() ?? []), ...held];
  }

  async deleteSpecRows(program: string, naturalKeys: string[]): Promise<void> {
    if (naturalKeys.length === 0) return;
    const keySet = new Set(naturalKeys);
    this.storeRows(program, this.storedRows(program).filter((r) => !keySet.has(programSpecNaturalKey(r))));
  }
}
