'use client';

import { useEffect, useRef, useState } from 'react';
import { convertWeight, evaluateStrengthTier, formatWeight, lookupByStoredId, roundToDisplay, storedIdListing } from '@lifting-logbook/core';
import type {
  BodyWeightResponse,
  CustomLiftResponse,
  StrengthGoalResponse,
  TrainingMaxResponse,
  UpsertStrengthGoalRequest,
  WeightUnit,
} from '@lifting-logbook/types';
import { logClientError } from '@/lib/log-client-error';
import buttons from '@/components/button.module.css';
import styles from './StrengthGoalsForm.module.css';
import { saveStrengthGoal, removeStrengthGoal, saveBodyWeight } from './actions';

interface Props {
  program: string;
  /** A lift's weight is null only when embedded, for a lift that has no max to start from yet. */
  trainingMaxes: (Pick<TrainingMaxResponse, 'lift' | 'unit'> & { weight: number | null })[];
  goals: StrengthGoalResponse[];
  bodyWeight: BodyWeightResponse | null;
  /** Global display preference — also the default unit for new goal/body-weight entries. */
  preferredUnit: WeightUnit;
  /** A custom lift is stored by its id, so the page names it from here. */
  customLifts: Pick<CustomLiftResponse, 'id' | 'name'>[];
  /**
   * Inside the form that starts the next macrocycle (#2318): the lift cards alone, with no page
   * heading, body weight or other goals, and the maxes are the ones the macrocycle starts from.
   */
  embedded?: {
    /**
     * The writes, from the browser. This page's own actions revalidate it, which would also render
     * the page holding the form again on the server after every goal.
     */
    save: (program: string, lift: string, body: UpsertStrengthGoalRequest) => Promise<unknown>;
    remove: (program: string, lift: string) => Promise<void>;
    /** Goes up when `goals` was read again and differs. Cards whose goal changed start over. */
    rereads: number;
    /** Told the goals as stored, after each save or removal. */
    onGoalsChange: (goals: StrengthGoalResponse[]) => void;
    /** Told whether a card holds a goal that isn't saved. */
    onUnsavedChange: (unsaved: boolean) => void;
    /** Told whether a save or removal is running. */
    onSavingChange: (saving: boolean) => void;
  };
}

interface GoalRowState {
  goalType: 'absolute' | 'relative';
  target: string;
  unit: 'lbs' | 'kg';
  ratio: string;
  saving: boolean;
  error: string | null;
  note: string;
}

// The training max is always stored in lbs (see docs/standards/training-max-precision.md);
// `bw` and `target` are user-facing values in whatever unit is currently selected for each.
// Convert the training max into that unit before comparing so progress is correct regardless
// of which unit the user picked for body weight vs. this specific goal.
//
// Passed as a single options object rather than positional args: `tmUnit`, `bwUnit`, and
// `targetUnit` are all `WeightUnit`, so a positional signature would let two units be
// transposed silently — reintroducing exactly the cross-unit class of bug this function fixes.
interface ProgressArgs {
  tmWeight: number;
  tmUnit: WeightUnit;
  bw: number;
  bwUnit: WeightUnit;
  goalType: 'absolute' | 'relative';
  target: string;
  targetUnit: WeightUnit;
  ratio: string;
}

function computeProgress({
  tmWeight,
  tmUnit,
  bw,
  bwUnit,
  goalType,
  target,
  targetUnit,
  ratio,
}: ProgressArgs): number | null {
  if (goalType === 'relative') {
    const r = parseFloat(ratio);
    if (!isNaN(r) && r > 0 && bw > 0) {
      const tmInBwUnit = convertWeight(tmWeight, tmUnit, bwUnit);
      return evaluateStrengthTier(tmInBwUnit, bw, r).progressRatio;
    }
  } else {
    const t = parseFloat(target);
    if (!isNaN(t) && t > 0) {
      const tmInTargetUnit = convertWeight(tmWeight, tmUnit, targetUnit);
      return tmInTargetUnit / t;
    }
  }
  return null;
}

/** "1.75× BW", or the target weight in the lifter's unit. */
export function goalText(goal: StrengthGoalResponse, preferredUnit: WeightUnit): string {
  if (goal.goalType === 'relative') return goal.ratio !== undefined ? `${goal.ratio}× BW` : '';
  return goal.target !== undefined ? formatWeight(goal.target, goal.unit, preferredUnit) : '';
}

/** A card showing `goal` as stored, or an empty one. */
function rowOf(goal: StrengthGoalResponse | undefined, preferredUnit: WeightUnit): GoalRowState {
  return {
    goalType: goal?.goalType ?? 'relative',
    target: String(goal?.target ?? ''),
    unit: goal?.unit ?? preferredUnit,
    ratio: String(goal?.ratio ?? ''),
    saving: false,
    error: null,
    note: '',
  };
}

const findGoal = (goals: readonly StrengthGoalResponse[]) => lookupByStoredId(goals.map((g) => [g.lift, g] as const));

const sameGoal = (a: StrengthGoalResponse | undefined, b: StrengthGoalResponse | undefined) =>
  a?.goalType === b?.goalType && a?.target === b?.target && a?.ratio === b?.ratio && a?.unit === b?.unit;

export default function StrengthGoalsForm({
  program,
  trainingMaxes,
  goals,
  bodyWeight,
  preferredUnit,
  customLifts,
  embedded,
}: Props) {
  const [recordedBw, setRecordedBw] = useState<Pick<BodyWeightResponse, 'weight' | 'unit'> | null>(bodyWeight);
  // Embedded, the body weight isn't edited here and can load after the cards.
  const shownBw = embedded ? bodyWeight : recordedBw;
  const currentBw = shownBw?.weight ?? null;
  const currentBwUnit = shownBw?.unit ?? preferredUnit;
  const [bwInput, setBwInput] = useState(String(bodyWeight?.weight ?? ''));
  const [editingBw, setEditingBw] = useState(false);
  const [savingBw, setSavingBw] = useState(false);
  const [bwError, setBwError] = useState<string | null>(null);
  // The editor replaces the card, so closing it puts focus back on the card (#2225).
  const bwCardRef = useRef<HTMLButtonElement>(null);
  const bwReturnFocusRef = useRef(false);
  useEffect(() => {
    if (editingBw || !bwReturnFocusRef.current) return;
    bwReturnFocusRef.current = false;
    bwCardRef.current?.focus();
  }, [editingBw]);
  // Save disables itself while it runs, which drops focus to the page: after a failure,
  // focus goes back to the field to correct it.
  const bwInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (bwError && !savingBw) bwInputRef.current?.focus();
  }, [bwError, savingBw]);
  function cancelBw() {
    setEditingBw(false);
    setBwError(null);
    bwReturnFocusRef.current = true;
  }

  // The goals stored now, kept as saves and removals land so every lookup below reads them.
  // The ref holds the latest list before React re-renders, so a handler resuming after its `await` builds
  // on any change another handler made meanwhile instead of writing back its own snapshot.
  const [storedGoals, setStoredGoals] = useState<StrengthGoalResponse[]>(goals);
  const goalsRef = useRef(goals);
  function updateGoals(update: (prev: StrengthGoalResponse[]) => StrengthGoalResponse[]) {
    goalsRef.current = update(goalsRef.current);
    setStoredGoals(goalsRef.current);
    embedded?.onGoalsChange(goalsRef.current);
  }
  const customNames = new Map(customLifts.map((l) => [l.id, l.name]));
  // A catalog lift stored by its id ("bench-press") shows its catalog name (#1889), unless another
  // stored spelling already shows that name: each spelling has its own card (#1135), so two cards
  // must not read the same.
  const stored = [...new Set([...trainingMaxes.map((m) => m.lift), ...storedGoals.map((g) => g.lift)])];
  const listing = storedIdListing(stored);
  const shownAs = (lift: string) => customNames.get(lift) ?? listing(lift);
  const showing = new Map<string, number>();
  for (const lift of stored) showing.set(shownAs(lift), (showing.get(shownAs(lift)) ?? 0) + 1);
  const nameOf = (lift: string) => {
    const shown = shownAs(lift);
    return shown !== lift && (showing.get(shown) ?? 0) > 1 ? lift : shown;
  };

  // A goal and its max can spell the lift differently (#1135), so a row finds its goal
  // through this, and saves and deletes under the goal's own name rather than adding a second.
  const goalFor = findGoal(storedGoals);
  // A goal no card reaches (its lift has no max, or the card reads another spelling's goal)
  // is listed under the cards, so it can still be seen and removed (#1179).
  const carded = new Set(trainingMaxes.map((m) => goalFor(m.lift)));
  const uncarded = storedGoals.filter((g) => !carded.has(g));
  const [listed, setListed] = useState<Record<string, { removing: boolean; error: string | null }>>({});
  const [rows, setRows] = useState<Record<string, GoalRowState>>(() =>
    Object.fromEntries(trainingMaxes.map((m) => [m.lift, rowOf(goalFor(m.lift), preferredUnit)])),
  );

  // Goals read again (embedded only) change the cards in place, so a focused field keeps its focus.
  const rereads = embedded?.rereads ?? 0;
  const shownRead = useRef(rereads);
  useEffect(() => {
    if (shownRead.current === rereads) return;
    shownRead.current = rereads;
    const before = findGoal(goalsRef.current);
    const after = findGoal(goals);
    goalsRef.current = goals;
    setStoredGoals(goals);
    setRows((prev) =>
      Object.fromEntries(
        trainingMaxes.map(({ lift }) => [
          lift,
          prev[lift] && sameGoal(before(lift), after(lift)) ? prev[lift] : rowOf(after(lift), preferredUnit),
        ]),
      ),
    );
  }, [rereads, goals, trainingMaxes, preferredUnit]);

  /** Whether a card's value or unit differs from its stored goal. */
  const unsaved = trainingMaxes.some(({ lift }) => {
    const row = rows[lift];
    const goal = goalFor(lift);
    const typed = row.goalType === 'relative' ? row.ratio : row.target;
    const kept = goal?.goalType === row.goalType ? (row.goalType === 'relative' ? goal.ratio : goal.target) : undefined;
    if (typed === '') return kept !== undefined;
    // As numbers: "1.50" is saved as 1.5.
    return parseFloat(typed) !== kept || row.unit !== goal?.unit;
  });
  const onUnsavedChange = embedded?.onUnsavedChange;
  useEffect(() => {
    onUnsavedChange?.(unsaved);
  }, [onUnsavedChange, unsaved]);
  const savingGoal = trainingMaxes.some(({ lift }) => rows[lift].saving);
  const onSavingChange = embedded?.onSavingChange;
  useEffect(() => {
    onSavingChange?.(savingGoal);
  }, [onSavingChange, savingGoal]);

  function updateRow(lift: string, patch: Partial<GoalRowState>) {
    setRows((prev) => ({ ...prev, [lift]: { ...prev[lift], note: '', ...patch } }));
  }

  // Two rows can reach one goal (`Bench Press` and `bench-press`), so a save or delete updates
  // both. Otherwise the other row keeps old values, and saving it writes them back.
  function rowsOfGoal(goalLift: string): string[] {
    const reaches = lookupByStoredId([[goalLift, goalLift] as const]);
    return trainingMaxes
      .map((m) => m.lift)
      .filter((lift) => (goalFor(lift)?.lift ?? reaches(lift)) === goalLift);
  }

  function updateRows(lifts: readonly string[], patchFor: (lift: string) => Partial<GoalRowState>) {
    setRows((prev) => ({
      ...prev,
      ...Object.fromEntries(lifts.map((lift) => [lift, { ...prev[lift], ...patchFor(lift) }])),
    }));
  }

  async function handleSaveBw() {
    const w = parseFloat(bwInput);
    if (isNaN(w) || w <= 0) {
      setBwError('Enter a positive number');
      return;
    }
    setSavingBw(true);
    setBwError(null);
    try {
      await saveBodyWeight(w, preferredUnit);
      setRecordedBw({ weight: w, unit: preferredUnit });
      bwReturnFocusRef.current = true;
      setEditingBw(false);
    } catch (err) {
      logClientError('saveBodyWeight', err);
      setBwError('Save failed');
    } finally {
      setSavingBw(false);
    }
  }

  async function handleSave(lift: string) {
    const row = rows[lift];
    if (row.goalType === 'relative') {
      const ratio = parseFloat(row.ratio);
      if (isNaN(ratio) || ratio <= 0) {
        updateRow(lift, { error: 'Enter a positive ratio (e.g. 1.75)' });
        return;
      }
    } else {
      const target = parseFloat(row.target);
      if (isNaN(target) || target <= 0) {
        updateRow(lift, { error: 'Enter a positive target weight' });
        return;
      }
    }
    const goalLift = goalFor(lift)?.lift ?? lift;
    const lifts = rowsOfGoal(goalLift);
    updateRows(lifts, () => ({ saving: true }));
    updateRow(lift, { error: null });
    try {
      const body =
        row.goalType === 'relative'
          ? { goalType: 'relative' as const, ratio: parseFloat(row.ratio), unit: row.unit }
          : { goalType: 'absolute' as const, target: parseFloat(row.target), unit: row.unit };
      await (embedded?.save ?? saveStrengthGoal)(program, goalLift, body);
      updateRows(lifts, () => ({
        goalType: row.goalType,
        target: row.target,
        unit: row.unit,
        ratio: row.ratio,
      }));
      const saved: StrengthGoalResponse = { ...body, lift: goalLift, updatedAt: new Date().toISOString() };
      updateGoals((prev) =>
        prev.some((g) => g.lift === goalLift)
          ? prev.map((g) => (g.lift === goalLift ? saved : g))
          : [...prev, saved],
      );
      updateRow(lift, { note: 'Goal saved.' });
    } catch (err) {
      logClientError('saveStrengthGoal', err, { program, lift: goalLift });
      updateRow(lift, { error: 'Save failed' });
    } finally {
      updateRows(lifts, () => ({ saving: false }));
    }
  }

  async function handleDelete(lift: string) {
    const goalLift = goalFor(lift)?.lift ?? lift;
    const lifts = rowsOfGoal(goalLift);
    updateRows(lifts, () => ({ saving: true }));
    updateRow(lift, { error: null });
    try {
      await (embedded?.remove ?? removeStrengthGoal)(program, goalLift);
      // A row can then reach another goal for its lift, which is what a reload would show.
      updateGoals((prev) => prev.filter((g) => g.lift !== goalLift));
      const remaining = lookupByStoredId(goalsRef.current.map((g) => [g.lift, g] as const));
      updateRows(lifts, (l) => {
        const next = remaining(l);
        return next
          ? {
              goalType: next.goalType,
              target: String(next.target ?? ''),
              unit: next.unit,
              ratio: String(next.ratio ?? ''),
            }
          : { target: '', ratio: '' };
      });
      updateRow(lift, { note: 'Goal removed.' });
    } catch (err) {
      logClientError('removeStrengthGoal', err, { program, lift: goalLift });
      updateRow(lift, { error: 'Delete failed' });
    } finally {
      updateRows(lifts, () => ({ saving: false }));
    }
  }

  async function handleRemoveListed(goalLift: string) {
    setListed((prev) => ({ ...prev, [goalLift]: { removing: true, error: null } }));
    try {
      await removeStrengthGoal(program, goalLift);
      updateGoals((prev) => prev.filter((g) => g.lift !== goalLift));
      setListed((prev) => ({ ...prev, [goalLift]: { removing: false, error: null } }));
    } catch (err) {
      logClientError('removeStrengthGoal', err, { program, lift: goalLift });
      setListed((prev) => ({ ...prev, [goalLift]: { removing: false, error: 'Remove failed' } }));
    }
  }

  return (
    <div className={embedded ? undefined : styles.container}>
      {!embedded && <h1>Strength Goals</h1>}

      {/* Body weight */}
      {!embedded && <section className={styles.section}>
        <h2 className={styles.sectionHeading}>Body Weight</h2>
        {editingBw ? (
          <div className={styles.row}>
            <input
              ref={bwInputRef}
              type="number"
              value={bwInput}
              onChange={(e) => setBwInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !savingBw) {
                  e.preventDefault();
                  void handleSaveBw();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  cancelBw();
                }
              }}
              className={styles.bodyWeightInput}
              aria-label="Body weight"
              autoFocus
            />
            <span>{preferredUnit}</span>
            <button
              type="button"
              className={buttons.primary}
              onClick={handleSaveBw}
              disabled={savingBw}
              aria-label={savingBw ? 'Saving body weight' : 'Save body weight'}
            >
              {savingBw ? '…' : <><span aria-hidden="true">✓ </span>Save</>}
            </button>
            <button type="button" className={buttons.button} onClick={cancelBw}>
              Cancel
            </button>
            {bwError && <span role="alert" className={styles.inlineError}>{bwError}</span>}
          </div>
        ) : (
          <button
            type="button"
            ref={bwCardRef}
            className={`${styles.bodyWeightCard} focus-ring`}
            onClick={() => {
              setEditingBw(true);
              setBwInput(
                currentBw !== null
                  ? String(roundToDisplay(convertWeight(currentBw, currentBwUnit, preferredUnit)))
                  : '',
              );
            }}
          >
            <span className={styles.bodyWeightValue}>
              {currentBw !== null ? formatWeight(currentBw, currentBwUnit, preferredUnit) : 'No weight recorded'}
            </span>
            <span className={styles.hint}>
              <span aria-hidden="true">✎ </span>Record new weight
            </span>
          </button>
        )}
      </section>}

      {/* Per-lift goal cards */}
      <section>
        {!embedded && <h2 className={styles.liftGoalsHeading}>Lift Goals</h2>}
        {trainingMaxes.map((m) => {
          const row = rows[m.lift];
          const hasGoal = goalFor(m.lift) !== undefined;
          const name = nameOf(m.lift);
          const bwInRowUnit = currentBw !== null ? convertWeight(currentBw, currentBwUnit, row.unit) : null;
          const progress = currentBw && m.weight !== null
            ? computeProgress({
                tmWeight: m.weight,
                tmUnit: m.unit,
                bw: currentBw,
                bwUnit: currentBwUnit,
                goalType: row.goalType,
                target: row.target,
                targetUnit: row.unit,
                ratio: row.ratio,
              })
            : null;

          const computedTarget =
            row.goalType === 'relative' && bwInRowUnit && parseFloat(row.ratio) > 0
              ? Math.round(bwInRowUnit * parseFloat(row.ratio))
              : null;

          const bwPercent =
            row.goalType === 'absolute' && bwInRowUnit && parseFloat(row.target) > 0
              ? Math.round((parseFloat(row.target) / bwInRowUnit) * 100)
              : null;

          return (
            <div key={m.lift} className={styles.goalCard}>
              <div className={styles.goalCardHeader}>
                <strong>{name}</strong>
                <span className={styles.muted}>
                  {embedded ? 'Starting max' : 'Current max'}:{' '}
                  {m.weight === null ? 'none yet' : formatWeight(m.weight, m.unit, preferredUnit)}
                </span>
              </div>

              {/* Goal type toggle */}
              <div className={styles.typeToggle} role="group" aria-label={`Goal type for ${name}`}>
                {(['relative', 'absolute'] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    className={buttons.button}
                    aria-pressed={row.goalType === type}
                    onClick={() => updateRow(m.lift, { goalType: type })}
                  >
                    {type === 'relative' ? 'Relative (× BW)' : 'Absolute (lbs/kg)'}
                  </button>
                ))}
              </div>

              {/* Input fields */}
              {row.goalType === 'relative' ? (
                <div className={styles.wrapRow}>
                  <input
                    type="number"
                    placeholder="BW ratio (e.g. 1.75)"
                    value={row.ratio}
                    onChange={(e) => updateRow(m.lift, { ratio: e.target.value })}
                    className={styles.ratioInput}
                    aria-label={`Body weight ratio for ${name}`}
                  />
                  <span className={styles.muted}>× BW</span>
                  {computedTarget !== null && (
                    <span
                      className={styles.hint}
                      title={`${row.ratio}× BW = ${computedTarget} ${row.unit} at current weight`}
                    >
                      = {computedTarget} {row.unit}
                    </span>
                  )}
                  <select
                    value={row.unit}
                    onChange={(e) => updateRow(m.lift, { unit: e.target.value as 'lbs' | 'kg' })}
                    aria-label={`Unit for ${name}`}
                  >
                    <option value="lbs">lbs</option>
                    <option value="kg">kg</option>
                  </select>
                </div>
              ) : (
                <div className={styles.wrapRow}>
                  <input
                    type="number"
                    placeholder="Target weight"
                    value={row.target}
                    onChange={(e) => updateRow(m.lift, { target: e.target.value })}
                    className={styles.targetInput}
                    aria-label={`Target weight for ${name}`}
                  />
                  <select
                    value={row.unit}
                    onChange={(e) => updateRow(m.lift, { unit: e.target.value as 'lbs' | 'kg' })}
                    aria-label={`Unit for ${name}`}
                  >
                    <option value="lbs">lbs</option>
                    <option value="kg">kg</option>
                  </select>
                  {bwPercent !== null && (
                    <span className={styles.hint}>
                      = {bwPercent}% of body weight
                    </span>
                  )}
                </div>
              )}

              {/* Progress bar */}
              {progress !== null && hasGoal && (
                <div className={styles.progress}>
                  <div
                    title={
                      row.goalType === 'relative'
                        ? `Goal: ${row.ratio}× BW`
                        : `Goal: ${row.target} ${row.unit}`
                    }
                    className={styles.progressTrack}
                  >
                    <div
                      className={progress >= 1 ? `${styles.progressFill} ${styles.reached}` : styles.progressFill}
                      style={{ width: `${Math.min(progress * 100, 100)}%` }}
                    />
                  </div>
                  <span className={styles.caption}>
                    {Math.round(progress * 100)}% of goal
                    {row.goalType === 'relative' && row.ratio
                      ? ` (${row.ratio}× BW)`
                      : ''}
                  </span>
                </div>
              )}

              {/* Save / delete */}
              <div className={styles.actions}>
                <button
                  type="button"
                  className={buttons.primary}
                  onClick={() => handleSave(m.lift)}
                  disabled={row.saving}
                  aria-label={`Save goal for ${name}`}
                >
                  {row.saving ? '…' : '✓ Save'}
                </button>
                {hasGoal && (
                  <button
                    type="button"
                    className={buttons.button}
                    onClick={() => handleDelete(m.lift)}
                    disabled={row.saving}
                    aria-label={`Remove goal for ${name}`}
                  >
                    ✕ Remove
                  </button>
                )}
              </div>
              {row.error && <p role="alert" className={styles.error}>{row.error}</p>}
              <div role="status">{row.note && <p className={styles.muted}>{row.note}</p>}</div>
            </div>
          );
        })}
      </section>

      {!embedded && uncarded.length > 0 && (
        <section className={styles.otherSection}>
          <h2 className={styles.sectionHeading}>Other Goals</h2>
          <p className={styles.intro}>
            These goals have no card above, so their progress isn&apos;t shown. Either the lift has no
            training max yet, or its card shows a goal stored under another spelling of the lift.
          </p>
          <ul className={styles.otherList}>
            {uncarded.map((g) => {
              const name = nameOf(g.lift);
              const state = listed[g.lift];
              return (
                <li key={g.lift} className={styles.otherGoal}>
                  <div className={styles.otherGoalRow}>
                    <strong>{name}</strong>
                    <span className={styles.muted}>Goal: {goalText(g, preferredUnit)}</span>
                    <button
                      type="button"
                      className={`${buttons.button} ${styles.pushRight}`}
                      onClick={() => handleRemoveListed(g.lift)}
                      disabled={state?.removing}
                      aria-label={`Remove goal for ${name}`}
                    >
                      {state?.removing ? '…' : '✕ Remove'}
                    </button>
                  </div>
                  {state?.error && <p className={styles.error}>{state.error}</p>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
