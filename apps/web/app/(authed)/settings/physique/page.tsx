import type { Metadata } from 'next';
import type { PhysiqueSettingsResponse } from '@lifting-logbook/types';
import { fetchPhysiqueSettings } from '@/lib/api';
import { getPreferredUnit } from '@/lib/preferences';
import { sectionTitle } from '../sections';
import PhysiqueSettingsForm from './PhysiqueSettingsForm';
import styles from '../settings.module.css';

export const metadata: Metadata = { title: sectionTitle('/settings/physique') };

/**
 * Settings > Physique (#2276): the four checks' switches and thresholds, and the lifter's age.
 * Read uncached (api-client's `cache: 'no-store'`), so the form opens on what was last saved.
 */
export default async function PhysiqueSettingsPage() {
  let stored: PhysiqueSettingsResponse | null = null;
  // A maintenance range not yet set starts in the lifter's weight unit (#2874); never throws.
  const unitRead = getPreferredUnit();
  try {
    stored = await fetchPhysiqueSettings();
  } catch (err) {
    // The settings and age are health data: the error's message only, never a body.
    // fallback-covered-by: apps/web/app/(authed)/settings/physique/page.test.tsx
    console.error('[PhysiqueSettingsPage] physique settings fetch failed', err instanceof Error ? err.message : 'unknown error');
  }
  const unit = await unitRead;
  return (
    <div className={styles.plain}>
      {stored === null ?
        <p role="status">We couldn’t load your Physique settings just now. Refresh the page in a moment to try again.</p>
      : <PhysiqueSettingsForm initial={stored} unit={unit} />}
    </div>
  );
}
