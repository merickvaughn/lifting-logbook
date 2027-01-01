import type { Metadata } from 'next';
import type { BodyWeightResponse } from '@lifting-logbook/types';
import { fetchBodyWeights, fetchPhaseStretches, fetchProgramSpec } from '@/lib/api';
import { readMacrocycleDashboard } from '@/lib/currentDashboard';
import { addDaysUTC, parseIsoDate, toIsoDate, withMacrocycleLength } from '@lifting-logbook/core';
import { getActiveProgram } from '@/lib/active-program';
import { calendarWindow, datedProgramPhases, type DatedPhase } from '@lifting-logbook/view-models/calendar';
import { getPreferredUnit } from '@/lib/preferences';
import { getUserToday } from '@/lib/userToday';
import { buildPhaseTemplate, resolveProgramPlanMeta } from '@/lib/programPlan';
import { buildWorkoutDays, workoutDateResolver } from '@lifting-logbook/view-models';
import FocusCalendar from './FocusCalendar';

export const metadata: Metadata = {
  title: 'Calendar — Lifting Logbook',
  description: 'The program and focus blocks on one timeline.',
};

/**
 * The calendar (`/calendar`, #1059): the program's phases and the user's focus blocks on
 * one Gantt. The program row is dated here from the current macrocycle's workouts; focus
 * blocks are fetched in the browser, which knows the user's calendar day (ADR-039 §5).
 */
export default async function CalendarPage() {
  const [program, today] = await Promise.all([getActiveProgram(), getUserToday()]);
  // The weigh-ins line (#1631) reads from where the calendar's window starts. The browser's day
  // can be a day behind this one (no time-zone cookie yet), and a day earlier never starts the
  // window later, so from that day's window start every weigh-in the calendar can draw is read.
  const bodyWeightsFrom = calendarWindow(toIsoDate(addDaysUTC(parseIsoDate(today), -1))).start;
  let bodyWeightsFailed = false;
  const [dashboard, programSpecs, unit, bodyWeights, phaseStretches] = await Promise.all([
    readMacrocycleDashboard(program),
    fetchProgramSpec(program),
    getPreferredUnit(),
    // The calendar keeps the ones in its window. A failed read says so on that row.
    // fallback-covered-by: apps/web/app/(authed)/calendar/page.test.tsx
    fetchBodyWeights({ from: bodyWeightsFrom }).catch((err: unknown): BodyWeightResponse[] => {
      console.error('[CalendarPage] body weight read failed, the calendar shows no line', err);
      bodyWeightsFailed = true;
      return [];
    }),
    // The Diet phase and Training phase rows (#1564). A failed read says so on those rows.
    // fallback-covered-by: apps/web/app/(authed)/calendar/page.test.tsx
    fetchPhaseStretches().catch((err: unknown) => {
      console.error('[CalendarPage] phase stretches read failed, the calendar shows no phases', err);
      return null;
    }),
  ]);
  // As the current macrocycle runs it, with any length chosen for it (#2675).
  const specs = withMacrocycleLength(programSpecs, dashboard?.lengthWeeks);

  let phases: DatedPhase[] = [];
  if (dashboard) {
    const template = buildPhaseTemplate(resolveProgramPlanMeta(program, specs));
    const days = buildWorkoutDays(specs, dashboard.macrocycleStartDate, program);
    phases = datedProgramPhases(template, days, workoutDateResolver(dashboard));
  }

  return (
    <FocusCalendar
      phases={phases}
      unit={unit}
      bodyWeights={bodyWeights}
      bodyWeightsFailed={bodyWeightsFailed}
      phaseStretches={phaseStretches}
    />
  );
}
