import { notFound, redirect } from 'next/navigation';
import {
  complexIdOf,
  convertWeight,
  currentMaxLookup,
  isBodyweightLift,
  liftOccurrenceKey,
  lookupLift,
  setRepsTarget,
  topSetNum,
  withOccurrence,
} from '@lifting-logbook/core';
import type {
  BodyWeightResponse,
  CustomLiftResponse,
  SetResponse,
} from '@lifting-logbook/types';
import {
  DEFAULT_WEIGHT_INCREMENT,
} from '@lifting-logbook/types/values';
import {
  fetchAllLiftMetadata,
  fetchBodyWeights,
  fetchCustomLifts,
  fetchModificationMaxes,
  fetchProgramSpec,
  fetchTrainingMaxes,
  fetchWorkout,
} from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import { lifterDemoUrlFor } from '@/lib/lifterDemoUrl';
import { workoutAtLiftPath } from '@/lib/liftVideoLink';
import { loadLifterDemoLinks } from '@/lib/loadLifterDemoLinks';
import { loadProgressionPlans } from '@/lib/loadProgressionPlans';
import { loadComplexes, loadFocusPlan, loadLiftModifications, withBodyweights, type FocusPlanResult } from '@/lib/loadWorkoutPlan';
import { timerGrouping, timerPositions, toTimerLiftPlans } from '@/lib/timerPlan';
import WorkoutTimerProvider from '@/components/timer/WorkoutTimerProvider';
import { movedWorkoutPath } from '@/lib/macrocycleUrl';
import { getPreferredUnit } from '@/lib/preferences';
import { MOVED_WORKOUT_PARAM, movedWorkoutMessage } from '@/lib/movedWorkoutFlag';
import { SAVED_LIFT_PARAM, savedLiftMessage } from '@/lib/savedLiftFlag';
import FinishedNotice from '@/components/FinishedNotice';
import {
  buildLiftDetails,
  groupIntervalRounds,
  liftSets,
  liftSpecsForWorkout,
  planComplex,
  planLift,
  programDayNumber,
  workRestPrefill,
} from '@lifting-logbook/view-models';
import { effectiveDateOf, sessionDateOf } from '@/lib/workoutStatus';
import { hasLoggedFocusWork, isLoggedFocusLift, withFocusLifts } from './focusLifts';
import WorkoutLogger from './WorkoutLogger';
import styles from './WorkoutLogger.module.css';
import type { ComplexSlot, LiftData, LoggedSet, WorkingSetData, WorkoutLoggerProps } from './types';
import type { Metadata } from 'next';
import { pageTitle, titleNumber } from '@/lib/page-title';
import { toCustomLiftName } from '@/lib/liftNames';

export async function generateMetadata({ params }: { params: Promise<{ macrocycleNum: string; workoutNum: string }> }): Promise<Metadata> {
  return { title: pageTitle(`Log Workout ${titleNumber((await params).workoutNum)}`) };
}

/**
 * Hard-coded warm-up implement names for bodyweight-component exercises, by catalog id, so
 * every name a lift goes by gets one ("Dips" and "Dip", "Pull-up" and Leangains' "Weighted
 * Pull-ups").
 * Follow-on: make these configurable per exercise (see proposal open questions).
 */
const WARMUP_IMPLEMENT: Record<string, string> = {
  'chin-up': 'lat pulldown',
  'pull-up': 'lat pulldown',
  'dip': 'dips (unweighted)',
};

/**
 * The bodyweight-component lift `liftName` names, if it is one. A built-in is found by any of
 * its names: a slot name, catalog name or id, or a preset's alias such as "Weighted Pull-ups"
 * (issue #1015). A same-named custom lift's own flag wins over a non-reserved built-in name, as
 * `lookupLift` resolves it (ADR-036, #1319).
 */
function bodyweightLift(
  liftName: string,
  customLifts: readonly CustomLiftResponse[],
): { implement: string | undefined } | undefined {
  if (!isBodyweightLift(liftName, customLifts)) return undefined;
  const { builtIn } = lookupLift(liftName, customLifts);
  // A custom lift sharing a built-in's name keeps that built-in's warm-up implement.
  return { implement: builtIn && WARMUP_IMPLEMENT[builtIn.id] };
}

/** A workout is read-only when every working set across every lift has a logged record. */
function allSetsLogged(lifts: readonly LiftData[]): boolean {
  const total = lifts.reduce((n, l) => n + l.workingSets.length, 0);
  const logged = lifts.reduce((n, l) => n + l.workingSets.filter((s) => s.existing).length, 0);
  return total > 0 && logged === total;
}

export default async function WorkoutLoggingPage({
  params,
  searchParams,
}: {
  params: Promise<{ macrocycleNum: string; workoutNum: string }>;
  searchParams?: Promise<{
    lift?: string | string[];
    [SAVED_LIFT_PARAM]?: string | string[];
    [MOVED_WORKOUT_PARAM]?: string | string[];
  }>;
}) {
  const { macrocycleNum: macrocycleNumParam, workoutNum: workoutNumParam } = await params;
  // The lift to open on, coming back from its settings (#2293), and the lift whose settings were just
  // saved (#2416); one the workout lacks is ignored. `moved`: a logged workout was just moved in (#2790).
  const { lift: openLift, [SAVED_LIFT_PARAM]: saved, [MOVED_WORKOUT_PARAM]: movedIn } = (await searchParams) ?? {};
  const macrocycleNum = Number(macrocycleNumParam);
  const workoutNum = Number(workoutNumParam);

  if (!Number.isInteger(macrocycleNum) || !Number.isInteger(workoutNum) || workoutNum < 1) {
    notFound();
  }

  const program = await getActiveProgram();

  // One read of the lifter's own lifts, shared by bodyweight detection and the progression
  // plans (#1319). A failed read leaves bodyweight to the built-ins.
  // Deleted lifts too, so a planned or logged one keeps its name; the pickers leave them out (#1293).
  const customLiftsRead = fetchCustomLifts({ includeArchived: true });

  // One read of the lifter's lift settings, shared by the progression plans and the how-to links
  // (#2293). Each handles its failure: the plans go by row and catalog, the links by the catalog.
  const liftMetadataRead = fetchAllLiftMetadata();

  const workoutRead = fetchWorkout(program, workoutNum);

  const [workout, specs, maxes, ownMaxes, dayBodyWeight, unit, focus, customLifts, demoLinks] = await Promise.all([
    workoutRead,
    fetchProgramSpec(program),
    fetchTrainingMaxes(program),
    // Modifications' own maxes, which a toggle re-plans from without a fetch (#1153). A failed
    // read plans every lift from the lift's max, and the logger says so when an own toggle is on.
    // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/page.test.tsx
    fetchModificationMaxes(program).then(
      (list): Record<string, number> => Object.fromEntries(list.map((m) => [m.modificationId, m.weight])),
      (err: unknown) => {
        console.error('[WorkoutLoggingPage] own max fetch failed, planning from the lifts’ maxes', err);
        return null;
      },
    ),
    // The weigh-in for the workout's own date: "latest" is the latest date, so a past workout's
    // would never be it once a later one exists. A failed read leaves the gate to ask, as when
    // the day has none.
    // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/page.test.tsx
    workoutRead
      .then((w) => (w ? fetchBodyWeights({ from: sessionDateOf(w), to: sessionDateOf(w) }) : []))
      .then((entries): BodyWeightResponse | null => entries[0] ?? null)
      .catch((err: unknown) => {
        console.error('[WorkoutLoggingPage] body weight read failed, the logger asks for it', err);
        return null;
      }),
    getPreferredUnit(),
    // The same focus work the details page and the timer show (#1060), for the workout's own
    // date (#2581). A failed fetch leaves the planned lifts to log; a missing workout is a 404 below.
    workoutRead.then((w): Promise<FocusPlanResult> =>
      w ? loadFocusPlan(program, workoutNum, 'WorkoutLoggingPage', sessionDateOf(w)) : Promise.resolve({ plan: null, failed: false }),
    ),
    // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/page.test.tsx
    customLiftsRead.catch((err: unknown): CustomLiftResponse[] => {
      console.error('[WorkoutLoggingPage] custom lift read failed, reading bodyweight from built-ins only', err);
      return [];
    }),
    loadLifterDemoLinks('WorkoutLoggingPage', liftMetadataRead),
  ]);

  if (!workout) {
    notFound();
    return null; // unreachable; notFound() throws but TypeScript can't verify without Next.js types
  }
  // The workout read is the current macrocycle's, so an old URL follows it (#1198).
  const moved = movedWorkoutPath(
    typeof openLift === 'string'
      ? workoutAtLiftPath(macrocycleNum, workoutNum, openLift)
      : `/macrocycle/${macrocycleNum}/workout/${workoutNum}`,
    macrocycleNum,
    workout.macrocycleNum,
  );
  if (moved) redirect(moved);

  // Re-use the workout day's body weight so the gate doesn't re-fire mid-session.
  // If the day has none, pass null → gate fires again.
  // Body weight may be stored in kg, but WorkoutLogger's added-load math runs in
  // lbs, so normalize to lbs here (the per-record unit is preserved server-side).
  const initialBodyWeight = dayBodyWeight ? convertWeight(dayBodyWeight.weight, dayBodyWeight.unit, 'lbs') : null;

  const maxFor = currentMaxLookup(maxes);
  const liftSpecs = liftSpecsForWorkout(workout, specs);
  // What each lift plans by besides its row: its progression type and last session (#1211).
  // A complex slot is logged on its own card (#1496): it stays out of `lifts`.
  // Read alongside, with the page, so the toggles don't push the sets down once it is open (#2484).
  const modificationsRead = loadLiftModifications([
    ...workout.lifts.map((l) => l.lift),
    ...(focus.plan?.groups.flatMap((g) => g.items.map((i) => i.lift)) ?? []),
  ]);
  const [progressions, complexList] = await Promise.all([
    loadProgressionPlans(workout, liftSpecs, maxes, 'WorkoutLoggingPage', () => customLiftsRead, () => liftMetadataRead),
    loadComplexes(workout.lifts, 'WorkoutLoggingPage'),
  ]);
  // A test or deload week, read from any row: a lift added for the day has none of its own (#1580).
  const offWeek = liftSpecs.some((s) => s?.weekType !== undefined);

  const complexes: ComplexSlot[] = [];
  // The timer runs on this page (#2709), through every Log: unlike the details page, which stops
  // timing once a set is logged, as it then shows the workout as done. Only a skipped workout has
  // none, so logging a set never changes whether the timer is here, which would remount the logger
  // and lose its place.
  const timerAvailable = !workout.skipped;
  // A logged focus lift comes back as an extra lift, which would take its focus entry's place in
  // the timer's plan; folded back out, as the logger's list does, the plan stays as it was through
  // a Log. A run is anchored on its lift's place in the plan, and one whose plan reorders ends
  // (`reanchorIndex`). (`planned` won't do: it is false for any lift with a set logged.)
  const plan = focus.plan;
  const timerWorkout = plan
    ? { ...workout, lifts: workout.lifts.filter((lift) => !isLoggedFocusLift(lift, plan, workout.lifts)) }
    : workout;
  const grouping = timerGrouping(timerWorkout.lifts, focus.plan);
  // Each lift's place in the timer's plan.
  const positions = timerAvailable ? timerPositions(timerWorkout.lifts, focus.plan, grouping) : undefined;
  workout.lifts.forEach((wl, liftIndex) => {
    const spec = liftSpecs[liftIndex];
    const planned = planComplex(wl.lift, spec, (l) => maxFor(l)?.weight, complexList, unit);
    if (planned === undefined) return;
    const workWeights = planned.plannedSets.filter((s) => s.type === 'work').map((s) => s.weight);
    // The API lists a complex's sets under its slot, each with its lift and round (#1496).
    const logged = wl.sets.flatMap(({ id, setNum, weight, reps, lift, complexRound, holdsMax }) =>
      lift !== undefined && complexRound !== undefined
        ? [{ id, setNum, weight, reps, lift, complexRound, ...(holdsMax && { holdsMax }) }]
        : [],
    );
    // What Finish workout's complex-max reset reads (#1594), for a complex with a max of its own,
    // on a row that doesn't hold the max, in a training week. A complex added for the day has no
    // row: it is done at its max. A complex the day plans twice is asked about once, by the logger.
    const complexId = complexIdOf(wl.lift);
    const resetBasis =
      complexId !== undefined && planned.complex.ownMax && spec?.holdsMax !== true && !offWeek
        ? {
            complexId,
            trainingMax: planned.tm,
            loadShare: spec?.loadPct ?? 1,
            increment: spec?.increment ?? DEFAULT_WEIGHT_INCREMENT,
            added: wl.added === true,
            planned: workWeights,
          }
        : undefined;
    complexes.push({
      complex: planned.complex,
      tm: planned.tm,
      workWeights,
      // Where the API stores the slot's rounds, clear of a removed slot's rows (#1790).
      ordinal: wl.complexSlot ?? complexes.length,
      logged,
      timerAvailable,
      ...(positions?.[liftOccurrenceKey(wl.lift, wl.occurrence)] !== undefined && {
        timerIndex: positions[liftOccurrenceKey(wl.lift, wl.occurrence)],
      }),
      ...(resetBasis && { resetBasis }),
    });
  });

  const workoutLifts: LiftData[] = workout.lifts.flatMap((wl, liftIndex) => {
    if (complexIdOf(wl.lift) !== undefined) return [];
    const tm = maxFor(wl.lift)?.weight ?? 0;

    // The lift's prescription — provides warmUpPct and increment. Resolved through
    // the block week at the workout's day, and for a Manage Lifts replacement from
    // the slot it replaced; `tm` stays the replacement's own (issue #1014).
    const spec = liftSpecs[liftIndex];

    // The plan comes from the spec, the same as on the details page: the API sends
    // an unlogged planned lift with no sets, and a partly logged lift with only the
    // sets logged so far (#1080). An `own` toggle re-plans it in the logger (#1153).
    // Its progression type shapes it here too: a `double` lift plans its range, and a lift
    // with no row on `linear` or `amrap_gated` plans its `repsHigh` (#1211).
    const progression = progressions[liftIndex];
    const bodyweight = bodyweightLift(wl.lift, customLifts);
    // A bodyweight lift's planned drops cut the added load and keep the day's body weight (#1741).
    // An interval group runs the rounds its timing names (#2066).
    const { warmUpSets, workSets } = liftSets(
      groupIntervalRounds(
        planLift(spec, tm, {
          progression,
          unit,
          ...(bodyweight !== undefined && initialBodyWeight !== null && { bodyWeight: initialBodyWeight }),
        }),
        wl.groupTiming,
      ),
    );

    // `planned: false` is the API's contract for "these sets are logged records".
    // Each brings its own record id and notes (issue #978), so the page no longer
    // fetches the whole macrocycle's lift records just to look them up — which also
    // fixes a `replace`-override edge: the old name-based `.find` missed a
    // renamed lift's records, showing its logged sets as unlogged.
    const logged = new Map((wl.planned ? [] : wl.sets).map((s) => [s.setNum, s]));
    const toExisting = (s: SetResponse): LoggedSet => ({
      id: s.id,
      weight: s.weight,
      reps: s.reps,
      notes: s.notes,
      ...(s.modifications && { modifications: s.modifications }),
      ...(s.holdsMax && { holdsMax: true }),
      ...(s.overTime && { overTime: true }),
      ...(s.storedLift !== undefined && { storedLift: s.storedLift }),
      ...(s.plannedWeight !== undefined && { plannedWeight: s.plannedWeight }),
      // Whether a bodyweight set was stored as added load or as the total (#1628).
      ...(s.loggedBodyWeight !== undefined && { loggedBodyWeight: s.loggedBodyWeight }),
      // A staged set's style and stages, which a stage rule of `all` reads (#1740).
      ...(s.setStyle !== undefined && { setStyle: s.setStyle }),
      ...(s.stages !== undefined && { stages: s.stages }),
      // The group the set was done in, which groups the day again on reload (#1744).
      ...(s.setGroup !== undefined && { setGroup: s.setGroup }),
    });

    // The spec's AMRAP flag marks the lift's top set: its heaviest working set, the
    // last of them when the weights are equal (#1086). That is set 1 of a descending
    // (`wtDecrementPct` > 0) lift, the last set of an ascending one (#1819), and the last
    // set of straight sets.
    const topLoad = Math.max(...workSets.map((p) => p.totalLoad));
    const amrapIndex = workSets.map((p) => p.totalLoad).lastIndexOf(topLoad);
    // A work/rest lift's rounds open at last time's reps, round by round (#2150).
    const workRest = wl.groupTiming?.kind === 'workrest';
    const prefill = workRestPrefill(wl.groupTiming, wl.lastSession);
    const workingSets: WorkingSetData[] = workSets.map((p, i) => {
      const { setNum } = p;
      const record = logged.get(setNum);
      logged.delete(setNum);
      return {
        setNum,
        totalLoad: p.totalLoad,
        reps: p.reps,
        // A work/rest round ends on the clock, so none is taken to failure (#2150).
        amrap: Boolean(spec?.amrap) && !workRest && i === amrapIndex,
        ...(record && { existing: toExisting(record) }),
        ...(prefill?.[i] !== undefined && { prefillReps: prefill[i] }),
        // The last set's planned stages, which its form opens with (#1741).
        ...(p.stagePlan && { stagePlan: p.stagePlan }),
      };
    });
    // A logged set the plan has no slot for (an extra set, or a lift with no
    // prescription) still shows, as logged.
    for (const s of [...logged.values()].sort((a, b) => a.setNum - b.setNum)) {
      workingSets.push({ setNum: s.setNum, totalLoad: s.weight, reps: s.reps, amrap: s.amrap, existing: toExisting(s) });
    }

    // What Finish workout's training-max reset reads (#1580), for a lift whose sets the
    // end-of-macrocycle pass would read as it does: a lift's first occurrence (#1027), on a row that
    // moves its max (#1527), in a training week (`offWeek`). A swap's plan is the slot's row priced
    // from its own max, as here, and the logger reads only the sets stored under it; a bodyweight
    // lift is read in total load (#1608). `planned` is the plan's sets alone, before any logged past it.
    const basis =
      progression &&
      !wl.occurrence &&
      spec?.holdsMax !== true &&
      !offWeek
        ? {
            type: progression.rule.type,
            target: spec ? spec.reps : progression.rule.repsHigh,
            increment: progression.rule.increment,
            loadShare: spec?.loadPct ?? 1,
            // A stored max of 0 is no max: #1246's dialog asks for one instead.
            trainingMax: tm > 0 ? tm : null,
            // Each set's own target when the row gives them (#1819), which the reset reads in place of `target`.
            planned: workSets.map((p) => ({
              setNum: p.setNum,
              weight: p.totalLoad,
              // A work/rest lift's rounds all aim at the top set's reps (#2150), as `updateMaxes` reads them.
              ...(spec?.setReps && { reps: setRepsTarget(spec, workRest ? topSetNum(spec) : p.setNum) }),
            })),
            // The slot's last-set plan, which a swapped-in lift keeps (#1740); a clock has no room for one.
            ...(wl.lastSet && !workRest && { lastSet: wl.lastSet }),
            // The row's increment, which the plan's drops round to, so the reset reads the drops
            // the set's plan could give it (#1741).
            ...(spec && { lastSetIncrement: spec.increment }),
          }
        : undefined;

    return {
      lift: wl.lift,
      // Each occurrence of a lift the day plans twice logs its own sets (#1027).
      ...withOccurrence(wl.occurrence),
      isBodyweightComponent: bodyweight !== undefined,
      warmUpImplement: bodyweight?.implement,
      warmUpSets,
      workingSets,
      ...(!wl.replaces && spec?.modifications?.length && { startOn: spec.modifications }),
      ...(spec && { plan: { spec, liftMax: tm, unit, ...(progression && { progression }) } }),
      ...(progression && { progressionRule: { type: progression.rule.type, increment: progression.rule.increment } }),
      ...(wl.added && { added: true }),
      // The superset or circuit the workout plans it in, logged on one card (#1744).
      ...(wl.group !== undefined && { group: wl.group }),
      ...(wl.groupTiming !== undefined && { groupTiming: wl.groupTiming }),
      ...(wl.dayGroupId !== undefined && { dayGroupId: wl.dayGroupId }),
      // The lift whose slot it took, so a pairing for this workout follows the swap (#1744).
      ...(wl.replaces !== undefined && { replaces: wl.replaces }),
      ...(wl.replacesOccurrence !== undefined && { replacesOccurrence: wl.replacesOccurrence }),
      ...(basis && { resetBasis: basis }),
    };
  });

  // The focus plan is today's (only a wave lift's week follows the workout's date, #2581), so it
  // joins the workouts the details page offers it on (not
  // logged yet, not skipped), the workout being logged today, and one whose focus work is
  // already under way. An older workout, logged on its own day, stays as it was: today's
  // focus lifts logged against its date would fall outside the focus block's range.
  const anyLogged = workoutLifts.some((l) => l.workingSets.some((s) => s.existing));
  const offerFocus =
    focus.plan !== null &&
    !workout.skipped &&
    (!anyLogged ||
      effectiveDateOf(workout) === focus.plan.today ||
      hasLoggedFocusWork(workoutLifts, focus.plan));
  // The lifter's own how-to links go on last, so a focus lift gets its own too (#2293).
  const demoUrlFor = lifterDemoUrlFor(demoLinks, customLifts);
  const lifts = (offerFocus && focus.plan ? withFocusLifts(workoutLifts, focus.plan, unit) : workoutLifts).map((l) => {
    const demoUrl = demoUrlFor(l.lift);
    return demoUrl === undefined ? l : { ...l, demoUrl };
  });

  const hasBodyweightComponent = lifts.some((l) => l.isBodyweightComponent);

  const isReadOnly = allSetsLogged(lifts);
  // A read-only workout shows no toggles, so it doesn't wait for them.
  const modifications = isReadOnly ? null : await modificationsRead;
  // The Day N the + Group labels name, as the program editor numbers the days (#1744).
  const dayNumber = typeof workout.offset === 'number' ? programDayNumber(specs, workout.offset) : undefined;

  const props: WorkoutLoggerProps = {
    program,
    macrocycleNum,
    ...(workout.macrocycleId !== undefined && { macrocycleId: workout.macrocycleId }),
    workoutNum,
    // The day of the program week, which + Group pairs lifts on for every Day N (#1744).
    ...(typeof workout.offset === 'number' && { offset: workout.offset }),
    ...(dayNumber !== undefined && { dayNumber }),
    week: workout.week,
    date: sessionDateOf(workout),
    lifts,
    // Names only: the Finish dialog shows a lift stored under a custom lift's id by name (#1758).
    ...(customLifts.length > 0 && { customLifts: customLifts.map(toCustomLiftName) }),
    hasBodyweightComponent,
    isReadOnly,
    initialBodyWeight,
    ...(dayBodyWeight && { dayWeighIn: { weight: dayBodyWeight.weight, unit: dayBodyWeight.unit } }),
    unit,
    ownMaxes,
    modifications,
    ...(complexes.length > 0 && { complexes }),
    ...(typeof openLift === 'string' && { openLift }),
    ...(movedIn !== undefined && { askMaxesOnOpen: true }),
  };

  // The timer runs here as on the details page (#2709), so a lifter logs each set's reps beside
  // its countdown. Its plan is built as `loadWorkoutPlan` builds it, from this page's reads, and
  // the run is stored per workout, so one started on either page carries over to the other. A run
  // keeps going after the last set is logged, until the lifter ends it.
  const timerLifts =
    timerAvailable
      ? toTimerLiftPlans(
          withBodyweights(buildLiftDetails(timerWorkout, specs, maxes, progressions, complexList, unit), customLifts, initialBodyWeight),
          unit,
          customLifts,
          focus.plan,
        )
      : null;
  if (positions) props.timerPositions = positions;
  const logger = <WorkoutLogger {...props} />;

  const savedMessage = savedLiftMessage(saved, workout.lifts, customLifts);

  return (
    <>
      <div className={styles.savedNotice}>
        <FinishedNotice flag={SAVED_LIFT_PARAM} message={savedMessage} />
        <FinishedNotice flag={MOVED_WORKOUT_PARAM} message={movedIn !== undefined ? movedWorkoutMessage(macrocycleNum, workoutNum) : null} />
      </div>
      {timerLifts ? (
        <WorkoutTimerProvider
          lifts={timerLifts}
          grouping={grouping}
          program={program}
          macrocycleNum={macrocycleNum}
          macrocycleId={workout.macrocycleId}
          workoutNum={workoutNum}
          title={`Workout ${workoutNum} · Week ${workout.week}`}
        >
          {logger}
        </WorkoutTimerProvider>
      ) : (
        logger
      )}
    </>
  );
}
