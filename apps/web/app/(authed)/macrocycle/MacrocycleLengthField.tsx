import { MACROCYCLE_LENGTH_MAX_WEEKS } from '@lifting-logbook/core';
import styles from './NextMacrocycleForm.module.css';

/** A length in the program's units: "12 weeks" for a repeating program, "4 mesocycles (12 weeks)" otherwise. */
export function lengthText(weeks: number, stepWeeks: number): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  // A length that isn't whole mesocycles (a custom program's own) is given in weeks alone.
  return stepWeeks > 1 && weeks % stepWeeks === 0
    ? `${plural(weeks / stepWeeks, 'mesocycle')} (${plural(weeks, 'week')})`
    : plural(weeks, 'week');
}

/**
 * What a typed length means (#2675, #2726): `weeks` is the typed length in weeks, or null when the
 * field is empty or `invalid`. A program built from mesocycles is typed in mesocycles, a repeating
 * one in weeks.
 */
export function parseLength(typed: string | null, stepWeeks: number) {
  const maxUnits = stepWeeks > 0 ? Math.floor(MACROCYCLE_LENGTH_MAX_WEEKS / stepWeeks) : 0;
  const units = typed === null || typed.trim() === '' ? null : Number(typed);
  const invalid = units !== null && (!Number.isInteger(units) || units < 1 || units > maxUnits);
  const unit = stepWeeks > 1 ? 'mesocycles' : 'weeks';
  return {
    weeks: units !== null && !invalid ? units * stepWeeks : null,
    invalid,
    maxUnits,
    unit,
    // Says why the bound is what it is, not just the bound.
    refusal: `Enter a whole number of ${unit} from 1 to ${maxUnits}: a macrocycle runs at most ${MACROCYCLE_LENGTH_MAX_WEEKS} weeks.`,
  };
}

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
        {/* A mesocycle's weeks in the label, so a lifter thinking in weeks isn't misled (#2726's usability test). */}
        {stepWeeks > 1 ? `Mesocycles (${stepWeeks} weeks each)` : 'Weeks'}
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
