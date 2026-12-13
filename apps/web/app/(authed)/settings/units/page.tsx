import { fetchUserSettings } from '@/lib/api';
import type { UserSettingsResponse } from '@lifting-logbook/types';
import MidThighDistanceForm from './MidThighDistanceForm';
import UnitForm from './UnitForm';
import styles from '../settings.module.css';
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
};

export const metadata: Metadata = { title: sectionTitle('/settings/units') };

export default async function UnitsPage() {
  // Fall back to empty settings when the API is unreachable — matches
  // settings/weight-rounding/page.tsx, and keeps the build-time prerender from crashing
  // when no API is running.
  // fallback-covered-by: apps/web/app/(authed)/settings/units/page.test.tsx
  const settings = await fetchUserSettings().catch(() => DEFAULT_SETTINGS);
  return (
    <div className={styles.plain}>
      <UnitForm initialUnit={settings.unit} initialLengthUnit={settings.lengthUnit} />
      <MidThighDistanceForm initialDistanceCm={settings.midThighDistanceCm} lengthUnit={settings.lengthUnit} />
    </div>
  );
}
