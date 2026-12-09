import { notFound } from 'next/navigation';
import {
  applyLiftOverrides,
  buildMuscleTargetResolver,
  currentMaxLookup,
  movementPatternsFor,
  plannedLiftRows,
  weeklySetsByMuscleGroup,
  weeklySetsByPattern,
  workoutVolumeSlots,
  type LoggedSetGroup,
  type VolumeSlot,
  type WeeklyVolume,
} from '@lifting-logbook/core';
import {
  fetchMacrocycleDashboard,
  fetchProgramSpec,
  fetchTrainingMaxes,
} from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import { loadComplexes } from '@/lib/loadWorkoutPlan';
import { getPreferredUnit } from '@/lib/preferences';
import { getUserToday } from '@/lib/userToday';
import { loadVolumeResolvers } from '@/lib/volumeResolvers';
import {
  buildWorkoutDays,
  computePlannedSets,
  liftDisplayName,
  planComplex,
  workoutDateResolver,
  type WeekRow,
  type WeekVolumeCounts,
  type WorkoutCell,
} from '@lifting-logbook/view-models';
import { resolveProgramPlanMeta } from '@/lib/programPlan';
import MacrocycleDashboardGrid from './MacrocycleDashboardGrid';

export default async function MacrocycleDashboardPage({
  params,
}: {
  params: Promise<{ macrocycleNum: string }>;
}) {
  const { macrocycleNum: macrocycleNumParam } = await params;
  const requestedMacrocycleNum = Number(macrocycleNumParam);
  const program = await getActiveProgram();

  const [dashboard, specs, maxes, unit, today, volumeInputs] = await Promise.all([
    fetchMacrocycleDashboard(program),
    fetchProgramSpec(program),
    fetchTrainingMaxes(program),
    getPreferredUnit(),
    getUserToday(),
    loadVolumeResolvers('MacrocycleDashboardPage'),
  ]);

  if (!dashboard || dashboard.macrocycleNum !== requestedMacrocycleNum) {
    notFound();
  }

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
    loggedByWorkout.set(workoutNum, [...(loggedByWorkout.get(workoutNum) ?? []), group]);
  }

  const maxFor = currentMaxLookup(maxes);
  const weightFor = (lift: string) => maxFor(lift)?.weight;
  const complexes = await loadComplexes(specs, 'MacrocycleDashboardPage');

  const weekNums = [...new Set(workoutDays.map((w) => w.week))];

  // Weekly working sets, Planned and Done, per muscle group and per pattern (#1019).
  const targetsFor = buildMuscleTargetResolver(volumeInputs.overrides, volumeInputs.customLifts);
  const patternsFor = (lift: string) => movementPatternsFor(lift, volumeInputs.customLifts);
  const countsOf = (week: number, slots: VolumeSlot[]): WeekVolumeCounts => {
    const empty: WeeklyVolume = { week, counts: [], uncounted: [] };
    return {
      muscles: weeklySetsByMuscleGroup(slots, targetsFor)[0] ?? empty,
      patterns: weeklySetsByPattern(slots, patternsFor)[0] ?? empty,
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
        // Priority: user override date > API scheduled date > spec-computed date.
        const effectiveDate = dateOf(w);
        const status: WorkoutCell['status'] = logged
          ? 'completed'
          : skipped
            ? 'skipped'
            : effectiveDate < today
              ? 'missed'
              : 'upcoming';
        const overrides = liftOverrides[w.workoutNum] ?? [];
        // A row naming a complex is counted under the complex's name, which no muscle claims.
        const dayRows = w.lifts.map((row) => ({ lift: liftDisplayName(row.lift, complexes), sets: row.sets }));
        const slots = workoutVolumeSlots(week, dayRows, overrides, loggedByWorkout.get(w.workoutNum) ?? []);
        if (!skipped) planned.push(...slots.planned);
        done.push(...slots.done);
        // The card lists the day as its overrides leave it: a swap takes its slot's row, priced
        // from the replacement's own max; an added lift has no row, so no planned sets.
        const { planned: plannedLifts } = applyLiftOverrides(
          w.lifts.map((row) => row.lift),
          overrides,
        );
        const rows = plannedLiftRows(w.lifts, plannedLifts);
        return {
          workoutNum: w.workoutNum,
          date: effectiveDate,
          status,
          lifts: plannedLifts.map(({ lift }, i) => {
            const row = rows[i];
            if (!row) return { name: liftDisplayName(lift, complexes), sets: [] };
            const spec = { ...row, lift };
            // A row naming a complex plans from its weakest lift (#1495).
            const complex = planComplex(lift, spec, weightFor, complexes);
            if (complex) return { name: complex.complex.name, sets: complex.plannedSets };
            return { name: lift, sets: computePlannedSets(spec, weightFor(lift) ?? 0) };
          }),
        };
      });
    return { week, workouts, volume: { planned: countsOf(week, planned), done: countsOf(week, done) } };
  });

  // Sets logged in a workout the grid doesn't list, such as one past the program's last day
  // from a schedule saved before #1023: noted under the grid, not dropped (#1019).
  const listed = new Set(workoutDays.map((w) => w.workoutNum));
  const unlistedSets = new Map<number, number>();
  for (const { workoutNum, sets } of dashboard.loggedSetCounts ?? []) {
    if (!listed.has(workoutNum)) unlistedSets.set(workoutNum, (unlistedSets.get(workoutNum) ?? 0) + sets);
  }
  const unlistedLogged = [...unlistedSets]
    .sort(([a], [b]) => a - b)
    .map(([workoutNum, sets]) => ({ workoutNum, sets }));

  // Same rule as the plan page: only a 'mesocycle'-style program groups its
  // weeks into blocks. A 'repeating' program (Leangains, RPT, custom) stays flat.
  const planMeta = resolveProgramPlanMeta(program, specs);
  const mesocycleWeeks = planMeta.phaseStyle === 'mesocycle' ? planMeta.mesocycleWeeks : 1;

  return (
    <MacrocycleDashboardGrid
      macrocycleNum={dashboard.macrocycleNum}
      weeks={weeks}
      unit={unit}
      mesocycleWeeks={mesocycleWeeks}
      unlistedLogged={unlistedLogged}
      volumeNotes={{
        overridesFailed: volumeInputs.overridesFailed,
        customLiftsFailed: volumeInputs.customLiftsFailed,
      }}
    />
  );
}
