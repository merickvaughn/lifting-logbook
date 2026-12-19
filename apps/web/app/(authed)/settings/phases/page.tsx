import { fetchPhaseStretches, fetchUserSettings } from '@/lib/api';
import PhaseStretchesEditor from './PhaseStretchesEditor';
import PhaseSuggestionDaysForm from './PhaseSuggestionDaysForm';
import type { Metadata } from 'next';
import { sectionTitle } from '../sections';

/**
 * Settings → Phases (#1563): the lifter's diet phase and training phase over stretches of dates
 * (#1560). Each setting is its own timeline, so each gets its own list and form.
 */
export const metadata: Metadata = { title: sectionTitle('/settings/phases') };

export default async function PhasesPage() {
  // The two reads run together. The lead time loads on its own, so its failure leaves the phases
  // usable and says the setting is missing.
  const [stretches, settings] = await Promise.all([
    // fallback-covered-by: apps/web/app/(authed)/settings/phases/page.test.tsx
    fetchPhaseStretches().catch((err: unknown) => {
      console.error('[PhasesPage] phase stretches fetch failed, showing the page as not loaded', err);
      return null;
    }),
    // fallback-covered-by: apps/web/app/(authed)/settings/phases/page.test.tsx
    fetchUserSettings().catch((err: unknown) => {
      console.error('[PhasesPage] user settings fetch failed, hiding the suggestion lead time', err);
      return null;
    }),
  ]);
  if (stretches === null) {
    return (
      <section>
        <h2>Phases</h2>
        <p role="alert">Couldn’t load your diet and training phases. Reload the page to try again.</p>
      </section>
    );
  }
  return (
    <>
      <p>
        Record what your eating and your training were aimed at, and when. Each day can have one diet
        phase and one training phase, or none.
      </p>
      <PhaseStretchesEditor setting="diet" initialStretches={stretches.filter((s) => s.setting === 'diet')} />
      <PhaseStretchesEditor setting="training" initialStretches={stretches.filter((s) => s.setting === 'training')} />
      {settings === null ?
        <p role="alert">Couldn’t load when the Focus page suggests a phase’s focus block. Reload the page to try again.</p>
      : <PhaseSuggestionDaysForm initialDays={settings.phaseSuggestionDays} />}
    </>
  );
}
