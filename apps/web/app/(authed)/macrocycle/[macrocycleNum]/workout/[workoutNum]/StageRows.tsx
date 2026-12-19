'use client';

import { useEffect, useRef } from 'react';
import { stageNumber, stageRestText } from '@lifting-logbook/core';
import type { SetStyle } from '@lifting-logbook/types';
import { SET_STRUCTURE_LIMITS } from '@lifting-logbook/types/values';
import {
  addStage,
  type InvalidStageInput,
  type StageEntries,
  type StageEntry,
} from '@lifting-logbook/view-models';
import { selectOnFocus } from '@/lib/selectOnFocus';
import styles from './SetRows.module.css';

/** Where focus goes once a stage is added or removed: a stage's reps input, or a style's add button. */
type FocusTarget = { stageId: number } | { add: SetStyle };

/**
 * A working set's later stages in its form (#1741): a row per stage, numbered from 2 (the set
 * itself is stage 1), each with **Remove stage N**, and **Add a drop** / **Add a rest-pause** to add
 * one. A drop stage has its own weight input; a rest-pause stage shows the set's weight, which it
 * is always at. Once the set has stages only its own style's button shows: a set is a drop set or a
 * rest-pause set, not both. The buttons never say "drop set", which names the **Drop** control that
 * takes a set off today's list.
 *
 * Adding a stage moves focus to its reps input. Removing one moves it to the stage before's reps
 * input, else the next stage's, else the add button for the style the set had, since the focused
 * button goes with its row.
 */
export default function StageRows({
  setNum,
  setName = `Set ${setNum}`,
  entries,
  setWeight,
  increment,
  disabled,
  invalid,
  onChange,
  describedBy,
}: {
  setNum: number;
  /** What the set is called, "Set N" by default; a group's card names its lift too (#1744). */
  setName?: string;
  entries: StageEntries;
  /** The set's weight input: a new drop starts from it, and a rest-pause stage is at it. */
  setWeight: string;
  /** The lift's increment, which a new drop starts under the stage before it by. */
  increment: number;
  disabled: boolean;
  /** The stage input the form's error is about, marked invalid. */
  invalid: InvalidStageInput | undefined;
  onChange: (entries: StageEntries) => void;
  /** The id of text that says what a stage adds, read with the stage controls (#2183). */
  describedBy?: string;
}) {
  const { setStyle, stages } = entries;
  // Held by ref, not found through an attribute: a stage's id is from the module's counter, so it
  // must stay out of the HTML, where the server's ids wouldn't match the browser's.
  const repsInputs = useRef(new Map<number, HTMLInputElement>());
  const addButtons = useRef(new Map<SetStyle, HTMLButtonElement>());
  const focusNext = useRef<FocusTarget | null>(null);

  // Once the stages an add or remove made are on screen: a render before then leaves `stages` as it was.
  useEffect(() => {
    const target = focusNext.current;
    if (target === null) return;
    focusNext.current = null;
    ('stageId' in target ? repsInputs.current.get(target.stageId) : addButtons.current.get(target.add))?.focus();
  }, [stages]);

  function add(style: SetStyle) {
    const stage = addStage(style, stages, setWeight, increment);
    focusNext.current = { stageId: stage.id };
    onChange({ setStyle: style, stages: [...stages, stage] });
  }

  function change(i: number, patch: Partial<StageEntry>) {
    onChange({ setStyle, stages: stages.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  }

  function remove(i: number) {
    const rest = stages.filter((_, j) => j !== i);
    const neighbour = rest[i - 1] ?? rest[i];
    focusNext.current = neighbour ? { stageId: neighbour.id } : setStyle && { add: setStyle };
    onChange(rest.length > 0 ? { setStyle, stages: rest } : { setStyle: null, stages: [] });
  }

  // A group's card has stages for each lift's sets, so its controls say whose they are (#1945).
  const named = setName !== `Set ${setNum}`;
  const stageName = (n: number) => (named ? `${setName} stage ${n}` : `Stage ${n}`);
  const offers: { style: SetStyle; label: string }[] = [
    { style: 'drop', label: 'Add a drop' },
    { style: 'rest_pause', label: 'Add a rest-pause' },
  ];
  return (
    <div className={styles.stages} role="group" aria-label={`${setName} stages`} aria-describedby={describedBy}>
      {stages.map((stage, i) => {
        const n = stageNumber(i);
        const isInvalid = (field: InvalidStageInput['field']) => invalid?.index === i && invalid.field === field;
        return (
          <div key={stage.id} className={styles.stageRow}>
            <span className={styles.stageLabel}>Stage {n}</span>
            {setStyle === 'rest_pause' ? (
              <span className={styles.inputSep}>{setWeight} lbs ×</span>
            ) : (
              <>
                <input
                  className={styles.setInput}
                  type="number"
                  min="0"
                  step="any"
                  value={stage.weight}
                  onFocus={selectOnFocus}
                  onChange={(e) => change(i, { weight: e.target.value })}
                  disabled={disabled}
                  aria-label={`${stageName(n)} weight in lbs`}
                  aria-invalid={isInvalid('weight') || undefined}
                />
                <span className={styles.inputSep}>lbs ×</span>
              </>
            )}
            {/* `min` matches the parser's rule for a stage's reps: whole, from 1 (STAGE_ENTRY_RULES). */}
            <input
              className={styles.setInput}
              type="number"
              min="1"
              step="1"
              value={stage.reps}
              onFocus={selectOnFocus}
              onChange={(e) => change(i, { reps: e.target.value })}
              disabled={disabled}
              aria-label={`${stageName(n)} reps`}
              aria-invalid={isInvalid('reps') || undefined}
              ref={(el) => {
                if (el) repsInputs.current.set(stage.id, el);
                else repsInputs.current.delete(stage.id);
              }}
            />
            {setStyle === 'rest_pause' && stage.restSeconds !== undefined && (
              <span className={styles.inputSep}>{stageRestText(stage.restSeconds)}</span>
            )}
            <button
              className={styles.cancelBtn}
              type="button"
              onClick={() => remove(i)}
              disabled={disabled}
              aria-label={named ? `Remove ${stageName(n)}` : undefined}
            >
              Remove stage {n}
            </button>
          </div>
        );
      })}
      <div className={styles.stageRow}>
        {offers
          .filter((o) => (setStyle === null || o.style === setStyle) && stages.length < SET_STRUCTURE_LIMITS.MAX_STAGES)
          .map((o) => (
            <button
              key={o.style}
              className={styles.modAdd}
              type="button"
              onClick={() => add(o.style)}
              disabled={disabled}
              aria-label={named ? `${o.label} to ${setName}` : undefined}
              ref={(el) => {
                if (el) addButtons.current.set(o.style, el);
                else addButtons.current.delete(o.style);
              }}
            >
              {o.label}
            </button>
          ))}
      </div>
    </div>
  );
}
