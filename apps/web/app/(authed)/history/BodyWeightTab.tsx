'use client';

import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { ApiClientError } from '@lifting-logbook/api-client';
import { displayWeight, formatWeight } from '@lifting-logbook/core';
import type { BodyWeightResponse, WeightUnit } from '@lifting-logbook/types';
import { deleteBodyWeight, recordBodyWeight } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import styles from './history.module.css';

/** Where focus goes after an action removes the button that had it. */
type FocusTarget = { kind: 'edit' | 'delete' | 'confirm' | 'weight'; date: string } | 'add';

/**
 * A rejected request (400 or 422) whose body gives the API's own reason, such as a weight out of
 * range or a bad date, shows that reason; anything else, including an expired session or a rate
 * limit, gets `fallback`.
 */
function errorMessage(e: unknown, fallback: string): string {
  const rejected = e instanceof ApiClientError && (e.status === 400 || e.status === 422);
  return rejected && e.body?.message !== undefined ? e.message : fallback;
}

/**
 * The lifter's weigh-ins (#1629): weight over time as a line, and a list, newest first, to add,
 * correct or delete one. Weights show in the preferred unit, and a weigh-in saved here is stored in
 * it. A lifter has one weigh-in per date, so saving a date that has one replaces it (#1627).
 *
 * `HistoryTabs` holds the list, so a change survives switching to another tab and back.
 */
export default function BodyWeightTab({
  entries,
  setEntries,
  unit,
  loadFailed = false,
}: {
  entries: BodyWeightResponse[];
  setEntries: (update: (list: BodyWeightResponse[]) => BodyWeightResponse[]) => void;
  unit: WeightUnit;
  /** The page couldn't read the weigh-ins, so an empty list doesn't mean there are none. */
  loadFailed?: boolean;
}) {
  // The weigh-in being edited, and the value its field was filled with.
  const [editing, setEditing] = useState<{ date: string; filled: string } | null>(null);
  const [editWeight, setEditWeight] = useState('');
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const focusable = useRef(new Map<string, HTMLElement>());
  const addWeightInput = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const errorId = useId();

  const oldestFirst = useMemo(() => entries.slice().sort((a, b) => a.date.localeCompare(b.date)), [entries]);
  const newestFirst = useMemo(() => oldestFirst.slice().reverse(), [oldestFirst]);

  useEffect(() => {
    if (focusTarget === null) return;
    if (focusTarget === 'add') addWeightInput.current?.focus();
    else focusable.current.get(`${focusTarget.kind}:${focusTarget.date}`)?.focus();
    setFocusTarget(null);
  }, [focusTarget]);

  const keep = (kind: Exclude<FocusTarget, 'add'>['kind'], day: string) => (el: HTMLElement | null) => {
    if (el) focusable.current.set(`${kind}:${day}`, el);
    else focusable.current.delete(`${kind}:${day}`);
  };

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
      setError(errorMessage(e, 'Saving the weigh-in failed. Try again in a moment.'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleAdd(day: string, raw: string): Promise<boolean> {
    const saved = await save(day, raw);
    // The Add button was disabled while it saved, which drops its focus.
    setFocusTarget('add');
    return saved;
  }

  function startEdit(e: BodyWeightResponse) {
    const filled = String(displayWeight(e.weight, e.unit, unit));
    setEditing({ date: e.date, filled });
    setEditWeight(filled);
    setConfirmingDelete(null);
    setError(null);
    setFocusTarget({ kind: 'weight', date: e.date });
  }

  function closeEdit(day: string) {
    setEditing(null);
    setFocusTarget({ kind: 'edit', date: day });
  }

  async function handleSaveEdit(day: string) {
    if (busy) return;
    // Unchanged: saving the rounded value it was filled with would replace a weigh-in stored in the
    // other unit with a rounded one.
    if (editing && editWeight.trim() !== '' && Number(editWeight) === Number(editing.filled)) {
      closeEdit(day);
      return;
    }
    if (await save(day, editWeight)) closeEdit(day);
    else setFocusTarget({ kind: 'weight', date: day });
  }

  function handleEditKey(event: KeyboardEvent<HTMLInputElement>, day: string) {
    // The Save and Cancel buttons are disabled while a save runs; so are their keys.
    if (busy) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      void handleSaveEdit(day);
    } else if (event.key === 'Escape') {
      closeEdit(day);
    }
  }

  async function handleDelete(day: string) {
    setBusy(true);
    setError(null);
    // The row after it in the list, else the one before, takes focus; with none left, the add form.
    const at = newestFirst.findIndex((e) => e.date === day);
    const next = newestFirst[at + 1] ?? newestFirst[at - 1];
    try {
      await deleteBodyWeight(day);
      setEntries((list) => list.filter((e) => e.date !== day));
      setConfirmingDelete(null);
      if (editing?.date === day) setEditing(null);
      setFocusTarget(next ? { kind: 'edit', date: next.date } : 'add');
    } catch (e) {
      logClientError('deleteBodyWeight', e, { date: day });
      setError(errorMessage(e, 'Deleting the weigh-in failed. Try again in a moment.'));
      setFocusTarget({ kind: 'confirm', date: day });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <AddWeighIn
        unit={unit}
        busy={busy}
        onAdd={handleAdd}
        weightInput={addWeightInput}
        hintId={hintId}
        errorId={error ? errorId : undefined}
      />
      <p id={hintId} className={styles.bodyWeightHint}>
        A date that already has a weigh-in gets the new weight.
      </p>
      {error && (
        <p id={errorId} role="alert" className={styles.bodyWeightError}>
          {error}
        </p>
      )}
      {loadFailed && (
        <p role="status" className={styles.loadError}>
          We couldn’t load your weigh-ins just now. Refresh the page in a moment to try again.
        </p>
      )}

      {newestFirst.length === 0 ? (
        !loadFailed && <p className={styles.empty}>No weigh-ins yet.</p>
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
                      {editing?.date === e.date ? (
                        <input
                          ref={keep('weight', e.date)}
                          type="number"
                          inputMode="decimal"
                          step="any"
                          min="0"
                          value={editWeight}
                          onChange={(ev) => setEditWeight(ev.target.value)}
                          onKeyDown={(ev) => handleEditKey(ev, e.date)}
                          aria-label={`Weight on ${e.date} (${unit})`}
                          aria-describedby={error ? errorId : undefined}
                          className={styles.bodyWeightInput}
                        />
                      ) : (
                        formatWeight(e.weight, e.unit, unit)
                      )}
                    </td>
                    <td>
                      {editing?.date === e.date ? (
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
                            onClick={() => closeEdit(e.date)}
                            disabled={busy}
                          >
                            Cancel
                          </button>
                        </>
                      ) : confirmingDelete === e.date ? (
                        <>
                          <button
                            ref={keep('confirm', e.date)}
                            type="button"
                            className={styles.bodyWeightButton}
                            aria-label={`Confirm delete: weigh-in of ${e.date}`}
                            onClick={() => handleDelete(e.date)}
                            disabled={busy}
                          >
                            Confirm delete
                          </button>
                          <button
                            type="button"
                            className={styles.bodyWeightButton}
                            aria-label={`Keep the weigh-in of ${e.date}`}
                            onClick={() => {
                              setConfirmingDelete(null);
                              setFocusTarget({ kind: 'delete', date: e.date });
                            }}
                            disabled={busy}
                          >
                            Keep
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            ref={keep('edit', e.date)}
                            type="button"
                            className={styles.bodyWeightButton}
                            aria-label={`Edit weigh-in of ${e.date}`}
                            onClick={() => startEdit(e)}
                            disabled={busy}
                          >
                            Edit
                          </button>
                          <button
                            ref={keep('delete', e.date)}
                            type="button"
                            className={styles.bodyWeightButton}
                            aria-label={`Delete weigh-in of ${e.date}`}
                            onClick={() => {
                              setConfirmingDelete(e.date);
                              setEditing(null);
                              setError(null);
                              setFocusTarget({ kind: 'confirm', date: e.date });
                            }}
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
 * The add form. It holds what's typed in it, so typing re-renders the form rather than the whole
 * list of weigh-ins.
 */
function AddWeighIn({
  unit,
  busy,
  onAdd,
  weightInput,
  hintId,
  errorId,
}: {
  unit: WeightUnit;
  busy: boolean;
  /** Saves the weigh-in; false when it wasn't saved, which keeps what was typed. */
  onAdd: (date: string, weight: string) => Promise<boolean>;
  weightInput: RefObject<HTMLInputElement | null>;
  hintId: string;
  errorId: string | undefined;
}) {
  const [date, setDate] = useState(localToday);
  const [weight, setWeight] = useState('');

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (await onAdd(date, weight)) setWeight('');
  }

  return (
    <form className={styles.bodyWeightForm} onSubmit={handleSubmit} aria-label="Add a weigh-in">
      <label className={styles.bodyWeightField}>
        Date
        <input
          type="date"
          value={date}
          max={localToday()}
          onChange={(e) => setDate(e.target.value)}
          className={styles.bodyWeightInput}
          aria-describedby={hintId}
          required
        />
      </label>
      <label className={styles.bodyWeightField}>
        Weight ({unit})
        <input
          ref={weightInput}
          type="number"
          inputMode="decimal"
          step="any"
          min="0"
          value={weight}
          onChange={(e) => setWeight(e.target.value)}
          className={styles.bodyWeightInput}
          aria-describedby={errorId}
        />
      </label>
      <button type="submit" className={styles.bodyWeightButton} disabled={busy}>
        Add weigh-in
      </button>
    </form>
  );
}

const CHART = { width: 600, height: 200, padX: 48, padY: 20 };
const DAY_MS = 86_400_000;

/**
 * Weight over time, x by date and y by weight in the preferred unit. Drawn as SVG, as the rest of
 * the app draws its one chart (the timer dial), rather than by adding a charting library. Memoized,
 * since its weigh-ins don't change while the lifter types in a weight field.
 */
const BodyWeightChart = memo(function BodyWeightChart({
  entries,
  unit,
}: {
  /** Oldest first, at least one. */
  entries: BodyWeightResponse[];
  unit: WeightUnit;
}) {
  const points = entries.map((e) => ({
    date: e.date,
    day: Date.parse(`${e.date}T00:00:00Z`) / DAY_MS,
    weight: displayWeight(e.weight, e.unit, unit),
  }));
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

  const first = points[0]?.date;
  const last = points[points.length - 1]?.date;
  const label = `Body weight from ${first} to ${last}, between ${minWeight} and ${maxWeight} ${unit}`;
  return (
    <svg className={styles.bodyWeightChart} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <text x={4} y={padY} className={styles.chartLabel}>
        {maxWeight}
      </text>
      <text x={4} y={height - padY} className={styles.chartLabel}>
        {minWeight}
      </text>
      <polyline points={line} className={styles.chartLine} />
      {points.map((p) => (
        <circle key={p.date} cx={x(p.day)} cy={y(p.weight)} r={3} className={styles.chartPoint} />
      ))}
    </svg>
  );
});
