import { notFound } from 'next/navigation';
import Link from 'next/link';
import {
  builtInLiftFor,
  currentMaxLookup,
  formatWeight,
  isSameLift,
  lookupLift,
} from '@lifting-logbook/core';
import { fetchCustomLifts, fetchTrainingMaxes, fetchTrainingMaxHistory, fetchLiftRecords } from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import HowToLink from '@/components/HowToLink';
import { lifterDemoUrlFor } from '@/lib/lifterDemoUrl';
import { liftListing } from '@/lib/liftNames';
import { loadLifterDemoLinks } from '@/lib/loadLifterDemoLinks';
import { getPreferredUnit } from '@/lib/preferences';
import { groupPartners } from '@/lib/setStructureTags';
import LiftHistoryFilters from './LiftHistoryFilters';
import styles from './lift.module.css';
import type { Metadata } from 'next';
import { pageTitle, titleNumber } from '@/lib/page-title';
import { liftTitleName } from '@/lib/loadWorkoutPlan';

export async function generateMetadata({ params }: { params: Promise<{ macrocycleNum: string; workoutNum: string; lift: string }> }): Promise<Metadata> {
  const { workoutNum, lift } = await params;
  const workout = `Workout ${titleNumber(workoutNum)}`;
  return { title: pageTitle(await liftTitleName(decodeURIComponent(lift)), workout) };
}

export default async function LiftDetailPage({
  params,
}: {
  params: Promise<{ macrocycleNum: string; workoutNum: string; lift: string }>;
}) {
  const { macrocycleNum: macrocycleNumParam, workoutNum: workoutNumParam, lift: liftParam } = await params;
  const macrocycleNum = Number(macrocycleNumParam);
  const workoutNum = Number(workoutNumParam);
  const lift = decodeURIComponent(liftParam);

  if (!Number.isInteger(macrocycleNum) || !Number.isInteger(workoutNum) || workoutNum < 1) {
    notFound();
  }

  const program = await getActiveProgram();

  // The lifter's custom lifts name a lift stored under a custom lift's id (#1807) and tell a
  // custom lift with nothing logged from an unknown one (#1060). A catalog lift's page reads them
  // too, alongside the others: a grouped set names its partners, which may be custom lifts, and
  // waiting for the set history to know whether any are grouped would add a request's wait
  // (#1896). The read is unbounded like its siblings, since it can decide the page is not found;
  // a failed read shows the lift as stored.
  // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/detail/[lift]/page.test.tsx
  const [maxes, history, allRecords, unit, customLifts, demoLinks] = await Promise.all([
    fetchTrainingMaxes(program),
    fetchTrainingMaxHistory(program),
    fetchLiftRecords(program),
    getPreferredUnit(),
    // Deleted ones too, so a deleted lift's sets keep its name (#1293).
    fetchCustomLifts({ includeArchived: true }).catch((err: unknown): Awaited<ReturnType<typeof fetchCustomLifts>> => {
      console.error('[LiftDetailPage] custom lifts fetch failed, showing the lift as stored', err);
      return [];
    }),
    loadLifterDemoLinks('LiftDetailPage'),
  ]);

  const currentMax = currentMaxLookup(maxes)(lift);
  const tmHistory = history.entries.filter((e) => isSameLift(e.lift, lift));
  const setHistory = allRecords
    .filter((r) => isSameLift(r.lift, lift))
    .sort((a, b) => b.date.localeCompare(a.date));

  // Unknown lift: no TM, no history, no sets — the URL is invalid or stale. A catalog or
  // custom lift is known even before its first set: a focus lift links here too (#1060).
  // If the custom-lift read failed, such a custom lift 404s as before. A deleted one with no
  // history 404s too, as it did before deleting kept the lift (#1293).
  if (
    !currentMax &&
    tmHistory.length === 0 &&
    setHistory.length === 0 &&
    !builtInLiftFor(lift) &&
    lookupLift(lift, customLifts.filter((l) => !l.archivedAt)).custom === undefined
  ) {
    notFound();
  }
  const liftName = liftListing([lift], customLifts)(lift);
  const partners = groupPartners(allRecords, liftListing(allRecords.map((r) => r.lift), customLifts));

  return (
    <div className={styles.container}>
      <Link
        href={`/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail`}
        className={styles.backLink}
      >
        ← Back to Workout
      </Link>

      <h1 className={styles.heading}>{liftName}</h1>
      <HowToLink
        liftName={liftName}
        lifterUrl={lifterDemoUrlFor(demoLinks, customLifts)(lift)}
        className={styles.howTo}
      />

      <section className={styles.section}>
        <h2 className={styles.sectionHeading}>Current Training Max</h2>
        {currentMax ? (
          <p className={styles.currentMax}>
            {formatWeight(currentMax.weight, currentMax.unit, unit)}
          </p>
        ) : (
          <p className={styles.empty}>No training max set.</p>
        )}
      </section>

      {tmHistory.length > 0 && (
        <section className={styles.section}>
          <h2 className={styles.sectionHeading}>Training Max History</h2>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Date</th>
                <th>Weight</th>
                <th><span className={styles.srOnly}>Record</span></th>
              </tr>
            </thead>
            <tbody>
              {tmHistory
                .slice()
                .sort((a, b) => b.date.localeCompare(a.date))
                .map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.date}</td>
                    <td>
                      {formatWeight(entry.weight, entry.unit, unit)}
                    </td>
                    <td>{entry.isPR && <span className={styles.prBadge}>PR</span>}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </section>
      )}

      <section className={styles.section}>
        <h2 className={styles.sectionHeading}>Set History</h2>
        {setHistory.length === 0 ? (
          <p className={styles.empty}>No sets logged yet.</p>
        ) : (
          <LiftHistoryFilters records={setHistory} unit={unit} partners={partners} />
        )}
      </section>
    </div>
  );
}
