import { notFound } from 'next/navigation';
import {
  fetchCompliance,
  fetchProgramSpec,
  fetchTrainingMaxes,
} from '@/lib/api';
import { readMacrocycleDashboard } from '@/lib/currentDashboard';
import { complianceSummary } from '@lifting-logbook/view-models';
import { getActiveProgram, getUserSettings } from '@/lib/active-program';
import { programChoices } from '@/lib/programChoices';
import { loadComplexes } from '@/lib/loadWorkoutPlan';
import { getPreferredUnit } from '@/lib/preferences';
import { getUserToday } from '@/lib/userToday';
import { loadVolumeResolvers } from '@/lib/volumeResolvers';
import {
  buildDashboardWeeks,
  computeMacrocycleProgress,
  dashboardMesocycleWeeks,
  weeksWithVolume,
} from '@lifting-logbook/view-models/dashboard';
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

  const todayRead = getUserToday();
  const [dashboard, programSpecs, maxes, unit, today, volumeInputs, schedule, compliance] = await Promise.all([
    readMacrocycleDashboard(program),
    fetchProgramSpec(program),
    fetchTrainingMaxes(program),
    getPreferredUnit(),
    todayRead,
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
    // One line of compliance over the quarter (#3339, requirement-322). The dashboard still
    // renders without it; the line is left out.
    todayRead
      .then((day) => fetchCompliance(day))
      .then(complianceSummary, (err: unknown) => {
        // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/page.test.tsx
        console.error('[MacrocycleDashboardPage] compliance fetch failed, showing no compliance line', err);
        return null;
      }),
  ]);

  if (!dashboard || dashboard.macrocycleNum !== requestedMacrocycleNum) {
    notFound();
  }
  const complexes = await loadComplexes(programSpecs, 'MacrocycleDashboardPage');

  // Every workout of the macrocycle, from the dashboard read alone (#740): the rules are shared with
  // the mobile Today tab (#3195). The grid mounts only the open week's cards, so a long program's
  // planned sets cost payload, not render.
  const built = buildDashboardWeeks({
    dashboard,
    programSpecs,
    maxes,
    complexes,
    customLifts: volumeInputs.customLifts,
    unit,
    today,
  });
  const { unlistedLogged, lastDate } = built;

  // Weekly working sets, Planned and Done, per muscle group and per pattern (#1019), counted as
  // the mobile Today tab counts them (#3198).
  const weeks = weeksWithVolume(built, volumeInputs.overrides, volumeInputs.customLifts);

  // Same rule as the plan page: only a 'mesocycle'-style program groups its
  // weeks into blocks. A 'repeating' program (Leangains, RPT, custom) stays flat.
  const mesocycleWeeks = dashboardMesocycleWeeks(program);

  const progress = computeMacrocycleProgress(weeks);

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
        compliance={compliance}
        volumeNotes={{
          muscleSettingsFailed: volumeInputs.overridesFailed,
          customLiftsFailed: volumeInputs.customLiftsFailed,
        }}
      />
    </EndMacrocycle>
  );
}
