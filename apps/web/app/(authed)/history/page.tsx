import Link from 'next/link';
import {
  fetchCompliance,
  fetchCustomLifts,
  fetchImportBatches,
  fetchLiftRecords,
  fetchMacrocycles,
  fetchMeasurements,
  fetchNonCycleRecords,
  fetchPhaseStretches,
  fetchTrainingMaxHistory,
} from '@/lib/api';
import { getMidThighDistanceCm, getPreferredLengthUnit, getPreferredUnit } from '@/lib/preferences';
import { readUserPrograms } from '@/lib/read-user-programs';
import type {
  BodyMeasurementResponse,
  CustomLiftResponse,
  ImportBatchSummary,
  LiftRecordResponse,
  MacrocycleSummaryResponse,
  PhaseStretchResponse,
  TrainingMaxHistoryEntryResponse,
} from '@lifting-logbook/types';
import { enrichLiftRecords } from '@lifting-logbook/view-models/history';
import { complianceDetail } from '@lifting-logbook/view-models';
import { activeProgramLabel } from '@lifting-logbook/view-models/userPrograms';
import { getUserToday } from '@/lib/userToday';
import ComplianceSection from './ComplianceSection';
import FinishedNotice from '@/components/FinishedNotice';
import { FINISHED_PARAM, finishedWorkoutNum } from '@/lib/finishedFlag';
import HistoryTabs from './HistoryTabs';
import { historyTab } from './historyTab';
import styles from './history.module.css';
import type { Metadata } from 'next';
import { pageTitle } from '@/lib/page-title';

export const metadata: Metadata = { title: pageTitle('Lift History') };

export type { EnrichedRecord } from '@lifting-logbook/view-models/history';

export default async function HistoryPage({ searchParams }: { searchParams: Promise<{ program?: string | string[]; tab?: string | string[]; [FINISHED_PARAM]?: string | string[] }> }) {
  // Wrap the API calls so a transient failure (expired session token, API
  // unavailable) surfaces a non-blocking notice rather than crashing the server
  // component or silently rendering an empty page that reads as "no history yet".
  // The `.catch()` fallbacks keep the tabs rendering (graceful degradation);
  // `loadFailed` distinguishes a real fetch failure from a genuinely empty history.
  let loadFailed = false;
  let importsFailed = false;
  let measurementsFailed = false;

  // Program compliance over the quarter, and the skip reasons behind it (#3339). Read alongside the
  // rest; without it the section says so, and nothing else changes.
  // fallback-covered-by: apps/web/app/(authed)/history/page.test.tsx
  const complianceRead = getUserToday()
    .then((today) => fetchCompliance(today))
    .catch((err: unknown) => {
      console.error('[HistoryPage] compliance fetch failed, saying so in its section', err);
      return null;
    });

  // Any of the lifter's programs, not only the active one, since an import can go into any of
  // them (#1300), including a template holding only macrocycles (#1304).
  const [{ program: requested, tab, [FINISHED_PARAM]: finishedParam }, { activeProgram, programs, failed: programsFailed }] = await Promise.all([
    searchParams,
    // fallback-covered-by: apps/web/app/(authed)/history/page.test.tsx
    readUserPrograms('HistoryPage', { macrocycles: true }),
  ]);
  if (programsFailed) loadFailed = true;
  const finished = finishedWorkoutNum(finishedParam);
  // The program asked for, if it's one of the lifter's; else the active one, else their first.
  // None for an account with no program, whose history is only its non-cycle workouts.
  const program = programs.find((p) => p.id === requested)?.id ?? activeProgram ?? programs[0]?.id;

  // An account with no program has nothing of one to load.
  const fromProgram = <T,>(load: (program: string) => Promise<T>, none: T): Promise<T> =>
    program === undefined ? Promise.resolve(none) : load(program);

  const [programRecords, nonCycleRecords, { entries: tmEntries }, macrocycles, imports, customLifts, unit, measurements, lengthUnit, midThighDistanceCm, phaseStretches] = await Promise.all([
    // fallback-covered-by: apps/web/e2e/staging.spec.ts
    fromProgram(fetchLiftRecords, []).catch((): LiftRecordResponse[] => {
      loadFailed = true;
      return [];
    }),
    // Non-cycle workouts (#1184) are listed whichever program is shown.
    // fallback-covered-by: apps/web/app/(authed)/history/page.test.tsx
    fetchNonCycleRecords().catch((): LiftRecordResponse[] => {
      loadFailed = true;
      return [];
    }),
    // fallback-covered-by: apps/web/e2e/staging.spec.ts
    fromProgram(fetchTrainingMaxHistory, { entries: [] }).catch(() => {
      loadFailed = true;
      return { entries: [] as TrainingMaxHistoryEntryResponse[] };
    }),
    // fallback-covered-by: apps/web/app/(authed)/history/page.test.tsx
    fromProgram(fetchMacrocycles, []).catch((): MacrocycleSummaryResponse[] => {
      loadFailed = true;
      return [];
    }),
    // The imports Undo is offered for (#1257). Without them the history is whole but shows no
    // Undo, so the notice says only that.
    // fallback-covered-by: apps/web/app/(authed)/history/page.test.tsx
    fromProgram(fetchImportBatches, []).catch((): ImportBatchSummary[] => {
      importsFailed = true;
      return [];
    }),
    // Import stores a custom lift's sets under its id (#1290), so without these they show the id (#1503).
    // Deleted ones too: their sets still store their id (#1293).
    // fallback-covered-by: apps/web/app/(authed)/history/page.imported.test.tsx
    fetchCustomLifts({ includeArchived: true }).catch((): CustomLiftResponse[] => {
      loadFailed = true;
      return [];
    }),
    getPreferredUnit(),
    // The lifter's other body measurements (#1866). The API leaves out the weigh-ins (#1928), which
    // the Measurements tab reads when it first opens (#1681). Only that tab says when these couldn't
    // be read.
    // fallback-covered-by: apps/web/app/(authed)/history/page.test.tsx
    fetchMeasurements({ excludeKind: 'weight' })
      .catch((): BodyMeasurementResponse[] => {
        measurementsFailed = true;
        return [];
      }),
    getPreferredLengthUnit(),
    getMidThighDistanceCm(),
    // The diet and training phases each Lift History row is tagged with (#1564). Without them the
    // rows show no tag, and nothing else changes.
    // fallback-covered-by: apps/web/app/(authed)/history/page.test.tsx
    fetchPhaseStretches().catch((err: unknown): PhaseStretchResponse[] => {
      console.error('[HistoryPage] phase stretches fetch failed, showing no phase tags', err);
      return [];
    }),
  ]);

  // A record stored by catalog id shares its lift's PR with a record under the lift's name (#1135),
  // and one stored by custom lift id with a record under the custom lift's name (#1503).
  const liftNames = customLifts.map(({ id, name }) => ({ id, name }));
  const enriched = enrichLiftRecords([...programRecords, ...nonCycleRecords], tmEntries, liftNames);
  // History's program list names the missed workouts' programs (#3492).
  const complianceData = await complianceRead;
  const compliance = complianceData && complianceDetail(complianceData, programs);

  return (
    <main className={styles.pageContainer}>
      <h1 className={styles.pageHeading}>Lift History</h1>
      {/* Set by a non-cycle workout's Finish workout (#2198). */}
      <FinishedNotice message={finished === null ? null : `Non-cycle workout ${finished} finished.`} />
      <p className={styles.pageIntro}>
        Your logged lifts and Training Max (TM) progression over time.{' '}
        <Link href="/non-cycle/new">Record a non-cycle workout</Link>
      </p>
      {/* Across every program, so above the program picker (#3339). */}
      <ComplianceSection detail={compliance} />
      {programs.length > 1 && programs.some((p) => p.id === program) && (
        // A plain GET form, so it works before the page hydrates. Only when the program shown is
        // one of its options, or the select would show another as chosen.
        <form method="get" action="/history" className={styles.programPicker}>
          <label htmlFor="history-program">Program</label>
          <select id="history-program" name="program" defaultValue={program}>
            {programs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id === activeProgram ? activeProgramLabel(p.name) : p.name}
              </option>
            ))}
          </select>
          <button type="submit">Show</button>
        </form>
      )}
      {loadFailed && (
        <p role="status" className={styles.loadError}>
          We couldn’t load your latest history just now. This is usually
          temporary — refresh the page in a moment to try again.
        </p>
      )}
      {importsFailed && (
        <p role="status" className={styles.loadError}>
          Undoing an import isn’t available right now. Refresh the page in a moment to try again.
        </p>
      )}
      <HistoryTabs
        records={enriched}
        tmEntries={tmEntries}
        macrocycles={macrocycles}
        imports={imports}
        customLifts={liftNames}
        measurements={measurements}
        measurementsFailed={measurementsFailed}
        lengthUnit={lengthUnit}
        midThighDistanceCm={midThighDistanceCm}
        phaseStretches={phaseStretches}
        unit={unit}
        initialTab={historyTab(tab)}
      />
    </main>
  );
}
