import type { Metadata } from 'next';
import type { EquipmentResponse } from '@lifting-logbook/types';
import { fetchEquipment } from '@/lib/api';
import { sectionTitle } from '../sections';
import EquipmentForm from './EquipmentForm';
import styles from '../settings.module.css';

export const metadata: Metadata = { title: sectionTitle('/settings/equipment') };

/** Settings > Equipment (#2287). Read uncached, so the form opens on what was last saved. */
export default async function EquipmentSettingsPage() {
  let stored: EquipmentResponse | null = null;
  try {
    stored = await fetchEquipment();
  } catch (err) {
    // No form: showing "I have everything" here would invite saving over a list that exists.
    // fallback-covered-by: apps/web/app/(authed)/settings/equipment/page.test.tsx
    console.error('[EquipmentSettingsPage] equipment fetch failed', err instanceof Error ? err.message : 'unknown error');
  }
  return (
    <div className={styles.plain}>
      {stored === null ?
        <p role="status">We couldn’t load your equipment just now. Refresh the page in a moment to try again.</p>
      : <EquipmentForm initial={stored.equipment} />}
    </div>
  );
}
