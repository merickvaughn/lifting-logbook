'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { EquipmentItem } from '@lifting-logbook/types';
import { missingEquipmentText } from '@lifting-logbook/view-models';
import { upsertLiftOverride } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { sendWithIdempotencyKey } from '@/lib/idempotencyKeys';
import { liftMatchesQuery } from '@/lib/liftNames';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import { ADDED_LIFT_PARAM, SWAPPED_LIFT_PARAM, savedLiftHref } from '@/lib/savedLiftFlag';
import styles from './LiftPicker.module.css';

interface PickerProps {
  program: string;
  macrocycleNum: number;
  /** The macrocycle's stable id, sent with the write (#1198). */
  macrocycleId?: string | undefined;
  workoutNum: number;
  action: 'add' | 'replace';
  replacing?: string;
  /** Which occurrence of `replacing` is swapped, where the day lists it twice (#1637). */
  replacingOccurrence?: number | undefined;
  catalog: string[];
  /**
   * The lifter's equipment (#2289): lifts it can do are listed first, and the rest say what they
   * need. Undefined with no saved list, which lists every lift as it comes.
   */
  owned?: readonly EquipmentItem[] | undefined;
}

/**
 * Where a saved pick goes: Manage Lifts goes back to `backHref`, and the logger stays put and
 * refreshes itself in `onSaved` (#1579).
 */
type Props = PickerProps & ({ backHref: string } | { onSaved: () => void });

export default function LiftPicker(props: Props) {
  const { program, macrocycleNum, macrocycleId, workoutNum, action, replacing, replacingOccurrence, catalog, owned } = props;
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Any spelling matches, so an alias finds its lift (#2117).
  const matched = catalog.filter((lift) => liftMatchesQuery(lift, query));
  // What each lift needs that the lifter lacks, '' when they can do it; doable lifts go first.
  const needs = (lift: string) => (owned === undefined ? '' : missingEquipmentText(lift, owned));
  const filtered = [...matched.filter((lift) => needs(lift) === ''), ...matched.filter((lift) => needs(lift) !== '')];

  async function handleSelect(lift: string) {
    setPending(lift);
    setError(null);
    try {
      const body =
        action === 'replace' && replacing
          ? {
              action: 'replace' as const,
              lift: replacing,
              replacedBy: lift,
              ...(replacingOccurrence ? { occurrence: replacingOccurrence } : {}),
            }
          : { action: 'add' as const, lift };
      // Picking the same lift again after a failed save retries that save (#1662). The macrocycle's
      // id stands for it where the page has one, so the retry matches after a renumber.
      await sendWithIdempotencyKey([program, macrocycleId ?? macrocycleNum, workoutNum, body], (key) =>
        upsertLiftOverride(program, macrocycleNum, workoutNum, body, macrocycleId, key),
      );
      if ('backHref' in props) {
        // Manage Lifts then says which lift was added or swapped in (#2555).
        router.push(savedLiftHref(props.backHref, lift, body.action === 'add' ? ADDED_LIFT_PARAM : SWAPPED_LIFT_PARAM));
        router.refresh();
      } else {
        props.onSaved();
      }
    } catch (err) {
      // Log it so a production write failure (CORS, 5xx, auth expiry) is diagnosable rather
      // than a silently swallowed unhandled rejection (#783). The user stays on the picker to
      // retry, and sees why unless the page is reloading at the macrocycle's new number.
      logClientError('upsertLiftOverride', err, {
        action: action === 'replace' && replacing ? 'replace' : 'add',
        program,
        macrocycleNum,
        workoutNum,
        lift,
        ...(action === 'replace' && replacing && { replacing, occurrence: replacingOccurrence }),
      });
      if (!followMovedMacrocycle(err)) setError(writeFailureMessage(err, `Failed to save ${lift}. Please try again.`));
    } finally {
      setPending(null);
    }
  }

  return (
    <div>
      <input
        type="search"
        placeholder="Search lifts…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className={styles.searchInput}
        autoFocus
      />

      {error && <p className={styles.error} role="alert">{error}</p>}

      <ul className={styles.liftList}>
        {filtered.length === 0 && (
          <li className={styles.noResults}>No lifts match "{query}"</li>
        )}
        {filtered.map((lift) => {
          const missing = needs(lift);
          return (
            <li key={lift} className={styles.liftItem}>
              <button
                type="button"
                className={styles.liftButton}
                disabled={pending !== null}
                onClick={() => void handleSelect(lift)}
              >
                {lift}
                {pending === lift && <span className={styles.spinner}> …</span>}
                {missing !== '' && <span className={styles.needs}>Needs {missing}.</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
