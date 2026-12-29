'use client';

import { useState } from 'react';
import { formatWeight } from '@lifting-logbook/core';
import type { CustomLiftName } from '@/lib/liftNames';
import type {
  TrainingMaxResponse,
  WeightUnit,
} from '@lifting-logbook/types';
import {
  DEFAULT_WEIGHT_INCREMENT,
} from '@lifting-logbook/types/values';
import {
  applySavedMaxes,
  checkMaxRows,
  initialMaxRows,
  maxesToSave,
  maxRowNames,
  type MaxRow,
} from '@lifting-logbook/view-models/trainingMaxes';
import GlossaryLink from '@/components/GlossaryLink';
import { saveTrainingMaxes } from './actions';
import styles from './TrainingMaxesForm.module.css';

export default function TrainingMaxesForm({
  program,
  lifts,
  maxes,
  customLifts = [],
  increments,
  unit = 'lbs',
}: {
  program: string;
  lifts: string[];
  maxes: TrainingMaxResponse[];
  /** Names a row whose stored `lift` is a custom lift's id (#1291), a deleted one's too (#2568). */
  customLifts?: CustomLiftName[];
  /** Per-lift spinner `step`, keyed by lift name (see resolveStepIncrements). */
  increments: Record<string, number>;
  /**
   * Display-only preference, used for a read-only conversion hint next to the
   * input. The input itself and everything submitted on Save always stay in
   * the record's native unit — training maxes are directly-known values (see
   * docs/standards/training-max-precision.md), and this API has no real
   * per-record unit storage today, so converting the editable value itself
   * would risk silently corrupting a saved max.
   */
  unit?: WeightUnit;
}) {
  const [rows, setRows] = useState<Record<string, MaxRow>>(() =>
    initialMaxRows(lifts, maxes),
  );
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // A max set up in "Lifts without a training max" (#1246) adds its lift on the next refresh.
  // Give it a row, and keep any unsaved edits in the others.
  const newLifts = lifts.filter((lift) => !Object.hasOwn(rows, lift));
  if (newLifts.length > 0) {
    setRows((prev) => ({ ...initialMaxRows(newLifts, maxes), ...prev }));
    return null;
  }

  // The row shows a stored lift id's name and saves under the id (#1291); two spellings of one
  // lift add their stored value (#1135).
  const names = maxRowNames(lifts, customLifts);

  function handleChange(lift: string, value: string) {
    setRows((prev) => ({
      ...prev,
      [lift]: { ...prev[lift], value, error: null },
    }));
  }

  async function handleSave() {
    const checked = checkMaxRows(lifts, rows);
    if (!checked.valid) {
      setRows(checked.rows);
      return;
    }
    setSaveError(null);
    setSaving(true);

    const changed = maxesToSave(lifts, rows);

    if (changed.length === 0) {
      setSaving(false);
      return;
    }

    try {
      const updated = await saveTrainingMaxes(program, { maxes: changed });
      setRows((prev) => applySavedMaxes(lifts, prev, updated));
    } catch {
      setSaveError('Save failed. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={styles.container}>
      <div className={styles.headingRow}>
        <h2 className={styles.heading}>Training Maxes</h2>
        <GlossaryLink id="training-max" />
      </div>
      <div className={styles.tableWrapper}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Lift</th>
              <th>Weight</th>
              <th>Unit</th>
              <th>Last Updated</th>
            </tr>
          </thead>
          <tbody>
            {lifts.map((lift) => {
              const row = rows[lift];
              const name = names[lift];
              return (
                <tr key={lift} className={row.error ? styles.rowError : undefined}>
                  <td className={styles.liftName} data-label="Lift">{name}</td>
                  <td className={styles.weightCell} data-label="Weight">
                    <input
                      type="number"
                      step={increments[lift] ?? DEFAULT_WEIGHT_INCREMENT}
                      value={row.value}
                      placeholder="—"
                      aria-label={`${name} training max`}
                      autoComplete="off"
                      className={styles.weightInput}
                      onChange={(e) => handleChange(lift, e.target.value)}
                      suppressHydrationWarning
                    />
                    {row.error && (
                      <span role="alert" className={styles.errorText}>{row.error}</span>
                    )}
                    {unit !== row.unit && row.value !== '' && !isNaN(Number(row.value)) && (
                      <span className={styles.conversionHint}>
                        ≈ {formatWeight(Number(row.value), row.unit, unit)}
                      </span>
                    )}
                  </td>
                  <td className={styles.unit} data-label="Unit">{row.unit}</td>
                  <td className={styles.date} data-label="Last Updated">
                    {row.dateUpdated ?? <span className={styles.placeholder}>—</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {saveError && <p role="alert" className={styles.saveError}>{saveError}</p>}
      <button
        className={styles.saveButton}
        onClick={handleSave}
        disabled={saving}
      >
        {saving ? 'Saving…' : 'Save'}
      </button>
    </section>
  );
}
