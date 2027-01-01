import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { getActiveProgram } from '@/lib/active-program';
import { fetchPhaseStretches } from '@/lib/api';
import { phaseTag } from '@/lib/phases';
import { loadFocusPlan, loadWorkoutPlan, type FocusPlanResult } from '@/lib/loadWorkoutPlan';
import { loadEquipmentMarker, slotEquipment } from '@/lib/loadEquipmentMarker';
import { movedWorkoutPath } from '@/lib/macrocycleUrl';
import { plannedLiftName, toCustomLiftName } from '@/lib/liftNames';
import { FOCUS_WORK_FAILED } from '@lifting-logbook/view-models/focusWorkout';
import { timerGrouping } from '@lifting-logbook/view-models/timer';
import { hasLoggedSets, isTimeable, liftDisplayName, skipReasonText, slotName } from '@lifting-logbook/view-models';
import WorkoutTimerProvider from '@/components/timer/WorkoutTimerProvider';
import PhaseTag from '@/components/PhaseTag';
import { EquipmentSwapsProvider } from '@/components/equipment/EquipmentSwaps';
import CollapsibleLiftList from './CollapsibleLiftList';
import DuplicateLiftAdvisory from './DuplicateLiftAdvisory';
import FocusWorkout from './FocusWorkout';
import SetPlayHint from './SetPlayHint';
import StartTimedWorkout from '@/components/timer/StartTimedWorkout';
import RescheduleForm from './RescheduleForm';
import SkipForm from './SkipForm';
import UseLoggedWorkout from './UseLoggedWorkout';
import { loadLoggedWorkouts } from './loggedWorkouts';
import styles from './detail.module.css';
import type { Metadata } from 'next';
import { pageTitle, titleNumber } from '@/lib/page-title';

export async function generateMetadata({ params }: { params: Promise<{ macrocycleNum: string; workoutNum: string }> }): Promise<Metadata> {
  return { title: pageTitle(`Workout ${titleNumber((await params).workoutNum)}`) };
}

export default async function WorkoutDetailPage({
  params,
}: {
  params: Promise<{ macrocycleNum: string; workoutNum: string }>;
}) {
  const { macrocycleNum: macrocycleNumParam, workoutNum: workoutNumParam } = await params;
  const macrocycleNum = Number(macrocycleNumParam);
  const workoutNum = Number(workoutNumParam);

  if (!Number.isInteger(macrocycleNum) || !Number.isInteger(workoutNum) || workoutNum < 1) {
    notFound();
  }

  // The lifter's diet and training phases, for the tag under the date (#1564). Started first so it
  // runs beside the plan's reads. A failed read shows no tag and leaves the rest of the page alone.
  // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/detail/page.test.tsx
  const stretchesLoad = fetchPhaseStretches().catch((err: unknown) => {
    console.error('[WorkoutDetailPage] phase stretches fetch failed, showing no phase tag', err);
    return null;
  });

  // Marks the lifts the lifter's equipment can't do (#2288); beside the plan's reads too.
  const markerLoad = loadEquipmentMarker('WorkoutDetailPage');

  const program = await getActiveProgram();
  // One loader for this page's plan, built as the logger builds its own, so the
  // plan the dock counts down here and there is the same computation. Its
  // custom-lift fetch is started up front but awaited only through
  // `plan.timerLifts()` — see `WorkoutPlan.timerLifts` for why that matters on
  // the app's most-visited page.
  const plan = await loadWorkoutPlan(program, workoutNum, 'WorkoutDetailPage');

  if (!plan) {
    notFound();
    return null;
  }

  const { workout, dayNumber, unit, status, sessionDate, liftDetails } = plan;
  // A program row can store a custom lift's id or a catalog id (#1780). Only the id and name
  // cross to the client components, which show a stored `lift` through `plannedLiftName`.
  const customLifts = plan.customLifts.map(toCustomLiftName);
  const liftName = plannedLiftName(liftDetails, customLifts);
  // The plan is the current macrocycle's, so an old URL follows it (#1198).
  const moved = movedWorkoutPath(`/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail`, macrocycleNum, workout.macrocycleNum);
  if (moved) redirect(moved);
  const { macrocycleId } = workout;

  // A finished or skipped workout has nothing left to time, so the timer is not
  // mounted at all rather than being mounted and hidden. The dashboard offers a
  // timed start by the same check, `isTimeable`, so the two cannot disagree.
  const timerAvailable = isTimeable(status);
  // Focus work (#1058) is offered on the same workouts the timer is: there is no
  // focus work left to do on one already logged or skipped. A failed fetch is
  // not fatal: the page falls back to the planned lifts with a notice. The timer's
  // plan queues the focus lifts too (#1060), so it takes the same fetch, in flight.
  const focusLoad: Promise<FocusPlanResult> =
    timerAvailable ?
      loadFocusPlan(program, workoutNum, 'WorkoutDetailPage', sessionDate)
    : Promise.resolve({ plan: null, failed: false });
  const actualSets = workout.lifts.reduce((acc, wl) => acc + wl.sets.length, 0);
  // A workout with nothing logged can take one logged elsewhere (#2790); the plan is always the
  // current macrocycle's, the only one a workout can move into.
  const [focus, timerLifts, stretches, marker, loggedWorkouts] = await Promise.all([
    focusLoad,
    timerAvailable ? plan.timerLifts(focusLoad.then((f) => f.plan)) : Promise.resolve([]),
    stretchesLoad,
    markerLoad,
    actualSets === 0 && macrocycleId ? loadLoggedWorkouts(program, macrocycleNum, 'WorkoutDetailPage') : Promise.resolve([]),
  ]);
  // One per `workout.lifts` entry, read by its index, as `buildLiftDetails` maps those one to one
  // and takes its `progressions` the same way.
  const equipment = slotEquipment(workout.lifts, marker, timerAvailable);
  // The sets logged so far, which the list marks Logged whatever the timer did (#2731). A lift with
  // none lists its planned sets, which aren't logged ones.
  const loggedSetNums = workout.lifts.map((wl) => (wl.planned ? [] : wl.sets.map((s) => s.setNum)));
  // Without an active focus block the page keeps its plain layout.
  const focusPlan = focus.plan;
  const tag = stretches ? phaseTag(stretches, sessionDate) : null;

  const plannedSets = liftDetails.reduce((acc, d) => acc + d.warmUpCount + d.workCount, 0);
  // A complex logs a set per lift per round, so its planned rounds can't be compared with those.
  const plannedWork = liftDetails.some((d) => d.complex) ? 0 : liftDetails.reduce((acc, d) => acc + d.workCount, 0);
  const loggedSets = actualSets < plannedWork ? `${actualSets} of ${plannedWork}` : actualSets;
  const logged = hasLoggedSets(status);
  const displaySets = logged ? loggedSets : plannedSets;
  const skipText = skipReasonText(workout.skipReasonCode, workout.skipReason);

  const statusLabel =
    status === 'completed' ? '✓ Done'
    : status === 'partial' ? 'Partly logged'
    : status === 'upcoming' ? 'Upcoming'
    : status === 'skipped' ? '⊘ Skipped'
    : 'Missed';

  const body = (
    <>
      <Link href={`/macrocycle/${macrocycleNum}`} className={styles.backLink}>
        ← Back to macrocycle
      </Link>

      <header className={styles.header}>
        {/* The page's title for a heading outline; the date and week below say it visibly (#1838). */}
        <h1 className={styles.srOnly}>
          Workout {workoutNum} · Week {workout.week}
          {dayNumber !== undefined && `, Day ${dayNumber}`}
        </h1>
        <div className={styles.headerMeta}>
          <time dateTime={sessionDate} className={styles.date}>
            {sessionDate}
            {/* Logged on another day than it was moved to, this isn't the rescheduled day (#2464). */}
            {workout.overrideDate === sessionDate && (
              <span className={styles.rescheduled}> (rescheduled)</span>
            )}
          </time>
          <span className={styles.weekLabel}>
            Week {workout.week}
            {dayNumber !== undefined && `, Day ${dayNumber}`}
          </span>
          <PhaseTag tag={tag} />
          {status === 'skipped' && skipText && <p className={styles.skipReason}>Reason for skipping: {skipText}</p>}
        </div>
        <span className={`${styles.badge} ${styles[`badge_${status}`]}`}>
          {statusLabel}
        </span>
      </header>

      {/* Shown whatever the status, as Manage Lifts is, which is where a duplicate comes from. */}
      {workout.duplicateLifts && (
        <DuplicateLiftAdvisory
          program={program}
          macrocycleNum={macrocycleNum}
          macrocycleId={macrocycleId}
          workoutNum={workoutNum}
          lifts={workout.duplicateLifts.map((lift) => {
            // `liftDetails` has a slot per workout lift, so a duplicate is found there.
            const slot = liftDetails.find((d) => d.lift === lift);
            return { lift, name: slot ? slotName(slot, liftName) : liftDisplayName(lift, []) };
          })}
        />
      )}

      {/* Above the plan, so starting is a few Tab presses in, not after every lift's and set's
          controls (#2553). */}
      <section className={`${styles.actions} ${styles.startActions}`}>
        {timerAvailable && <StartTimedWorkout />}
        <Link
          href={`/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail/manage-lifts`}
          className={styles.btnSecondary}
        >
          ✏️ Manage Lifts
        </Link>
        {timerAvailable && (
          <Link
            href={`/macrocycle/${macrocycleNum}/workout/${workoutNum}`}
            className={styles.btnSecondary}
          >
            {/* The timer runs in the logger too, so a run started here carries over (#2709). A
                partly logged workout picks up where it stopped (#2851). */}
            {status === 'partial' ? 'Continue Logging' : 'Start Logging'}
          </Link>
        )}
      </section>

      <EquipmentSwapsProvider>
      {focusPlan ?
        <FocusWorkout
          program={program}
          macrocycleNum={macrocycleNum}
          macrocycleId={macrocycleId}
          workoutNum={workoutNum}
          week={workout.week}
          unit={unit}
          liftDetails={liftDetails}
          customLifts={customLifts}
          equipment={equipment}
          loggedSetNums={loggedSetNums}
          plan={focusPlan}
        />
      : <>
          <section className={styles.summarySection}>
            <h2 className={styles.summaryTitle}>Workout Summary</h2>
            <div className={styles.summaryGrid}>
              <div className={styles.summaryItem}>
                <span className={styles.summaryLabel}>Total Lifts</span>
                <span className={styles.summaryValue}>{liftDetails.length}</span>
              </div>
              <div className={styles.summaryItem}>
                <span className={styles.summaryLabel}>
                  {logged ? 'Sets Logged' : 'Total Sets'}
                </span>
                <span className={styles.summaryValue}>{displaySets}</span>
              </div>
            </div>
          </section>

          {focus.failed && (
            <p className={styles.focusNotice} role="status">
              {FOCUS_WORK_FAILED}
            </p>
          )}

          <section className={styles.liftsSection}>
            <h2 className={styles.sectionHeading}>Planned Lifts</h2>
            <SetPlayHint />
            <CollapsibleLiftList
              liftDetails={liftDetails}
              customLifts={customLifts}
              macrocycleNum={macrocycleNum}
              workoutNum={workoutNum}
              unit={unit}
              program={program}
              equipment={equipment}
              loggedSetNums={loggedSetNums}
            />
          </section>
        </>
      }
      </EquipmentSwapsProvider>
    </>
  );

  return (
    <div className={styles.container}>
      {timerAvailable ?
        <WorkoutTimerProvider
          lifts={timerLifts}
          // The dock groups the lifts as the logger's card does, a pairing kept on the device too (#1744).
          grouping={timerGrouping(workout.lifts, focusPlan)}
          program={program}
          macrocycleNum={macrocycleNum}
          macrocycleId={macrocycleId}
          workoutNum={workoutNum}
          title={`Workout ${workoutNum} · Week ${workout.week}`}
        >
          {body}
        </WorkoutTimerProvider>
      : body}
      {/* Outside the timer's provider: a skip unmounts it, and these would lose their message and
          keyboard focus (#2472). */}
      <section className={`${styles.actions} ${styles.planActions}`}>
        <RescheduleForm
          program={program}
          macrocycleNum={macrocycleNum}
          macrocycleId={macrocycleId}
          workoutNum={workoutNum}
          currentDate={sessionDate}
        />
        {loggedWorkouts.length > 0 && macrocycleId && (
          <UseLoggedWorkout
            program={program}
            macrocycleNum={macrocycleNum}
            macrocycleId={macrocycleId}
            workoutNum={workoutNum}
            workouts={loggedWorkouts}
          />
        )}
        {!logged && (
          <SkipForm
            program={program}
            macrocycleNum={macrocycleNum}
            macrocycleId={macrocycleId}
            workoutNum={workoutNum}
            skipped={workout.skipped}
          />
        )}
      </section>
    </div>
  );
}
