'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { convertWeight, formatWeight, roundToDisplay } from '@lifting-logbook/core';
import type { BodyWeightResponse, WeightUnit } from '@lifting-logbook/types';
import { deleteBodyWeight, recordBodyWeight } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import styles from './history.module.css';

/**
 * The lifter's weigh-ins (#1629): weight over time as a line, and a list, newest first, to add,
 * correct or delete one. Weights show in the preferred unit, and a weigh-in saved here is stored in
 * it. A lifter has one weigh-in per date, so saving a date that has one replaces it (#1627).
 */
export default function BodyWeightTab({ entries: initial, unit }: { entries: BodyWeightResponse[]; unit: WeightUnit }) {
  // Held here so a change shows at once; the page's copy is read again on the next visit.
  const [entries, setEntries] = useState(initial);
  const [date, setDate] = useState(localToday);
  const [weight, setWeight] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [editWeight, setEditWeight] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const oldestFirst = useMemo(() => entries.slice().sort((a, b) => a.date.localeCompare(b.date)), [entries]);
  const newestFirst = useMemo(() => oldestFirst.slice().reverse(), [oldestFirst]);

  /** Records `raw` for `day` in the preferred unit; false when it wasn't saved. */
  async function save(day: string, raw: string): Promise<boolean> {
    const value = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(value) || value <= 0) {
      setError('Enter a weight above 0.');
      return false;
    }
    setBusy(true);
    setError(null);
    try {
      await recordBodyWeight({ date: day, weight: value, unit });
      setEntries((list) => [...list.filter((e) => e.date !== day), { date: day, weight: value, unit }]);
      return true;
    } catch (e) {
      logClientError('recordBodyWeight', e, { date: day });
      setError(e instanceof Error ? e.message : 'Saving the weigh-in failed');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleAdd(event: FormEvent) {
    event.preventDefault();
    if (await save(date, weight)) setWeight('');
  }

  async function handleSaveEdit(day: string) {
    if (await save(day, editWeight)) setEditing(null);
  }

  async function handleDelete(day: string) {
    setBusy(true);
    setError(null);
    try {
      await deleteBodyWeight(day);
      setEntries((list) => list.filter((e) => e.date !== day));
      if (editing === day) setEditing(null);
    } catch (e) {
      logClientError('deleteBodyWeight', e, { date: day });
      setError(e instanceof Error ? e.message : 'Deleting the weigh-in failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <form className={styles.filters} onSubmit={handleAdd} aria-label="Add a weigh-in">
        <label className={styles.bodyWeightField}>
          Date
          <input
            type="date"
            value={date}
            max={localToday()}
            onChange={(e) => setDate(e.target.value)}
            className={styles.searchInput}
            required
          />
        </label>
        <label className={styles.bodyWeightField}>
          Weight ({unit})
          <input
            type="number"
            inputMode="decimal"
            step="0.1"
            min="0"
            value={weight}
            onChange={(e) => setWeight(e.target.value)}
            className={styles.searchInput}
          />
        </label>
        <button type="submit" className={styles.bodyWeightButton} disabled={busy}>
          Add weigh-in
        </button>
      </form>
      <p className={styles.bodyWeightHint}>A date that already has a weigh-in gets the new weight.</p>
      {error && (
        <p role="alert" className={styles.undoError}>
          {error}
        </p>
      )}

      {newestFirst.length === 0 ? (
        <p className={styles.empty}>No weigh-ins yet.</p>
      ) : (
        <>
          <BodyWeightChart entries={oldestFirst} unit={unit} />
          <div className={styles.tableWrapper}>
            <table className={styles.table} aria-label="Weigh-ins, newest first">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Weight</th>
                  <th>
                    <span className={styles.srOnly}>Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {newestFirst.map((e) => (
                  <tr key={e.date}>
                    <td>{e.date}</td>
                    <td>
                      {editing === e.date ? (
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.1"
                          min="0"
                          value={editWeight}
                          onChange={(ev) => setEditWeight(ev.target.value)}
                          aria-label={`Weight on ${e.date} (${unit})`}
                          className={styles.searchInput}
                        />
                      ) : (
                        formatWeight(e.weight, e.unit, unit)
                      )}
                    </td>
                    <td>
                      {editing === e.date ? (
                        <>
                          <button
                            type="button"
                            className={styles.bodyWeightButton}
                            onClick={() => handleSaveEdit(e.date)}
                            disabled={busy}
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            className={styles.bodyWeightButton}
                            onClick={() => setEditing(null)}
                            disabled={busy}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className={styles.bodyWeightButton}
                            aria-label={`Edit weigh-in of ${e.date}`}
                            onClick={() => {
                              setEditing(e.date);
                              setEditWeight(String(inUnit(e, unit)));
                              setError(null);
                            }}
                            disabled={busy}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className={styles.bodyWeightButton}
                            aria-label={`Delete weigh-in of ${e.date}`}
                            onClick={() => handleDelete(e.date)}
                            disabled={busy}
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * A weigh-in in `unit`: as entered when it's already in that unit, else converted and rounded for
 * display (docs/standards/training-max-precision.md), as `formatWeight` does.
 */
function inUnit(e: BodyWeightResponse, unit: WeightUnit): number {
  return e.unit === unit ? e.weight : roundToDisplay(convertWeight(e.weight, e.unit, unit));
}

const CHART = { width: 600, height: 200, padX: 48, padY: 20 };
const DAY_MS = 86_400_000;

/**
 * Weight over time, x by date and y by weight in the preferred unit. Drawn as SVG, as the rest of
 * the app draws its one chart (the timer dial), rather than by adding a charting library.
 */
function BodyWeightChart({ entries, unit }: { entries: BodyWeightResponse[]; unit: WeightUnit }) {
  const points = entries.map((e) => ({
    day: Date.parse(`${e.date}T00:00:00Z`) / DAY_MS,
    weight: inUnit(e, unit),
  }));
  const first = entries[0];
  const last = entries[entries.length - 1];
  if (!first || !last) return null;

  const days = points.map((p) => p.day);
  const weights = points.map((p) => p.weight);
  const [minDay, maxDay] = [Math.min(...days), Math.max(...days)];
  const [minWeight, maxWeight] = [Math.min(...weights), Math.max(...weights)];
  const { width, height, padX, padY } = CHART;
  // One date, or one weight, sits in the middle of its axis.
  const x = (day: number) =>
    maxDay === minDay ? width / 2 : padX + ((day - minDay) / (maxDay - minDay)) * (width - 2 * padX);
  const y = (w: number) =>
    maxWeight === minWeight ? height / 2 : padY + ((maxWeight - w) / (maxWeight - minWeight)) * (height - 2 * padY);
  const line = points.map((p) => `${x(p.day)},${y(p.weight)}`).join(' ');

  const label = `Body weight from ${first.date} to ${last.date}, between ${minWeight} and ${maxWeight} ${unit}`;
  return (
    <svg className={styles.bodyWeightChart} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <text x={4} y={padY} className={styles.chartLabel}>
        {maxWeight}
      </text>
      <text x={4} y={height - padY} className={styles.chartLabel}>
        {minWeight}
      </text>
      <polyline points={line} className={styles.chartLine} />
      {points.map((p, i) => (
        <circle key={entries[i]?.date} cx={x(p.day)} cy={y(p.weight)} r={3} className={styles.chartPoint} />
      ))}
    </svg>
  );
}
