import Link from 'next/link';
import { fetchBarbellComplexes, fetchCustomPrograms, fetchUserSettings } from '@/lib/api';
import type { UserSettingsResponse } from '@lifting-logbook/types';
import { loadVolumeResolvers } from '@/lib/volumeResolvers';
import { parseEditorDeepLink } from '@/lib/program-editor-link';
import ProgramsTabs from './ProgramsTabs';
import styles from './programs.module.css';
import type { Metadata } from 'next';
import { pageTitle } from '@/lib/page-title';

export const metadata: Metadata = { title: pageTitle('Programs') };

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

export default async function ProgramsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string | string[]; clone?: string | string[] }>;
}) {
  // A link from the program page opens the editor on a program (#976).
  const deepLink = parseEditorDeepLink(await searchParams);
  const [settings, customPrograms, complexes, volumeInputs] = await Promise.all([
    fetchUserSettings().catch(() => DEFAULT_SETTINGS),
    fetchCustomPrograms().catch(() => []),
    // A failed read is null, not empty: the editor then offers lifts only, and names a row that
    // plans a complex as one it couldn't load rather than as deleted.
    // fallback-covered-by: apps/web/app/(authed)/programs/page.test.tsx
    fetchBarbellComplexes().catch((err: unknown) => {
      console.error('[ProgramsPage] complexes fetch failed, the editor offers lifts only', err);
      return null;
    }),
    loadVolumeResolvers('ProgramsPage'),
  ]);

  return (
    <main className={styles.container}>
      <h1 className={styles.heading}>Programs</h1>
      <p className={styles.intro}>
        A program sets your lifts, sets and reps. Choose a built-in one or build your own.
      </p>
      <p className={styles.focusLink}>
        <Link href="/programs/focus">Focus work</Link>: extra accessory work for one muscle area or
        strength quality, for a month, a quarter or a whole macrocycle, on top of your program.
      </p>
      {/* Complexes are kept in Settings, so name them here where they are planned (#2089). */}
      <p className={styles.focusLink}>
        <Link href="/settings/groups">Barbell complexes</Link>: the ones that come with the app
        and your own, in Settings → Complexes &amp; Groups. A program can plan any of them.
      </p>
      <ProgramsTabs
        activeProgram={settings.activeProgram}
        workoutSchedule={settings.workoutSchedule ?? null}
        defaultWeightIncrement={settings.defaultWeightIncrement}
        customPrograms={customPrograms}
        complexes={complexes}
        volumeInputs={volumeInputs}
        deepLink={deepLink}
        // A different link remounts the tabs, so the editor opens on the new program.
        key={deepLink ? JSON.stringify(deepLink) : 'none'}
      />
    </main>
  );
}
