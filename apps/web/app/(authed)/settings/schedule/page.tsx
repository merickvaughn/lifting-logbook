import { fetchUserSettings } from '@/lib/api';
import type { UserSettingsResponse } from '@lifting-logbook/types';
import ScheduleForm from './ScheduleForm';
import ComplianceGoalForm from './ComplianceGoalForm';
import type { Metadata } from 'next';
import { sectionTitle } from '../sections';

const DEFAULT_SETTINGS: UserSettingsResponse = {
  activeProgram: null,
  workoutSchedule: null,
  defaultWeightIncrement: null,
  unit: null,
  lengthUnit: 'in',
  defaultProgression: null,
  bodyFatFormula: null,
  midThighDistanceCm: 15.24,
  phaseSuggestionDays: 14,
  complianceGoal: 90,
};

export const metadata: Metadata = { title: sectionTitle('/settings/schedule') };

export default async function SchedulePage() {
  // Fall back to empty settings when the API is unreachable — matches /programs and
  // /macrocycle, and keeps the build-time prerender from crashing when no API is running.
  // fallback-covered-by: apps/web/app/(authed)/settings/schedule/page.test.tsx
  const { settings, failed } = await fetchUserSettings().then(
    (s) => ({ settings: s, failed: false }),
    () => ({ settings: DEFAULT_SETTINGS, failed: true }),
  );
  return (
    <>
      <ScheduleForm
        initialSchedule={settings.workoutSchedule}
        activeProgram={settings.activeProgram}
      />
      {/* Without the saved goal the form says it couldn't load it, rather than show the default. */}
      <ComplianceGoalForm initialGoal={failed ? null : settings.complianceGoal} />
    </>
  );
}
