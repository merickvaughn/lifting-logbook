import Link from 'next/link';
import { LEGITIMATE_REASONS_NOTE, type ComplianceDetail } from '@lifting-logbook/view-models';
import styles from './ComplianceSection.module.css';

/**
 * Program compliance on History (#3339): the quarter's figure against the goal, the misses and how
 * many were legitimate (requirement-323), each missed workout, linked when its workout page can show
 * it (requirement-353), then each skip reason's count over all programs, with a
 * note on a legitimate reason that recurs (requirement-324). `null` when it couldn't be read.
 */
export default function ComplianceSection({ detail }: { detail: ComplianceDetail | null }) {
  return (
    <section id="compliance" aria-labelledby="compliance-heading" className={styles.section}>
      <h2 id="compliance-heading">Program compliance</h2>
      {detail === null ? (
        <p role="status" className={styles.loadError}>
          We couldn’t load your compliance just now. Refresh the page in a moment to try again.
        </p>
      ) : (
        <>
          {detail.summary && (
            <p className={styles.figure}>
              {detail.summary.text}
              <span className={detail.summary.meetsGoal ? styles.met : styles.below}>{detail.summary.verdict}</span>
            </p>
          )}
          <p>{detail.counts}</p>
          {detail.missed.length > 0 && (
            <>
              <h3>Missed workouts</h3>
              <ul className={styles.missed}>
                {detail.missed.map((m) => (
                  <li key={m.key}>
                    <span className={styles.missedDate}>{m.date}</span>
                    {m.opens ? (
                      <Link href={`/macrocycle/${m.opens.macrocycleNum}/workout/${m.opens.workoutNum}`}>{m.workout}</Link>
                    ) : (
                      <span>{m.workout}</span>
                    )}
                    <span className={styles.missedStatus}>{m.status}</span>
                  </li>
                ))}
              </ul>
              {detail.missedNote && <p className={styles.missedStatus}>{detail.missedNote}</p>}
            </>
          )}
          <p className={styles.goalLink}>
            <Link href="/settings/schedule#goal">Change your goal</Link>
          </p>
          {detail.reasons.length > 0 && (
            <>
              <h3>Why workouts were skipped, in all your programs since you started</h3>
              <p>{LEGITIMATE_REASONS_NOTE}</p>
              <ul className={styles.reasons}>
                {detail.reasons.map((r) => (
                  <li key={r.reason ?? 'none'}>
                    <span className={styles.reason}>
                      {r.label}
                      {r.legitimate && <span className={styles.legitimate}> (legitimate)</span>}
                    </span>
                    <span>{r.count === 1 ? '1 workout' : `${r.count} workouts`}</span>
                    {r.note && <p className={styles.note}>{r.note}</p>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
