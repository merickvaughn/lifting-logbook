import { notFound } from 'next/navigation';
import {
  buildMuscleTargetResolver,
  currentMaxLookup,
  expandComplexSlots,
  isBodyweightLift,
  movementPatternsFor,
  weeklySetsByMuscleGroup,
  weeklySetsByPattern,
  workoutVolumeSlots,
  type LoggedSetGroup,
  type VolumeSlot,
  type WeeklyVolume,
  withMacrocycleLength,
} from '@lifting-logbook/core';
import {
  fetchMacrocycleDashboard,
  fetchProgramSpec,
  fetchTrainingMaxes,
} from '@/lib/api';
import { getActiveProgram, getUserSettings } from '@/lib/active-program';
import { programChoices } from '@/lib/programChoices';
import { plannedLiftName } from '@/lib/liftNames';
import { loadComplexes } from '@/lib/loadWorkoutPlan';
import { getPreferredUnit } from '@/lib/preferences';
import { getUserToday } from '@/lib/userToday';
import { loadVolumeResolvers } from '@/lib/volumeResolvers';
import {
  buildWorkoutDays,
  computeMacrocycleProgress,
  computePlannedSets,
  liftDisplayName,
  planComplex,
  programDayNumber,
  workoutDateResolver,
  workoutStatus,
  type WeekRow,
  type WeekVolumeCounts,
  type WorkoutCell,
} from '@lifting-logbook/view-models';
import { resolveProgramPlanMeta } from '@/lib/programPlan';
import { FINISHED_PARAM, finishedWorkoutNum } from '@/lib/finishedFlag';
import ChangeMacrocycleLength from './ChangeMacrocycleLength';
import EndMacrocycle from './EndMacrocycle';
import MacrocycleDashboardGrid from './MacrocycleDashboardGrid';
import type { Metadata } from 'next';
import { pageTitle, titleNumber } from '@/lib/page-title';

export async function generateMetadata({ params }: { params: Promise<{ macrocycleNum: string }> }): Promise<Metadata> {
  return { title: pageTitle(`Macrocycle ${titleNumber((await params).macrocycleNum)}`) };
}

export default async function MacrocycleDashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ macrocycleNum: string }>;
  searchParams?: Promise<{ [FINISHED_PARAM]?: string | string[] }>;
}) {
  const { macrocycleNum: macrocycleNumParam } = await params;
  // Set by Finish workout, to say on arrival which workout it finished (#2198).
  const finished = finishedWorkoutNum((await searchParams)?.[FINISHED_PARAM]);
  const requestedMacrocycleNum = Number(macrocycleNumParam);
  const program = await getActiveProgram();

  const [dashboard, programSpecs, maxes, unit, today, volumeInputs, schedule] = await Promise.all([
    fetchMacrocycleDashboard(program),
    fetchProgramSpec(program),
    fetchTrainingMaxes(program),
    getPreferredUnit(),
    getUserToday(),
    loadVolumeResolvers('MacrocycleDashboardPage'),
    // The next-macrocycle form shows the schedule (#2317). The dashboard still renders when the
    // settings can't be read; the form then shows no training days, and the macrocycle it starts
    // is still dated by the schedule the API has stored.
    getUserSettings().then(
      (s) => s.workoutSchedule,
      (err: unknown) => {
        // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/page.test.tsx
        console.error('[MacrocycleDashboardPage] settings fetch failed, showing no schedule', err);
        return null;
      },
    ),
  ]);

  if (!dashboard || dashboard.macrocycleNum !== requestedMacrocycleNum) {
    notFound();
  }
  // As this macrocycle runs it, with any length chosen for it (#2675).
  const specs = withMacrocycleLength(programSpecs, dashboard.lengthWeeks);

  // Grid spans the program's full canonical length (leangains 12w → 36 workout
  // days). We eagerly compute planned sets for every tiled workout here: the RSC
  // payload now scales with program length rather than a single block, a conscious
  // trade for dropping the per-workout fetch fan-out below. MacrocycleDashboardGrid only
  // mounts the current week's cards, so client render stays cheap regardless.
  const workoutDays = buildWorkoutDays(specs, dashboard.macrocycleStartDate, program);

  // Per-workout status comes entirely from the macrocycle dashboard response — no
  // per-workout fetch. `weeks` carries schedule-mode dates; the top-level maps
  // cover both modes and, crucially, the tiled week-2+ workouts a no-schedule
  // macrocycle would otherwise 400 on if fetched one-by-one (issue #740). The `?.`/`?? []`
  // guards tolerate a response missing the (required) fields — e.g. an older API
  // pod during a non-atomic web/api rolling deploy — degrading rather than crashing
  // the whole dashboard, matching how the two Sets already tolerate `undefined`.
  // Dates go through the same precedence the Macrocycle Plan's estimate uses (#1023).
  const dateOf = workoutDateResolver(dashboard);
  const skippedWorkoutNums = new Set(dashboard.skippedWorkoutNums ?? []);
  // `logged` derives from lift records (like the dashboard's own week-completion,
  // macrocycle-dashboard.controller.ts) rather than the removed per-workout response, so a
  // workout with any logged record counts as done — consistent across the dashboard.
  const completedWorkoutNums = new Set(dashboard.completedWorkoutNums ?? []);
  // Each workout's lift overrides and logged sets (#1019): the cards show its swaps, and the
  // weekly counts follow them. An older API sends neither, so nothing is overridden or done.
  const liftOverrides = dashboard.liftOverrides ?? {};
  const loggedByWorkout = new Map<number, LoggedSetGroup[]>();
  for (const { workoutNum, ...group } of dashboard.loggedSetCounts ?? []) {
    const groups = loggedByWorkout.get(workoutNum);
    if (groups) groups.push(group);
    else loggedByWorkout.set(workoutNum, [group]);
  }

  const maxFor = currentMaxLookup(maxes);
  const weightFor = (lift: string) => maxFor(lift)?.weight;
  const complexes = await loadComplexes(specs, 'MacrocycleDashboardPage');

  const weekNums = [...new Set(workoutDays.map((w) => w.week))];
  // The lifter's complexes and the built-in ones, as GET /lifts/complexes lists them.
  const componentsOf = (id: string) => complexes.find((c) => c.id === id)?.components.map((c) => c.lift);
  // Import and a swap can store a lift by its id; the page names it as the workout pages do (#1963).
  const liftName = plannedLiftName(specs, volumeInputs.customLifts);
  const countable = (slots: VolumeSlot[]) => slots.map((s) => ({ ...s, lift: liftDisplayName(s.lift, complexes) }));

  // Weekly working sets, Planned and Done, per muscle group and per pattern (#1019).
  const targetsFor = buildMuscleTargetResolver(volumeInputs.overrides, volumeInputs.customLifts);
  const patternsFor = (lift: string) => movementPatternsFor(lift, volumeInputs.customLifts);
  const countsOf = (week: number, slots: VolumeSlot[]): WeekVolumeCounts => {
    const named = ({ counts, uncounted }: WeeklyVolume = { week, counts: [], uncounted: [] }): WeeklyVolume => ({
      week,
      counts,
      uncounted: uncounted.map((u) => ({ ...u, lift: liftName(u.lift) })),
    });
    return {
      muscles: named(weeklySetsByMuscleGroup(slots, targetsFor)[0]),
      patterns: named(weeklySetsByPattern(slots, patternsFor)[0]),
    };
  };

  const weeks: WeekRow[] = weekNums.map((week) => {
    const planned: VolumeSlot[] = [];
    const done: VolumeSlot[] = [];
    const workouts = workoutDays
      .filter((w) => w.week === week)
      .map((w): WorkoutCell => {
        const logged = completedWorkoutNums.has(w.workoutNum);
        const skipped = skippedWorkoutNums.has(w.workoutNum);
        // Priority: logged day > user override date > API scheduled date > spec-computed date.
        const effectiveDate = dateOf(w);
        // The status rule the phone's current workout reads too (`macrocycleWorkouts`, #3054). The
        // dashboard carries no ended mark (#2850), so a partly logged workout reads as completed;
        // without `ended` the shared rule's type has no 'partial' to map.
        const status: WorkoutCell['status'] = workoutStatus(effectiveDate, logged, skipped, today);
        // Overrides apply to the rows as stored, once for the card and the counts. A planned complex
        // round is a set of each of its lifts (#1818, #2082); sets logged in a complex are already
        // stored per lift. A complex that didn't load is counted under its name, which no muscle
        // claims, so it is listed apart.
        const slots = workoutVolumeSlots(
          week,
          w.lifts,
          liftOverrides[w.workoutNum] ?? [],
          loggedByWorkout.get(w.workoutNum) ?? [],
        );
        if (!skipped) planned.push(...countable(expandComplexSlots(slots.planned, componentsOf)));
        done.push(...countable(slots.done));
        // The card lists the day as its overrides leave it: a swap takes its slot's row, priced
        // from the replacement's own max; an added lift has no row, so no planned sets.
        // Which day of the program the workout is, as the logger's header names it (#1848).
        const dayNumber = programDayNumber(specs, w.offset);
        return {
          workoutNum: w.workoutNum,
          ...(dayNumber !== undefined && { dayNumber }),
          date: effectiveDate,
          status,
          lifts: slots.lifts.map(({ lift, row }) => {
            if (!row) return { name: liftName(liftDisplayName(lift, complexes)), sets: [] };
            const spec = { ...row, lift };
            // A row naming a complex plans from its weakest lift (#1495).
            const complex = planComplex(lift, spec, weightFor, complexes, unit);
            if (complex) return { name: complex.complex.name, sets: complex.plannedSets };
            return {
              name: liftName(lift),
              ...(isBodyweightLift(lift, volumeInputs.customLifts) && { bodyweight: true }),
              sets: computePlannedSets(spec, weightFor(lift) ?? 0, undefined, unit),
            };
          }),
        };
      });
    return { week, workouts, volume: { planned: countsOf(week, planned), done: countsOf(week, done) } };
  });

  // Sets logged in a workout the grid doesn't list, such as one past the program's last day
  // from a schedule saved before #1023: noted under the grid, not dropped (#1019).
  const listed = new Set(workoutDays.map((w) => w.workoutNum));
  const unlistedLogged = [...loggedByWorkout]
    .filter(([workoutNum]) => !listed.has(workoutNum))
    .sort(([a], [b]) => a - b)
    .map(([workoutNum, groups]) => ({ workoutNum, sets: groups.reduce((sum, g) => sum + g.sets, 0) }));

  // Same rule as the plan page: only a 'mesocycle'-style program groups its
  // weeks into blocks. A 'repeating' program (Leangains, RPT, custom) stays flat.
  const planMeta = resolveProgramPlanMeta(program, specs);
  const mesocycleWeeks = planMeta.phaseStyle === 'mesocycle' ? planMeta.mesocycleWeeks : 1;

  const progress = computeMacrocycleProgress(weeks);
  // The last workout's date as the grid dates it, which Change length starts from (#2726).
  const lastDate = workoutDays.reduce<string | null>((latest, w) => {
    const date = dateOf(w);
    return latest === null || date > latest ? date : latest;
  }, null);

  return (
    <EndMacrocycle
      // A switch can start the new program's Macrocycle 1 at this same URL; a new key drops the
      // card's result once the page shows that macrocycle (#2317).
      key={`${program}:${dashboard.macrocycleNum}`}
      program={program}
      macrocycleNum={dashboard.macrocycleNum}
      completedWorkouts={progress.completedWorkouts}
      totalWorkouts={progress.totalWorkouts}
      // Each logged workout's day, as the grid dates it, for the form's overlap notice (#2807).
      loggedDates={Object.values(dashboard.loggedDates ?? {})}
      unit={unit}
      customLifts={volumeInputs.customLifts}
      // The form reads the lifter's custom programs itself, when it needs them (#2368).
      programs={programChoices([], program)}
      schedule={schedule}
      lengthControl={
        <ChangeMacrocycleLength
          program={program}
          macrocycleNum={dashboard.macrocycleNum}
          spec={programSpecs}
          lengthWeeks={dashboard.lengthWeeks}
          lastDate={lastDate}
          scheduled={schedule !== null}
          today={today}
        />
      }
    >
      <MacrocycleDashboardGrid
        macrocycleNum={dashboard.macrocycleNum}
        weeks={weeks}
        unit={unit}
        mesocycleWeeks={mesocycleWeeks}
        unlistedLogged={unlistedLogged}
        today={today}
        finishedWorkoutNum={finished}
        volumeNotes={{
          muscleSettingsFailed: volumeInputs.overridesFailed,
          customLiftsFailed: volumeInputs.customLiftsFailed,
        }}
      />
    </EndMacrocycle>
  );
}
