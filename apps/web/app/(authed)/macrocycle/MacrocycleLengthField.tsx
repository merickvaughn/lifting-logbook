import { lengthFieldLabel, parseLength } from '@lifting-logbook/view-models';
import styles from './NextMacrocycleForm.module.css';

/**
 * The Length step's field (#2675), shared by the next-macrocycle wizard and the dashboard's Change
 * length (#2726): the length in the program's units, with a live hint that turns to the refusal
 * when the length can't be run.
 */
export default function MacrocycleLengthField({
  id,
  stepWeeks,
  value,
  onChange,
  hint,
}: {
  id: string;
  stepWeeks: number;
  value: string;
  onChange: (value: string) => void;
  /** What the hint says for a valid length, such as the weeks and the last workout day. */
  hint: string | null;
}) {
  const hintId = `${id}-hint`;
  const { invalid, maxUnits, refusal } = parseLength(value, stepWeeks);
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {lengthFieldLabel(stepWeeks)}
      </label>
      <input
        id={id}
        type="number"
        className={styles.input}
        min={1}
        max={maxUnits}
        step={1}
        inputMode="numeric"
        value={value}
        aria-describedby={hintId}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      <span id={hintId} className={invalid ? `${styles.hint} ${styles.hintError}` : styles.hint} aria-live="polite">
        {invalid ? refusal : hint}
      </span>
    </div>
  );
}
