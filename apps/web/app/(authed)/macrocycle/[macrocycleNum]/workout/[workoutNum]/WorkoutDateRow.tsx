'use client';

import { useEffect, useRef, useState } from 'react';
import { localToday } from '@/lib/calendarDay';
import { ISO_DATE } from './useWorkoutDate';
import rowStyles from './SetRows.module.css';
import styles from './WorkoutLogger.module.css';

/** A YYYY-MM-DD day as "Mon, Jan 6, 2025", read in UTC: with the year, as a past workout may be in another. */
export function dayWithYear(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** The earliest calendar day it is anywhere now, at UTC−12: a date before it is before every lifter's today. */
export function earliestTodayAnywhere(now: number = Date.now()): string {
  return new Date(now - 12 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * The workout's date input (`useWorkoutDate`), with why the last change failed, if it did. With
 * `offerToday`, a date before today is named, with today one action away (#2940): a lifter doing a
 * missed workout today would otherwise log it under its planned day without noticing, and one
 * catching up on a past session keeps that day by doing nothing.
 */
export default function WorkoutDateRow({
  date,
  error,
  onChange,
  offerToday = false,
}: {
  date: string;
  error: string | null;
  onChange: (date: string) => void;
  /** Whether a change still moves the whole workout: nothing is logged yet. */
  offerToday?: boolean;
}) {
  // The lifter's today is read only once mounted, as the server's day isn't the lifter's
  // (`localToday`), and read again at each render and click, so a page left open past midnight
  // offers the new day. Before that, a date already past in every time zone shows the prompt in
  // the server's HTML, so the sets below don't move down when it appears (#2484, #3039).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const input = useRef<HTMLInputElement>(null);
  const before =
    offerToday && ISO_DATE.test(date) && date < (mounted ? localToday() : earliestTodayAnywhere());

  return (
    <>
      <div className={styles.dateRow}>
        <label className={styles.dateLabel} htmlFor="workout-date">
          Date
        </label>
        <input
          ref={input}
          id="workout-date"
          className={styles.dateInput}
          type="date"
          value={date}
          onChange={(e) => onChange(e.target.value)}
        />
        {error && <p role="alert" className={rowStyles.setError}>{error}</p>}
      </div>
      {before && (
        <div className={styles.weighInMove}>
          {/* "Dated", not "planned": a date the lifter typed is named too, until the workout moves to it. */}
          <p className={styles.weighInMoveText}>This workout is dated {dayWithYear(date)}. Training today?</p>
          <button
            type="button"
            className={`${styles.bodyWeightSave} focus-ring`}
            onClick={() => {
              onChange(localToday());
              // The button goes with the old date, so focus stays on the date it set.
              input.current?.focus();
            }}
          >
            Move workout to today
          </button>
        </div>
      )}
    </>
  );
}
