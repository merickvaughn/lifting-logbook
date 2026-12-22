import {
  LiftingProgramSpec,
  LiftOccurrence,
  LiftOverride,
  PlannedLift,
  applyLiftOverrides,
  liftIdFor,
  liftOccurrenceKey,
  programWorkoutKeys,
  specRowsForWorkoutDay,
  standingSwapOverrides,
  standingSwapResolver,
  takesStandingSwap,
} from '@lifting-logbook/core';
import type { CustomLift, EquipmentItem, WorkoutLiftResponse } from '@lifting-logbook/types';
import type { RepositoryBundle } from '../ports/factory';
import { currentMacrocycleOrFirst, workoutDayRows } from './workout-day.util';
import { macrocycleProgramSpec } from './macrocycle-spec.util';

type SwapInputRepos = Pick<RepositoryBundle, 'userSettings' | 'liftMetadata' | 'customLift'>;

/** The lift a lift is swapped for wherever it is planned, or undefined for none. */
export type SwapFor = (lift: string) => string | undefined;

/**
 * The lifter's standing swaps (#2288), or undefined when they have saved no equipment list, so
 * there can be none and nothing else is read. Pass the equipment or custom lifts the caller has read.
 */
export async function loadStandingSwaps(
  repos: SwapInputRepos,
  read: { owned?: Promise<EquipmentItem[] | null>; customLifts?: () => Promise<readonly CustomLift[]> } = {},
): Promise<SwapFor | undefined> {
  const owned = await (read.owned ?? repos.userSettings.getEquipment());
  if (owned === null) return undefined;
  const [metadata, custom] = await Promise.all([
    repos.liftMetadata.listMetadata(),
    read.customLifts?.() ?? repos.customLift.list(),
  ]);
  return standingSwapResolver({ owned, metadata, customLifts: custom });
}

/** A workout's overrides as planned: its stored ones, then `swaps`, the standing swaps among them. */
export interface PlannedOverrides {
  overrides: LiftOverride[];
  swaps: LiftOverride[];
}

/**
 * The overrides that plan one workout of the current macrocycle, whose day plans `dayLifts`: its
 * `stored` ones, then the standing swaps while nothing is logged in it. Once a set is logged the
 * stored ones are all there is ({@link storeStandingSwaps}), so a later change of equipment or
 * swap leaves the workout as done.
 */
export function plannedOverrides(
  dayLifts: readonly string[],
  stored: LiftOverride[],
  swapFor: SwapFor | undefined,
  logged: boolean,
): PlannedOverrides {
  const swaps = swapFor === undefined || logged ? [] : standingSwapOverrides(dayLifts, stored, swapFor);
  return { overrides: swaps.length > 0 ? [...stored, ...swaps] : stored, swaps };
}

/** The lifts a workout's day plans, before its overrides. */
export function dayLiftsOf(program: string, workoutNum: number, spec: LiftingProgramSpec[]): string[] {
  return workoutDayRows(program, workoutNum, spec).dayRows.map(({ lift }) => lift);
}

/**
 * What a standing swap does to each planned lift of a workout with nothing logged, by lift
 * occurrence: `applied` where one took the slot, `open` where one would if the lifter chose it.
 * A slot the lifter changed by hand is absent. `swaps` are {@link plannedOverrides}'s.
 */
export function standingSwapStates(
  planned: readonly PlannedLift[],
  stored: readonly LiftOverride[],
  swaps: readonly LiftOverride[],
): ReadonlyMap<string, NonNullable<WorkoutLiftResponse['standingSwap']>> {
  const applied = new Set(swaps.map((o) => liftOccurrenceKey(o.replacedBy ?? o.lift, o.replacedByOccurrence)));
  const states = new Map<string, NonNullable<WorkoutLiftResponse['standingSwap']>>();
  for (const lift of planned) {
    const key = liftOccurrenceKey(lift.lift, lift.occurrence);
    if (applied.has(key)) states.set(key, 'applied');
    else if (takesStandingSwap(stored, lift)) states.set(key, 'open');
  }
  return states;
}

/** {@link plannedOverrides} for every workout of the current macrocycle; those with none are absent. */
export function plannedOverridesForMacrocycle(
  program: string,
  spec: LiftingProgramSpec[],
  stored: ReadonlyMap<number, LiftOverride[]>,
  swapFor: SwapFor | undefined,
  loggedWorkoutNums: ReadonlySet<number>,
): ReadonlyMap<number, LiftOverride[]> {
  if (swapFor === undefined) return stored;
  const all = new Map(stored);
  // The program's days, worked out once: workoutNum n is day n - 1.
  programWorkoutKeys(program, spec).forEach(({ week, offset }, i) => {
    const workoutNum = i + 1;
    if (loggedWorkoutNums.has(workoutNum)) return;
    const dayLifts = specRowsForWorkoutDay(spec, week, offset).map(({ lift }) => lift);
    const { overrides } = plannedOverrides(dayLifts, stored.get(workoutNum) ?? [], swapFor, false);
    if (overrides.length > 0) all.set(workoutNum, overrides);
  });
  return all;
}

/** A plain set about to be written, and the planned slot its page showed it swapped into, if any. */
export interface LoggingSet extends LiftOccurrence {
  replaces?: LiftOccurrence;
}

/**
 * The standing swap a stale page showed in the slot a set is logged in (#2533): the set's lift in
 * `set.replaces`'s slot, when that slot is still the day's own plan. Undefined when the page showed
 * no swap, or the slot was changed by hand since.
 */
function shownSwap(set: LoggingSet, dayLifts: readonly string[], stored: readonly LiftOverride[]): LiftOverride | undefined {
  const slot = set.replaces;
  if (slot === undefined || liftIdFor(slot.lift) === liftIdFor(set.lift)) return undefined;
  const planned = applyLiftOverrides(dayLifts, stored).planned.find(
    (p) => liftIdFor(p.lift) === liftIdFor(slot.lift) && (p.occurrence ?? 0) === slot.occurrence,
  );
  if (planned === undefined || !takesStandingSwap(stored, planned)) return undefined;
  // Under the name the day stores the lift by, which overrides match on.
  return {
    lift: planned.lift,
    action: 'replace',
    replacedBy: set.lift,
    ...(slot.occurrence > 0 && { occurrence: slot.occurrence }),
    replacedByOccurrence: set.occurrence,
  };
}

const sameSlot = (a: LiftOverride, b: LiftOverride) => a.lift === b.lift && (a.occurrence ?? 0) === (b.occurrence ?? 0);

/**
 * Stores a workout's standing swaps as its own overrides, before its first sets are written or the
 * lifter changes its lifts (#2288). Does nothing with no equipment saved, which one row tells and
 * most lifters have, or for a past macrocycle or a workout that already has a set; those are checked
 * before anything else is read, since a set is logged at a time. Takes the override lock (a no-op
 * where the caller holds it), held until the request's transaction ends, and checks for sets again
 * under it, so two first sets store each swap once.
 *
 * `writing` are the plain sets about to be written: the one set a page logs, or a workout's rows of
 * an import (#2535); a complex round's set is none of them. A swap of a slot one of them is in isn't
 * stored: the set came from a page loaded before the swap, or from history, and storing the swap
 * would move it to another lift. When a page showed a set's lift swapped into a slot
 * (`replaces`), that swap is stored in the slot, though it is no longer planned (#2533): the set
 * stays in the slot it was logged in rather than showing as unplanned.
 */
export async function storeStandingSwaps(
  repos: RepositoryBundle,
  program: string,
  macrocycleNum: number,
  workoutNum: number,
  writing: readonly LoggingSet[] = [],
): Promise<void> {
  // With no equipment saved nothing is planned in a swap's place, but a page loaded before the list
  // was cleared may still have shown one.
  const showsSwap = writing.some((set) => set.replaces !== undefined);
  const owned = repos.userSettings.getEquipment();
  if ((await owned) === null && !showsSwap) return;
  const hasSets = async () => (await repos.liftRecord.getLiftRecords(program, macrocycleNum, workoutNum)).length > 0;
  const [current, early] = await Promise.all([currentMacrocycleOrFirst(repos, program), hasSets()]);
  if (current.macrocycleNum !== macrocycleNum || early) return;
  const swapFor = await loadStandingSwaps(repos, { owned });
  if (swapFor === undefined && !showsSwap) return;
  await repos.workoutLiftOverride.lockOverrides();
  const [spec, stored, logged] = await Promise.all([
    macrocycleProgramSpec(repos, program, macrocycleNum),
    repos.workoutLiftOverride.getOverrides(program, macrocycleNum, workoutNum),
    hasSets(),
  ]);
  if (logged) return;
  const dayLifts = dayLiftsOf(program, workoutNum, spec);
  const shown = writing.flatMap((set) => shownSwap(set, dayLifts, stored) ?? []);
  const inSlot = (swap: LiftOverride) =>
    writing.some((set) => liftIdFor(set.lift) === liftIdFor(swap.lift) && set.occurrence === (swap.occurrence ?? 0));
  const { swaps } = plannedOverrides(dayLifts, stored, swapFor, false);
  const toStore = [...swaps.filter((swap) => !inSlot(swap) && !shown.some((s) => sameSlot(s, swap))), ...shown];
  for (const swap of toStore) await repos.workoutLiftOverride.upsertOverride(program, macrocycleNum, workoutNum, swap);
}
