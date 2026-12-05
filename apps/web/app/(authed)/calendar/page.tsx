import type { Metadata } from 'next';
import type { BodyWeightResponse } from '@lifting-logbook/types';
import { fetchBodyWeights, fetchMacrocycleDashboard, fetchProgramSpec } from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import { datedProgramPhases, type DatedPhase } from '@/lib/focusCalendar';
import { getPreferredUnit } from '@/lib/preferences';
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
  const program = await getActiveProgram();
  let bodyWeightsFailed = false;
  const [dashboard, specs, unit, bodyWeights] = await Promise.all([
    fetchMacrocycleDashboard(program),
    fetchProgramSpec(program),
    getPreferredUnit(),
    // The weigh-ins line (#1631). The server doesn't know the lifter's day, so the window isn't
    // known here; the calendar keeps the ones in view. A failed read says so on that row.
    // fallback-covered-by: apps/web/app/(authed)/calendar/page.test.tsx
    fetchBodyWeights().catch((err: unknown): BodyWeightResponse[] => {
      console.error('[CalendarPage] body weight read failed, the calendar shows no line', err);
      bodyWeightsFailed = true;
      return [];
    }),
  ]);

  let phases: DatedPhase[] = [];
  if (dashboard) {
    const template = buildPhaseTemplate(resolveProgramPlanMeta(program, specs));
    const days = buildWorkoutDays(specs, dashboard.macrocycleStartDate, program);
    phases = datedProgramPhases(template, days, workoutDateResolver(dashboard));
  }

  return (
    <FocusCalendar phases={phases} unit={unit} bodyWeights={bodyWeights} bodyWeightsFailed={bodyWeightsFailed} />
  );
}
