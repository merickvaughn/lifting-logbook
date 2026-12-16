import {
  LiftingProgramSpec,
  LiftOccurrence,
  LiftOverride,
  PlannedLift,
  liftIdFor,
  liftOccurrenceKey,
  programWorkoutKeys,
  standingSwapOverrides,
  standingSwapResolver,
  takesStandingSwap,
} from '@lifting-logbook/core';
import type { WorkoutLiftResponse } from '@lifting-logbook/types';
import type { RepositoryBundle } from '../ports/factory';
import { currentMacrocycleOrFirst, workoutDayRows } from './workout-day.util';

type SwapInputRepos = Pick<RepositoryBundle, 'userSettings' | 'liftMetadata' | 'customLift'>;

/** The lift a lift is swapped for wherever it is planned, or undefined for none. */
export type SwapFor = (lift: string) => string | undefined;

/**
 * The lifter's standing swaps (#2288), or undefined when they have saved no equipment list, so
 * there can be none and nothing else is read.
 */
export async function loadStandingSwaps(repos: SwapInputRepos): Promise<SwapFor | undefined> {
  const owned = await repos.userSettings.getEquipment();
  if (owned === null) return undefined;
  const [metadata, customLifts] = await Promise.all([repos.liftMetadata.listMetadata(), repos.customLift.list()]);
  return standingSwapResolver({
    owned,
    metadata,
    customLifts,
  });
}

/**
 * The overrides that plan one workout of the current macrocycle: its `stored` ones, then the
 * standing swaps while nothing is logged in it. Once a set is logged the stored ones are all there
 * is ({@link storeStandingSwaps}), so a later change of equipment or swap leaves the workout as done.
 */
export function plannedOverrides(
  program: string,
  workoutNum: number,
  spec: LiftingProgramSpec[],
  stored: LiftOverride[],
  swapFor: SwapFor | undefined,
  logged: boolean,
): LiftOverride[] {
  if (swapFor === undefined || logged) return stored;
  const dayLifts = workoutDayRows(program, workoutNum, spec).dayRows.map(({ lift }) => lift);
  const swaps = standingSwapOverrides(dayLifts, stored, swapFor);
  return swaps.length > 0 ? [...stored, ...swaps] : stored;
}

/**
 * What a standing swap does to each planned lift of a workout with nothing logged, by lift
 * occurrence: `applied` where one took the slot, `open` where one would if the lifter chose it.
 * A slot the lifter changed by hand is absent. `overrides` is what {@link plannedOverrides} gave.
 */
export function standingSwapStates(
  planned: readonly PlannedLift[],
  stored: readonly LiftOverride[],
  overrides: readonly LiftOverride[],
): ReadonlyMap<string, NonNullable<WorkoutLiftResponse['standingSwap']>> {
  const applied = new Set(
    overrides.slice(stored.length).map((o) => liftOccurrenceKey(o.replacedBy ?? o.lift, o.replacedByOccurrence)),
  );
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
  for (let workoutNum = 1; workoutNum <= programWorkoutKeys(program, spec).length; workoutNum++) {
    const overrides = plannedOverrides(
      program,
      workoutNum,
      spec,
      stored.get(workoutNum) ?? [],
      swapFor,
      loggedWorkoutNums.has(workoutNum),
    );
    if (overrides.length > 0) all.set(workoutNum, overrides);
  }
  return all;
}

/**
 * Stores a workout's standing swaps as its own overrides, before its first set is logged or the
 * lifter changes its lifts (#2288). Does nothing for a workout that already has a set, for a past
 * macrocycle, or with no equipment saved. Takes the override lock, held until the request's
 * transaction ends, so two first sets store each swap once.
 *
 * `logging` is the lift occurrence of the set about to be logged. A swap of that one isn't stored:
 * the set came from a page loaded before the swap, and storing it would move the set to another lift.
 */
export async function storeStandingSwaps(
  repos: RepositoryBundle,
  program: string,
  macrocycleNum: number,
  workoutNum: number,
  logging?: LiftOccurrence,
): Promise<void> {
  const swapFor = await loadStandingSwaps(repos);
  if (swapFor === undefined) return;
  const current = await currentMacrocycleOrFirst(repos, program);
  if (current.macrocycleNum !== macrocycleNum) return;
  await repos.workoutLiftOverride.lockOverrides();
  const [spec, stored, records] = await Promise.all([
    repos.liftingProgramSpec.getProgramSpec(program),
    repos.workoutLiftOverride.getOverrides(program, macrocycleNum, workoutNum),
    repos.liftRecord.getLiftRecords(program, macrocycleNum, workoutNum),
  ]);
  const planned = plannedOverrides(program, workoutNum, spec, stored, swapFor, records.length > 0);
  for (const swap of planned.slice(stored.length)) {
    const isLogged =
      logging !== undefined &&
      liftIdFor(logging.lift) === liftIdFor(swap.lift) &&
      logging.occurrence === (swap.occurrence ?? 0);
    if (!isLogged) await repos.workoutLiftOverride.upsertOverride(program, macrocycleNum, workoutNum, swap);
  }
}
