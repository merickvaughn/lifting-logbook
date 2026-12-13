'use client';

import rowStyles from './SetRows.module.css';
import styles from './WorkoutLogger.module.css';

/** The workout's date input (`useWorkoutDate`), with why the last change failed, if it did. */
export default function WorkoutDateRow({
  date,
  error,
  onChange,
}: {
  date: string;
  error: string | null;
  onChange: (date: string) => void;
}) {
  return (
    <div className={styles.dateRow}>
      <label className={styles.dateLabel} htmlFor="workout-date">
        Date
      </label>
      <input
        id="workout-date"
        className={styles.dateInput}
        type="date"
        value={date}
        onChange={(e) => onChange(e.target.value)}
      />
      {error && <p role="alert" className={rowStyles.setError}>{error}</p>}
    </div>
  );
}
