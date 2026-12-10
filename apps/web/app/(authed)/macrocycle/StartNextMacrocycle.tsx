'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { initializeMacrocycle } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import { writeFailureMessage } from '@/lib/macrocycleUrl';
import styles from './StartNextMacrocycle.module.css';

interface Props {
  program: string;
  programName: string;
  maxCount: number;
}

/**
 * Shown by /macrocycle when the active program has training maxes but no current macrocycle,
 * for instance after an import's Replace removed it (#1550). Starting here only creates the
 * macrocycle: the stored training maxes and their history stay as they are, which onboarding,
 * where the lifter used to land, would overwrite.
 */
export default function StartNextMacrocycle({ program, programName, maxCount }: Props) {
  const router = useRouter();
  // The lifter's calendar day comes from the browser's clock, which the server can't see.
  const [startDate, setStartDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setStartDate((current) => current || localToday());
  }, []);

  async function handleStart() {
    if (!startDate) return;
    setLoading(true);
    setError(null);
    try {
      const dashboard = await initializeMacrocycle(program, { macrocycleDate: startDate });
      // null is a 409: a macrocycle already exists (another tab started one), so /macrocycle
      // forwards to it.
      router.push(dashboard ? `/macrocycle/${dashboard.macrocycleNum}` : '/macrocycle');
      router.refresh();
    } catch (err) {
      logClientError('initializeMacrocycle', err, { program });
      setError(writeFailureMessage(err, 'Failed to start the macrocycle. Please try again.'));
      setLoading(false);
    }
  }

  const maxesLabel = maxCount === 1 ? '1 training max' : `${maxCount} training maxes`;

  return (
    <section className={styles.card} aria-labelledby="start-next-heading">
      <h1 id="start-next-heading" className={styles.heading}>
        Start your next macrocycle
      </h1>
      <p className={styles.text}>
        {/* "active", as History labels it, so no current macrocycle doesn't read as no program (#2002). */}
        {programName} is your active program, and it has no macrocycle in progress. You have{' '}
        {maxesLabel} for it, and the next
        macrocycle starts from them. Your training maxes, their history and your logged sets stay
        as they are.
      </p>
      <p className={styles.text}>
        <Link href="/settings/training-maxes">Review your training maxes</Link>
      </p>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="start-next-date">
          Start date
        </label>
        <input
          id="start-next-date"
          type="date"
          className={styles.input}
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
        />
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        className={styles.primary}
        onClick={handleStart}
        disabled={loading || !startDate}
      >
        {loading ? 'Starting…' : 'Start macrocycle'}
      </button>
      {/* Training between macrocycles is common, and it needs no macrocycle (#1577). */}
      <p className={styles.text}>
        Training before you start? <Link href="/non-cycle/new">Record a non-cycle workout</Link>
      </p>
    </section>
  );
}
