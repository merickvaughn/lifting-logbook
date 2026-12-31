import type { Metadata } from 'next';
import type { EquipmentResponse } from '@lifting-logbook/types';
import { fetchCustomLifts, fetchEquipment, fetchProgramSpec } from '@/lib/api';
import { readMacrocycleDashboard } from '@/lib/currentDashboard';
import { getActiveProgram } from '@/lib/active-program';
import { sectionTitle } from '../sections';
import EquipmentForm, { type ProgramLifts } from './EquipmentForm';
import styles from '../settings.module.css';

export const metadata: Metadata = { title: sectionTitle('/settings/equipment') };

/**
 * The current program's page and lifts, so a save can say how many of them the new list can't do
 * and link to where they're marked (#2534). Null when either read fails or there's no macrocycle:
 * the form then saves as before, without the link.
 */
async function loadProgramLifts(): Promise<ProgramLifts | null> {
  try {
    const program = await getActiveProgram();
    const [dashboard, specs, customLifts] = await Promise.all([
      readMacrocycleDashboard(program),
      fetchProgramSpec(program),
      fetchCustomLifts(),
    ]);
    if (!dashboard) return null;
    // The program page never marks a custom lift, even one named like a built-in, so neither does the count.
    const custom = new Set(customLifts.flatMap(({ id, name }) => [id, name]));
    const lifts = [...new Set(specs.map(({ lift }) => lift))].filter((lift) => !custom.has(lift));
    return { href: `/macrocycle/${dashboard.macrocycleNum}/program`, lifts };
  } catch (err) {
    // fallback-covered-by: apps/web/app/(authed)/settings/equipment/page.test.tsx
    console.error('[EquipmentSettingsPage] program read failed, no link to its marks', err instanceof Error ? err.message : 'unknown error');
    return null;
  }
}

/** Settings > Equipment (#2287). Read uncached, so the form opens on what was last saved. */
export default async function EquipmentSettingsPage() {
  let stored: EquipmentResponse | null = null;
  const programRead = loadProgramLifts();
  try {
    stored = await fetchEquipment();
  } catch (err) {
    // No form: showing "I have everything" here would invite saving over a list that exists.
    // fallback-covered-by: apps/web/app/(authed)/settings/equipment/page.test.tsx
    console.error('[EquipmentSettingsPage] equipment fetch failed', err instanceof Error ? err.message : 'unknown error');
  }
  const program = await programRead;
  return (
    <div className={styles.plain}>
      {stored === null ?
        <p role="status">We couldn’t load your equipment just now. Refresh the page in a moment to try again.</p>
      : <EquipmentForm initial={stored.equipment} program={program} />}
    </div>
  );
}
