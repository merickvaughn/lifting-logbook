'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { upsertLiftOverride } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import styles from './detail.module.css';

interface Props {
  program: string;
  macrocycleNum: number;
  /** The macrocycle's stable id, sent with the write (#1198). */
  macrocycleId?: string | undefined;
  workoutNum: number;
  /**
   * The lifts the workout lists twice without the program planning them so (#1109): the stored
   * `lift`, which the answer is saved under, and the `name` to show (a complex's, for `complex:<id>`).
   */
  lifts: readonly { lift: string; name: string }[];
}

/**
 * Asks whether to Combine a duplicated lift into one occurrence or Leave it as-is. The answer is
 * saved as a lift override, so it sticks for the workout and the API stops listing the lift as
 * a duplicate (#1109).
 */
export default function DuplicateLiftAdvisory({ program, macrocycleNum, macrocycleId, workoutNum, lifts }: Props) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function answer(lift: string, name: string, action: 'combine' | 'keep') {
    setPending(lift);
    setError(null);
    try {
      await upsertLiftOverride(program, macrocycleNum, workoutNum, { action, lift }, macrocycleId);
      router.refresh();
    } catch (err) {
      logClientError('upsertLiftOverride', err, { action, program, macrocycleNum, workoutNum, lift });
      if (followMovedMacrocycle(err)) return;
      setError(writeFailureMessage(err, `Failed to save your answer for ${name}. Please try again.`));
    } finally {
      setPending(null);
    }
  }

  if (lifts.length === 0) return null;
  return (
    <section className={styles.duplicateAdvisory} aria-label="Duplicate lifts">
      {lifts.map(({ lift, name }) => (
        <div key={lift} role="status">
          <p>
            {name} is listed more than once, and the program doesn’t plan it that way. Combine them into one, or
            leave them as they are?
          </p>
          <button type="button" disabled={pending !== null} onClick={() => void answer(lift, name, 'combine')}>
            Combine {name}
          </button>{' '}
          <button type="button" disabled={pending !== null} onClick={() => void answer(lift, name, 'keep')}>
            Leave {name} as-is
          </button>
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
