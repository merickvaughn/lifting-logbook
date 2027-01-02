import type { ApiClient } from '@lifting-logbook/api-client';
import { complexIdOf, convertWeight, currentMaxLookup, localToday } from '@lifting-logbook/core';
import type {
  BarbellComplexResponse,
  GroupTiming,
  LiftingProgramSpecResponse,
  LiftModificationsByLiftResponse,
  WeightUnit,
  WorkoutLiftResponse,
  WorkoutResponse,
} from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_INCREMENT, DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import {
  bodyweightLift,
  complexResetBasis,
  currentWorkoutCandidates,
  dayGroupLetters,
  dayGroups,
  groupRounds,
  groupTitle,
  isOffWeek,
  isUnderWay,
  liftListing,
  liftResetBasis,
  liftSpecsForWorkout,
  liftsToPlan,
  needsProgressionSettings,
  NO_DAY_EDITS,
  planComplex,
  planLoggerLift,
  programDayNumber,
  progressionPlans,
  sessionDateOf,
  setKey,
  toCustomLiftName,
  workingWeightBasis,
  type AddedSet,
  type ComplexSlot,
  type DayState,
  type LiftData,
  type LoggedSet,
  type LoggerGroup,
  type WarmUpSetData,
  type WorkingSetData,
  type WorkoutStatus,
} from '@lifting-logbook/view-models/logger';
import { isCustomProgramId, userPrograms } from '@lifting-logbook/view-models/userPrograms';

import { programOf } from './lib/program';

/**
 * Why the phone can't log a lift yet (#3054, "core sets first"): its card links to the workout on
 * the web instead. `capped` is a lift in a group with a time cap, whose clock and extra rounds the
 * web runs (#2066). `extra` is a lift with no row in the day's program that wasn't added for the
 * day: focus work, whose sets the web holds (#2232), or a lift logged off the plan. `grouped` is a
 * lift grouped with one of those: a group is logged round by round in one card, so it goes to the
 * web whole.
 */
export type WebOnlyReason = 'capped' | 'body-weight' | 'extra' | 'grouped';

/** A lift the phone logs: its sets, planned and logged, as the web logger plans them. */
export interface LoggableLift {
  kind: 'sets';
  /** The lift as stored, which its sets log under. */
  lift: string;
  occurrence?: number;
  /** The lift as the web names it (a custom lift's name for its id). */
  name: string;
  isBodyweightComponent: boolean;
  warmUpImplement?: string;
  warmUpSets: WarmUpSetData[];
  workingSets: WorkingSetData[];
  /**
   * How many of `workingSets` the plan has; those after them are sets logged past the plan (#1579),
   * which show only while logged, or while added on this screen (`dayAdded`).
   */
  plannedSets: number;
  /** The set numbers added past the plan on this screen (#3330), shown until the screen leaves the workout. */
  dayAdded?: readonly number[];
  /** Added for the day (#1578): its sets log with `holdsMax`, so they move no max (#1579). */
  added: boolean;
  /** The planned slot a swapped lift stands in, which its first set records (#2288, #2533). */
  replaces?: string;
  replacesOccurrence?: number;
  /**
   * The row and max the lift planned from, so a modification with its own max re-plans it
   * (`replanLift`, #1153); absent for a lift with no row (an added lift).
   */
  plan?: LiftData['plan'];
  /** The modification ids the slot starts the lift on with (#1155); absent for none or a swap. */
  startOn?: string[];
  /** The row's weight increment, which a drop added on the phone starts under the stage before by (#1741). */
  increment: number;
  /**
   * No training max plans its sets (#3169): it has none, isn't a bodyweight lift and every working
   * set planned at 0, so the screen asks what the lifter lifts for the top set's `reps` and stores
   * that weight over `share`, the part of the max the top set plans at (#3544).
   */
  noMax?: { share: number; reps: number };
  /** The group the workout plans it in, by letter (#1739, #1743): a superset or circuit (#3107). */
  group?: string;
  /** How the program's rows time that group (#2066). */
  groupTiming?: GroupTiming;
  /** The program-day group `group` comes from (#1743). */
  dayGroupId?: string;
  /** Its progression's type and increment, which Finish's missing-max question reads (#1246, #3543). */
  progressionRule?: LiftData['progressionRule'];
  /** What Finish workout's training-max reset reads (#1580, #3543); absent where none is offered. */
  resetBasis?: LiftData['resetBasis'];
}

/** A complex slot (#1496), logged on a card of its own as the web logs it (#3107). */
export interface ComplexLift {
  kind: 'complex';
  lift: string;
  name: string;
  slot: ComplexSlot;
}

/** A lift only the web logs for now. */
export interface WebOnlyLift {
  kind: 'web';
  lift: string;
  name: string;
  reason: WebOnlyReason;
}

export type WorkoutLift = LoggableLift | ComplexLift | WebOnlyLift;

/** The current workout as the screen shows and logs it. */
export interface CurrentWorkoutView {
  program: string;
  /** The program's name as History names it (#3169); absent when a custom program's read failed. */
  programName?: string;
  macrocycleNum: number;
  macrocycleId?: string;
  workoutNum: number;
  week: number;
  dayNumber?: number;
  /** The day its sets log under (`sessionDateOf`). */
  date: string;
  status: WorkoutStatus;
  unit: WeightUnit;
  /** The day's body weight in lbs, which a bodyweight lift's sets log against; null with no weigh-in. */
  bodyWeight: number | null;
  lifts: WorkoutLift[];
  /**
   * Each lift's modifications by its stored name (#1152), which its toggles offer; `null` when the
   * read failed, when the toggles hide and sets log without them, as on the web.
   */
  modifications: LiftModificationsByLiftResponse | null;
  /** Each modification's own max by its id (#1153); `null` when the read failed. */
  ownMaxes: Record<string, number> | null;
  /** The lifter's complexes as read for its complex slots; empty with none, or a failed read. */
  complexes: readonly BarbellComplexResponse[];
}

export type CurrentWorkoutResult =
  | { kind: 'workout'; workout: CurrentWorkoutView }
  /** No macrocycle under way: none started yet, or the last one deleted or switched away from. */
  | { kind: 'none'; reason: 'no-macrocycle' }
  /** Every workout in the macrocycle is logged or skipped. */
  | { kind: 'none'; reason: 'all-done'; macrocycleNum: number };

/**
 * Why a lift is web-only before it is planned: what the phone never plans (a lift in a group with a
 * time cap, a lift with no row that wasn't added), or none.
 */
function unplannedReason(wl: WorkoutLiftResponse, hasRow: boolean): WebOnlyReason | undefined {
  if (wl.groupTiming?.kind === 'cap') return 'capped';
  if (!hasRow && wl.added !== true) return 'extra';
  return undefined;
}

/**
 * The lifter's complexes, read only when a slot names one, so a workout with none costs no
 * request. `known` is the list an earlier read got: a read again uses it rather than asking again,
 * since the workout's own reads are what a write changes. A failed first read leaves each complex
 * slot unplanned, named as unknown, as on the web.
 */
export function readComplexes(
  client: ApiClient,
  lifts: readonly WorkoutLiftResponse[],
  known: readonly BarbellComplexResponse[] | undefined,
): Promise<readonly BarbellComplexResponse[]> {
  if (!lifts.some((l) => complexIdOf(l.lift) !== undefined)) return Promise.resolve([]);
  if (known !== undefined && known.length > 0) return Promise.resolve(known);
  return client.fetchBarbellComplexes().catch(() => []);
}

/**
 * A complex slot as the web's workout page builds it (#1496): planned by the weakest-link rule
 * (`planComplex`), its logged sets read off the slot's sets, each with its lift and round. Stored
 * at the API's `complexSlot`, else its place among the day's complexes (#1790). Its reset basis is
 * what Finish workout's complex-max reset reads (#1594, #3543), as the web builds it.
 */
function complexSlot(
  wl: WorkoutLiftResponse,
  planned: NonNullable<ReturnType<typeof planComplex>>,
  place: number,
  spec: LiftingProgramSpecResponse | undefined,
  offWeek: boolean,
): ComplexSlot {
  const workWeights = planned.plannedSets.filter((s) => s.type === 'work').map((s) => s.weight);
  const resetBasis = complexResetBasis({
    complexId: complexIdOf(wl.lift),
    planned,
    spec,
    added: wl.added === true,
    workWeights,
    offWeek,
  });
  return {
    complex: planned.complex,
    tm: planned.tm,
    workWeights,
    ordinal: wl.complexSlot ?? place,
    logged: wl.sets.flatMap(({ id, setNum, weight, reps, lift, complexRound, holdsMax }) =>
      lift !== undefined && complexRound !== undefined ? [{ id, setNum, weight, reps, lift, complexRound, ...(holdsMax && { holdsMax }) }] : [],
    ),
    timerAvailable: false,
    ...(resetBasis && { resetBasis }),
  };
}

/**
 * Reads the current workout (#3054): the lifter's program, its macrocycle and spec, then the two
 * workouts the current one is chosen from (`currentWorkoutCandidates`). The last workout with a
 * set logged is current while it isn't ended (#2850) or skipped, so a lifter partway through stays
 * on it; otherwise the web dashboard's Up next is. Each lift plans as the web logger plans it,
 * through `planLoggerLift`. A read that fails rejects, so the screen can say so and offer to read
 * again; the progression settings and the day's weigh-in fail on their own, as on the web, planning
 * by the row and the catalog and asking for the weigh-in on the web.
 */
export async function loadCurrentWorkout(
  client: ApiClient,
  knownComplexes?: readonly BarbellComplexResponse[],
): Promise<CurrentWorkoutResult> {
  const today = localToday();
  const settings = await client.fetchUserSettings();
  const program = programOf(settings);
  const unit = settings.unit ?? DEFAULT_WEIGHT_UNIT;
  // The reads that need only the program start with the dashboard. They're awaited once there is a
  // workout to plan, so with no macrocycle their failure (a deleted program's spec, say) isn't this
  // read's: the lifter is sent to start one, not told to check the connection.
  const later = <T>(read: Promise<T>) => {
    read.catch(() => undefined);
    return read;
  };
  const specsRead = later(client.fetchProgramSpec(program));
  const maxesRead = later(client.fetchTrainingMaxes(program));
  // The program's name, as History names it (#3169). Only a custom program's needs a read; a
  // failed one shows no name rather than an id.
  const programNameRead = (isCustomProgramId(program) ? client.fetchCustomPrograms() : Promise.resolve([])).then(
    (custom) => userPrograms(custom, program).find((p) => p.id === program)?.name,
    () => undefined,
  );
  // Deleted lifts too, so a planned or logged one keeps its name, as on the web (#1293).
  const customLiftsRead = later(client.fetchCustomLifts({ includeArchived: true }));
  // Modifications' own maxes, which a toggle re-plans from (#1153). A failed read plans every lift
  // from its own max, and the note under the toggles says so, as on the web.
  const ownMaxesRead = client.fetchModificationMaxes(program).then(
    (list): Record<string, number> => Object.fromEntries(list.map((m) => [m.modificationId, m.weight])),
    () => null,
  );
  const dashboard = await client.fetchMacrocycleDashboard(program);
  if (!dashboard) return { kind: 'none', reason: 'no-macrocycle' };
  const specs = await specsRead;
  const { lastLogged, upNext } = currentWorkoutCandidates(dashboard, specs, today);

  const [lastWorkout, nextWorkout, maxes, customLifts] = await Promise.all([
    lastLogged ? client.fetchWorkout(program, lastLogged.workoutNum) : null,
    upNext ? client.fetchWorkout(program, upNext.workoutNum) : null,
    maxesRead,
    customLiftsRead,
  ]);
  const underWay = lastLogged && isUnderWay(lastWorkout);
  const current = underWay ? { ...lastLogged, status: 'partial' as const } : upNext;
  const workout = underWay ? lastWorkout : nextWorkout;
  if (!current) return { kind: 'none', reason: 'all-done', macrocycleNum: dashboard.macrocycleNum };
  if (!workout) throw new Error(`Workout ${current.workoutNum} was not found.`);

  const liftSpecs = liftSpecsForWorkout(workout, specs);
  const toPlan = liftsToPlan(workout, liftSpecs, today);
  const bodyweightLifts = workout.lifts.map((wl) => bodyweightLift(wl.lift, customLifts));
  const date = sessionDateOf(workout);
  // One read for every lift the phone may log (#1242); a complex has no toggles.
  const modificationLifts = [...new Set(workout.lifts.map((l) => l.lift).filter((l) => complexIdOf(l) === undefined))];
  const [progressionSettings, bodyWeight, modifications, ownMaxes, complexes] = await Promise.all([
    needsProgressionSettings(toPlan, liftSpecs)
      ? client.fetchAllLiftMetadata().then(
          (liftMetadata) => ({ user: settings, customLifts, liftMetadata }),
          () => null,
        )
      : null,
    bodyweightLifts.some(Boolean) ? dayBodyWeight(client, date) : null,
    // A failed read hides the toggles, and sets log without modifications, as on the web.
    modificationLifts.length > 0 ? client.fetchLiftModificationsByLift(modificationLifts).catch(() => null) : {},
    ownMaxesRead,
    readComplexes(client, workout.lifts, knownComplexes),
  ]);
  const progressions = progressionPlans(workout, liftSpecs, maxes, toPlan, progressionSettings);
  const maxFor = currentMaxLookup(maxes);
  const name = liftListing(
    workout.lifts.map((l) => l.lift),
    customLifts.map(toCustomLiftName),
  );

  // A test or deload week offers no training-max reset (#1580, PR #2465).
  const offWeek = isOffWeek(liftSpecs);
  let complexCount = 0;
  const planned = workout.lifts.map((wl, i): WorkoutLift => {
    const spec = liftSpecs[i];
    const bodyweight = bodyweightLifts[i];
    const complex = planComplex(wl.lift, spec, (l) => maxFor(l)?.weight, complexes, unit);
    if (complex) {
      const slot = complexSlot(wl, complex, complexCount++, spec, offWeek);
      return { kind: 'complex', lift: wl.lift, name: complex.complex.name, slot };
    }
    // A lift the day plans again is named by its block from the second on (#3169), so 5/3/1
    // Boring But Big's 5×10 doesn't read as a second copy of the main sets.
    const block = workout.lifts.slice(0, i + 1).filter((l) => l.lift === wl.lift).length;
    const named = { lift: wl.lift, name: block > 1 ? `${name(wl.lift)}, block ${block}` : name(wl.lift) };
    const unplanned = unplannedReason(wl, spec !== undefined);
    if (unplanned) return { kind: 'web', ...named, reason: unplanned };
    const liftMax = maxFor(wl.lift)?.weight ?? 0;
    const progression = progressions[i];
    const planned = planLoggerLift({
      workoutLift: wl,
      spec,
      liftMax,
      progression,
      unit,
      ...(bodyweight !== undefined && bodyWeight !== null && { bodyWeight }),
    });
    const allLogged = planned.workingSets.length > 0 && planned.workingSets.every((s) => s.existing);
    if (bodyweight !== undefined && bodyWeight === null && !allLogged) return { kind: 'web', ...named, reason: 'body-weight' };
    const noMax =
      spec !== undefined &&
      bodyweight === undefined &&
      maxFor(wl.lift) === undefined &&
      planned.workingSets.length > 0 &&
      planned.workingSets.every((s) => s.totalLoad === 0);
    const resetBasis = liftResetBasis({ workoutLift: wl, spec, progression, trainingMax: liftMax, workSets: planned.workSets, offWeek });
    return {
      kind: 'sets',
      ...named,
      ...(wl.occurrence ? { occurrence: wl.occurrence } : {}),
      ...(wl.replaces !== undefined && {
        replaces: wl.replaces,
        ...(wl.replacesOccurrence !== undefined && { replacesOccurrence: wl.replacesOccurrence }),
      }),
      isBodyweightComponent: bodyweight !== undefined,
      ...(bodyweight?.implement !== undefined && { warmUpImplement: bodyweight.implement }),
      warmUpSets: planned.warmUpSets,
      workingSets: planned.workingSets,
      plannedSets: planned.workSets.length,
      added: wl.added === true,
      ...(spec && { plan: { spec, liftMax, unit, ...(progression && { progression }) } }),
      // A modification belongs to one lift, so a swap's replacement doesn't take the slot's (#1155).
      ...(!wl.replaces && spec?.modifications?.length && { startOn: spec.modifications }),
      increment: spec?.increment ?? progression?.rule.increment ?? DEFAULT_WEIGHT_INCREMENT,
      ...(noMax && { noMax: workingWeightBasis(spec, progression) }),
      ...(wl.group !== undefined && { group: wl.group }),
      ...(wl.groupTiming !== undefined && { groupTiming: wl.groupTiming }),
      ...(wl.dayGroupId !== undefined && { dayGroupId: wl.dayGroupId }),
      ...(progression && { progressionRule: { type: progression.rule.type, increment: progression.rule.increment } }),
      ...(resetBasis && { resetBasis }),
    };
  });
  // A group with a lift the phone sends to the web goes there whole (#3107), as the logger groups
  // the day: by its plan and the groups its sets were logged in. The phone keeps no pairings.
  const letters = dayGroupLetters(workout.lifts, NO_DAY_EDITS);
  const webGroups = new Set(planned.flatMap((l, i) => (l.kind === 'web' && letters[i] !== undefined ? [letters[i]] : [])));
  const lifts = planned.map((l, i): WorkoutLift => {
    const letter = letters[i];
    return l.kind === 'sets' && letter !== undefined && webGroups.has(letter)
      ? { kind: 'web', lift: l.lift, name: l.name, reason: 'grouped' }
      : l;
  });

  const dayNumber = typeof workout.offset === 'number' ? programDayNumber(specs, workout.offset) : undefined;
  const programName = await programNameRead;
  return {
    kind: 'workout',
    workout: {
      program,
      ...(programName !== undefined && { programName }),
      macrocycleNum: workout.macrocycleNum,
      ...(workout.macrocycleId !== undefined && { macrocycleId: workout.macrocycleId }),
      workoutNum: current.workoutNum,
      week: workout.week,
      ...(dayNumber !== undefined && { dayNumber }),
      date,
      status: current.status,
      unit,
      bodyWeight,
      lifts,
      modifications,
      ownMaxes,
      complexes,
    },
  };
}

/** How a set stands on screen: its stored record, from a write here or else the read (`useSetLogger`). */
export type RecordOf = (key: string, existing: LoggedSet | undefined) => LoggedSet | undefined;

/** Whether `set` is past the lift's plan: added with + Set on the web or Add a set here (#1579, #3330). */
export function pastPlan(lift: Pick<LoggableLift, 'workingSets' | 'plannedSets'>, set: Pick<WorkingSetData, 'setNum'>): boolean {
  return lift.workingSets.findIndex((s) => s.setNum === set.setNum) >= lift.plannedSets;
}

/**
 * A lift's sets the screen shows: the planned ones, those added on this screen, and those past the
 * plan while still logged.
 */
export function shownSets(lift: LoggableLift, recordOf: RecordOf): WorkingSetData[] {
  return lift.workingSets.filter(
    (s, i) => i < lift.plannedSets || lift.dayAdded?.includes(s.setNum) === true || recordOf(setKey(lift, s.setNum), s.existing) !== undefined,
  );
}

/**
 * `lift` with the sets added on this screen (#3330), as the web logger adds them (`withAddedSets`):
 * each after the lift's last, past its plan. One the read already has, logged, isn't added twice.
 * A set added with nothing before it to prefill from opens with its fields empty.
 */
export function withDayAdded(lift: WorkoutLift, added: readonly AddedSet[] | undefined): WorkoutLift {
  if (lift.kind !== 'sets' || added === undefined) return lift;
  const fresh = added.filter((a) => !lift.workingSets.some((s) => s.setNum === a.setNum));
  if (fresh.length === 0) return lift;
  return {
    ...lift,
    workingSets: [...lift.workingSets, ...fresh.map((a) => ({ ...a, amrap: false, ...(a.reps === 0 && { blank: true as const }) }))],
    dayAdded: fresh.map((a) => a.setNum),
  };
}

/** The keys of the sets a read shows stored, whose held idempotency keys are spent (`useSetLogger`). */
export function storedKeys(result: CurrentWorkoutResult): string[] {
  if (result.kind !== 'workout') return [];
  return result.workout.lifts.flatMap((l) => (l.kind === 'sets' ? l.workingSets.filter((s) => s.existing).map((s) => setKey(l, s.setNum)) : []));
}

/** A lift the phone logs as the web logger's rules read it (`LiftData`), with `workingSets` as shown. */
export function liftDataOf(l: LoggableLift, workingSets: WorkingSetData[] = l.workingSets): LiftData {
  return {
    lift: l.lift,
    ...(l.occurrence !== undefined && { occurrence: l.occurrence }),
    isBodyweightComponent: l.isBodyweightComponent,
    warmUpSets: l.warmUpSets,
    workingSets,
    ...(l.added && { added: true as const }),
    ...(l.plan && { plan: l.plan }),
    ...(l.startOn && { startOn: l.startOn }),
    ...(l.group !== undefined && { group: l.group }),
    ...(l.groupTiming !== undefined && { groupTiming: l.groupTiming }),
    ...(l.dayGroupId !== undefined && { dayGroupId: l.dayGroupId }),
    ...(l.progressionRule && { progressionRule: l.progressionRule }),
    ...(l.resetBasis && { resetBasis: l.resetBasis }),
  };
}

/**
 * The lifts the phone logs as the web logger's rules read them (`LiftData`), with each set as it
 * stands on screen (`recordOf`), so finishing counts sets as the web does (#3108); the day's
 * supersets and circuits as the web logger groups them (#1744, #3107); and the first set still to
 * log, by its lift's place in `lifts`, which the screen opens at (#3121). A group's sets come in
 * the order its card shows them, round by round, at its first lift's place.
 */
export function loggedState(
  lifts: readonly WorkoutLift[],
  recordOf: RecordOf,
): { lifts: LiftData[]; state: DayState; groups: LoggerGroup[]; next?: { index: number; key: string } } {
  const data: LiftData[] = [];
  const indexOf = new Map<LiftData, number>();
  const loggedSets = new Map<string, LoggedSet>();
  for (const [index, l] of lifts.entries()) {
    if (l.kind !== 'sets') continue;
    const workingSets = shownSets(l, recordOf);
    const lift = liftDataOf(l, workingSets);
    data.push(lift);
    indexOf.set(lift, index);
    for (const s of workingSets) {
      const record = recordOf(setKey(l, s.setNum), s.existing);
      if (record) loggedSets.set(setKey(l, s.setNum), record);
    }
  }
  const state: DayState = { loggedSets, dayEdits: NO_DAY_EDITS };
  const groups = dayGroups(data, state);
  const groupOf = new Map<LiftData, LoggerGroup>();
  for (const group of groups) for (const member of group.members) groupOf.set(member, group);
  // Each card's sets in the order it shows them.
  const order = data.flatMap((lift) => {
    const group = groupOf.get(lift);
    if (!group) return lift.workingSets.map((set) => ({ lift, set }));
    return group.members[0] === lift ? groupRounds(group.members).flat() : [];
  });
  const first = order.find(({ lift, set }) => !loggedSets.has(setKey(lift, set.setNum)));
  const index = first && indexOf.get(first.lift);
  const next = first && index !== undefined ? { index, key: setKey(first.lift, first.set.setNum) } : undefined;
  return { lifts: data, state, groups, ...(next && { next }) };
}

/** Where the Workout tab goes once a set's Log lands (#3413): a card by its place in `lifts`, or the finish. */
export type MoveAfterLog = { to: 'card'; index: number; name: string } | { to: 'finish' };

/**
 * Once the set `key` is logged, where the Workout tab moves (#3413, requirement-332, as the web
 * logger's #3393): null while its card (its lift, or its superset or circuit) still has a set to
 * log. Otherwise the next card that has one, looking past the last to the first; with none, the
 * first complex with no round saved; then the finish. A lift only the web logs is passed over, as
 * the phone can't tell what is logged there.
 */
export function moveAfterLog(lifts: readonly WorkoutLift[], recordOf: RecordOf, key: string): MoveAfterLog | null {
  const { lifts: data, state, groups } = loggedState(lifts, recordOf);
  const groupOf = new Map<LiftData, LoggerGroup>();
  for (const group of groups) for (const member of group.members) groupOf.set(member, group);
  const open = (lift: LiftData) => lift.workingSets.some((s) => setKey(lift, s.setNum) !== key && !state.loggedSets.has(setKey(lift, s.setNum)));
  // The cards in the order the tab shows them: a group at its first lift's place.
  const cards: { index: number; name: string; members: LiftData[] }[] = [];
  let at = 0;
  for (const [index, l] of lifts.entries()) {
    if (l.kind !== 'sets') continue;
    const lift = data[at++];
    if (!lift) continue;
    const group = groupOf.get(lift);
    if (group && group.members[0] !== lift) continue;
    cards.push({ index, name: group ? groupTitle(group) : l.name, members: group ? [...group.members] : [lift] });
  }
  const here = cards.findIndex((card) => card.members.some((m) => m.workingSets.some((s) => setKey(m, s.setNum) === key)));
  const card = cards[here];
  if (!card || card.members.some(open)) return null;
  const next = [...cards.slice(here + 1), ...cards.slice(0, here)].find((c) => c.members.some(open));
  if (next) return { to: 'card', index: next.index, name: next.name };
  const complex = lifts.findIndex((l) => l.kind === 'complex' && l.slot.logged.length === 0);
  const found = lifts[complex];
  if (found) return { to: 'card', index: complex, name: `${found.name}, complex` };
  return { to: 'finish' };
}

/**
 * The weigh-in on the workout's own day in lbs, as the web logger reads it: "latest" would be a
 * later day's once one exists. A failed read is no weigh-in, which sends the lift to the web.
 */
export function dayBodyWeight(client: ApiClient, date: string): Promise<number | null> {
  return client.fetchBodyWeights({ from: date, to: date }).then(
    (entries) => {
      const entry = entries[0];
      return entry ? convertWeight(entry.weight, entry.unit, 'lbs') : null;
    },
    () => null,
  );
}

/** The workout on the web, for the parts the phone can't log yet. */
export function workoutWebPath(workout: Pick<WorkoutResponse, 'macrocycleNum'> & { workoutNum: number }): string {
  return `/macrocycle/${workout.macrocycleNum}/workout/${workout.workoutNum}`;
}
