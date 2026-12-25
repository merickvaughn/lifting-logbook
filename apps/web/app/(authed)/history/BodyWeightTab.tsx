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
import { displayWeight, formatWeight } from '@lifting-logbook/core';
import type { BodyWeightResponse, WeightUnit } from '@lifting-logbook/types';
import { deleteBodyWeight, recordBodyWeight } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import { bodyWeightError } from './bodyWeightError';
import { changeLine } from './chartChange';
import { ChartGuide, ChartReadout, PickedRing, pickFromClick, pickedIndex, useChartPick } from './ChartPick';
import styles from './history.module.css';
import { useChartWidth } from './useChartWidth';
import WeighInNoteScan from './WeighInNoteScan';

/** Where focus goes after an action removes the button that had it. */
type FocusTarget = { kind: 'edit' | 'delete' | 'confirm' | 'weight'; date: string } | 'add';

/**
 * The lifter's weigh-ins (#1629): weight over time as a line, and a list, newest first, to add,
 * correct or delete one. Weights show in the preferred unit, and a weigh-in saved here is stored in
 * it. A lifter has one weigh-in per date, so saving a date that has one replaces it (#1627).
 *
 * `HistoryTabs` holds the list, so a change survives switching to another tab and back.
 */
export default function BodyWeightTab({
  entries,
  onSaved,
  onDeleted,
  unit,
  loading = false,
  loadFailed = false,
  onlySavedShown = false,
}: {
  entries: BodyWeightResponse[];
  /** Weigh-ins just saved, each replacing any of its date. */
  onSaved: (saved: BodyWeightResponse[]) => void;
  /** The date whose weigh-in was just deleted. */
  onDeleted: (date: string) => void;
  unit: WeightUnit;
  /** The weigh-ins are still being read (#1681), so an empty list doesn't mean there are none. */
  loading?: boolean;
  /** The page couldn't read the weigh-ins, so an empty list doesn't mean there are none. */
  loadFailed?: boolean;
  /** No read has worked, so `entries` holds only the weigh-ins saved since (#2861). */
  onlySavedShown?: boolean;
}) {
  // The weigh-in being edited, and the value its field was filled with.
  const [editing, setEditing] = useState<{ date: string; filled: string } | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What the last save or delete did, for the live region (#1972); empty once another starts. */
  const [done, setDone] = useState('');
  /** The row whose edit was just saved, marked Saved above its buttons (#2953); cleared with `done`. */
  const [savedRow, setSavedRow] = useState<string | null>(null);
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
    else {
      const el = focusable.current.get(`${focusTarget.kind}:${focusTarget.date}`);
      el?.focus();
      // The weight is selected, so typing replaces it rather than adding to it (#2953).
      if (focusTarget.kind === 'weight' && el instanceof HTMLInputElement) el.select();
    }
    setFocusTarget(null);
  }, [focusTarget]);

  const keep = (kind: Exclude<FocusTarget, 'add'>['kind'], day: string) => (el: HTMLElement | null) => {
    if (el) focusable.current.set(`${kind}:${day}`, el);
    else focusable.current.delete(`${kind}:${day}`);
  };

  /** Records `raw` for `day` in the preferred unit; false when it wasn't saved. */
  async function save(day: string, raw: string): Promise<boolean> {
    setDone('');
    setSavedRow(null);
    const value = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(value) || value <= 0) {
      setError('Enter a weight above 0.');
      return false;
    }
    setBusy(true);
    setError(null);
    // Named with the weight, and what it replaced, so saving the same date again says something new (#2872).
    const before = entries.find((e) => e.date === day);
    const replacing = !before
      ? ''
      : displayWeight(before.weight, before.unit, unit) === value
        ? ', the weight it already had'
        : `, replacing ${formatWeight(before.weight, before.unit, unit)}`;
    try {
      await recordBodyWeight({ date: day, weight: value, unit });
      onSaved([{ date: day, weight: value, unit }]);
      setDone(`Saved ${value} ${unit} for ${day}${replacing}.`);
      return true;
    } catch (e) {
      logClientError('recordBodyWeight', e, { date: day });
      setError(bodyWeightError(e, 'Saving the weigh-in failed. Try again in a moment.'));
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
    setConfirmingDelete(null);
    setError(null);
    setFocusTarget({ kind: 'weight', date: e.date });
  }

  function closeEdit(day: string) {
    setEditing(null);
    setFocusTarget({ kind: 'edit', date: day });
  }

  async function handleSaveEdit(day: string, editWeight: string) {
    if (busy) return;
    // Unchanged: saving the rounded value it was filled with would replace a weigh-in stored in the
    // other unit with a rounded one.
    if (editing && editWeight.trim() !== '' && Number(editWeight) === Number(editing.filled)) {
      closeEdit(day);
      return;
    }
    if (await save(day, editWeight)) {
      setSavedRow(day);
      closeEdit(day);
    } else setFocusTarget({ kind: 'weight', date: day });
  }

  async function handleDelete(day: string) {
    setBusy(true);
    setError(null);
    setDone('');
    setSavedRow(null);
    // The row after it in the list, else the one before, takes focus; with none left, the add form.
    const at = newestFirst.findIndex((e) => e.date === day);
    const next = newestFirst[at + 1] ?? newestFirst[at - 1];
    try {
      await deleteBodyWeight(day);
      onDeleted(day);
      setDone(`Deleted the weigh-in of ${day}.`);
      setConfirmingDelete(null);
      if (editing?.date === day) setEditing(null);
      setFocusTarget(next ? { kind: 'edit', date: next.date } : 'add');
    } catch (e) {
      logClientError('deleteBodyWeight', e, { date: day });
      setError(bodyWeightError(e, 'Deleting the weigh-in failed. Try again in a moment.'));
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
      {/* Always there, empty until there is something to say: a region added with its text often isn't spoken. */}
      <p role="status" className={styles.doneLine}>
        {done}
      </p>
      <WeighInNoteScan
        unit={unit}
        onSaved={onSaved}
      />
      {/* Next to the list, so a list of weigh-ins saved since isn't taken for the whole history (#2861). */}
      {loadFailed && (
        <p role="status" className={styles.loadError}>
          {onlySavedShown
            ? 'We couldn’t load your earlier weigh-ins, so this list shows only the ones saved since. Refresh the page in a moment to see them all.'
            : 'We couldn’t load your weigh-ins just now. Refresh the page in a moment to try again.'}
        </p>
      )}

      {loading && newestFirst.length === 0 ? (
        <p role="status" className={styles.empty}>
          Loading your weigh-ins…
        </p>
      ) : newestFirst.length === 0 ? (
        !loadFailed && <p className={styles.empty}>No weigh-ins yet.</p>
      ) : (
        <>
          {/* One weigh-in is one dot in an empty strip, and the list below shows it (#2848). */}
          {oldestFirst.length > 1 ? (
            <BodyWeightChart entries={oldestFirst} unit={unit} />
          ) : (
            <p className={styles.bodyWeightHint}>Your weight chart starts with your second weigh-in.</p>
          )}
          <div className={styles.tableWrapper}>
            <table className={`${styles.table} ${styles.weighInTable}`} aria-label="Weigh-ins, newest first">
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
                    <td className={styles.oneLine}>{e.date}</td>
                    {editing?.date === e.date ? (
                      <EditWeighInCells
                        day={e.date}
                        filled={editing.filled}
                        unit={unit}
                        busy={busy}
                        inputRef={keep('weight', e.date)}
                        errorId={error ? errorId : undefined}
                        onSave={(value) => void handleSaveEdit(e.date, value)}
                        onCancel={() => closeEdit(e.date)}
                      />
                    ) : (
                      <>
                    <td className={styles.oneLine}>{formatWeight(e.weight, e.unit, unit)}</td>
                    <td>
                      {/* Beside the row just edited, which may be far below the status line (#2953). */}
                      {savedRow === e.date && <span className={styles.rowSaved}>Saved</span>}
                      {/* A group with a gap, so the two buttons never touch when they stack on a phone (#2966). */}
                      {confirmingDelete === e.date ? (
                        <span className={styles.rowActions}>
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
                        </span>
                      ) : (
                        <span className={styles.rowActions}>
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
                        </span>
                      )}
                    </td>
                      </>
                    )}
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
/**
 * A weigh-in's weight and actions while it is edited. The field's text is held here, as
 * `AddWeighIn` holds its form's, so a keystroke re-renders this row only, not the tab and every
 * other row (#1681).
 */
function EditWeighInCells({
  day,
  filled,
  unit,
  busy,
  inputRef,
  errorId,
  onSave,
  onCancel,
}: {
  day: string;
  /** The weight the field opens with, in `unit`. */
  filled: string;
  unit: WeightUnit;
  busy: boolean;
  inputRef: (el: HTMLElement | null) => void;
  errorId: string | undefined;
  onSave: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(filled);

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    // The Save and Cancel buttons are disabled while a save runs; so are their keys.
    if (busy) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      onSave(value);
    } else if (event.key === 'Escape') {
      onCancel();
    }
  }

  return (
    <>
      <td>
        <input
          ref={inputRef}
          type="number"
          inputMode="decimal"
          step="any"
          min="0"
          value={value}
          onChange={(ev) => setValue(ev.target.value)}
          onKeyDown={handleKey}
          aria-label={`Weight on ${day} (${unit})`}
          aria-describedby={errorId}
          className={styles.bodyWeightInput}
        />
      </td>
      <td>
        <span className={styles.rowActions}>
          <button type="button" className={styles.bodyWeightButton} onClick={() => onSave(value)} disabled={busy}>
            Save
          </button>
          <button type="button" className={styles.bodyWeightButton} onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        </span>
      </td>
    </>
  );
}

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

// padLeft holds a weight with its unit, "1000.5 lbs" (#2864).
const CHART = { width: 600, height: 200, padLeft: 72, padX: 48, padY: 20 };
const DAY_MS = 86_400_000;
/** The least the weight axis spans, so a small change looks small (#2864). */
const MIN_WEIGHT_SPAN: Record<WeightUnit, number> = { lbs: 10, kg: 5 };
/** The least gap between the highest and lowest labels, so they don't overlap. */
const LABEL_GAP = 16;

/**
 * Weight over time, x by date and y by weight in the preferred unit. Drawn as SVG, as the rest of
 * the app draws its one chart (the timer dial), rather than by adding a charting library. Memoized,
 * since its weigh-ins don't change while the lifter types in a weight field.
 */
const BodyWeightChart = memo(function BodyWeightChart({
  entries,
  unit,
}: {
  /** Oldest first, at least two, so at least two dates. */
  entries: BodyWeightResponse[];
  unit: WeightUnit;
}) {
  // The viewBox is as wide as the chart renders, so its labels aren't scaled down on a phone (#2863).
  const [chartRef, width] = useChartWidth(CHART.width);
  // The date whose weight the line under the chart reads; the newest until one is picked (#2991).
  const { pickedDate, pick: setPickedDate, pickOnChart, readoutRef } = useChartPick();
  const points = entries.map((e) => ({
    date: e.date,
    day: Date.parse(`${e.date}T00:00:00Z`) / DAY_MS,
    weight: displayWeight(e.weight, e.unit, unit),
  }));
  const days = points.map((p) => p.day);
  const weights = points.map((p) => p.weight);
  const [minDay, maxDay] = [Math.min(...days), Math.max(...days)];
  const [minWeight, maxWeight] = [Math.min(...weights), Math.max(...weights)];
  const { height, padLeft, padX, padY } = CHART;
  // The axis spans at least MIN_WEIGHT_SPAN, centred on the weigh-ins (#2864).
  const span = Math.max(maxWeight - minWeight, MIN_WEIGHT_SPAN[unit]);
  const top = (maxWeight + minWeight) / 2 + span / 2;
  // One date sits in the middle of its axis.
  const x = (day: number) =>
    maxDay === minDay ? width / 2 : padLeft + ((day - minDay) / (maxDay - minDay)) * (width - padLeft - padX);
  const y = (w: number) => padY + ((top - w) / span) * (height - 2 * padY);
  const line = points.map((p) => `${x(p.day)},${y(p.weight)}`).join(' ');
  // The highest and lowest labels sit level with their points, held LABEL_GAP apart.
  const middle = (y(maxWeight) + y(minWeight)) / 2;
  const [highY, lowY] = [Math.min(y(maxWeight), middle - LABEL_GAP / 2), Math.max(y(minWeight), middle + LABEL_GAP / 2)];

  const first = points[0]?.date;
  const last = points[points.length - 1]?.date;
  // Every weigh-in at one weight: a flat line, labelled once beside it (#2848).
  const flat = maxWeight === minWeight;
  const label = flat
    ? `Body weight from ${first} to ${last}, steady at ${minWeight} ${unit}`
    : `Body weight from ${first} to ${last}, between ${minWeight} and ${maxWeight} ${unit}`;
  const dates = points.map((p) => p.date);
  const xs = points.map((p) => x(p.day));
  const picked = pickedIndex(dates, pickedDate);
  const pick = points[picked];
  // The change over the chart's period, stated so it compares with the measurement charts (#2996).
  const change = changeLine([{ points: points.map((p) => ({ date: p.date, value: p.weight })) }], unit);
  return (
    <>
      <svg
        ref={chartRef}
        className={styles.bodyWeightChart}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={label}
        onClick={(e) => pickOnChart(dates[pickFromClick(e, width, xs)])}
      >
        {flat ? (
          <text x={4} y={height / 2} dominantBaseline="middle" className={styles.chartLabel}>
            {minWeight} {unit}
          </text>
        ) : (
          <>
            <text x={4} y={highY} dominantBaseline="middle" className={styles.chartLabel}>
              {maxWeight} {unit}
            </text>
            <text x={4} y={lowY} dominantBaseline="middle" className={styles.chartLabel}>
              {minWeight} {unit}
            </text>
          </>
        )}
        <text x={padLeft} y={height - 2} className={styles.chartLabel}>
          {first}
        </text>
        <text x={width - padX} y={height - 2} textAnchor="end" className={styles.chartLabel}>
          {last}
        </text>
        {pick && <ChartGuide x={x(pick.day)} height={height} />}
        <polyline points={line} className={styles.chartLine} />
        {points.map((p) => (
          <circle key={p.date} cx={x(p.day)} cy={y(p.weight)} r={3} className={styles.chartPoint} />
        ))}
        {pick && <PickedRing cx={x(pick.day)} cy={y(pick.weight)} />}
      </svg>
      {change && <p className={styles.chartChange}>{change}</p>}
      {pick && <ChartReadout boxRef={readoutRef} dates={dates} picked={picked} onPick={setPickedDate} text={`${pick.date}: ${pick.weight} ${unit}`} />}
    </>
  );
});
