'use client';

import { SET_STRUCTURE_LIMITS, type SetStyle } from '@lifting-logbook/types';
import { addStage, type StageEntries, type StageEntry } from '@lifting-logbook/view-models';
import styles from './SetRows.module.css';

/**
 * A working set's later stages in its form (#1741): a weight and reps row per stage, numbered from
 * 2 (the set itself is stage 1), each with **Remove stage N**, and **Add a drop** / **Add a
 * rest-pause** to add one. Once the set has stages only its own style's button shows: a set is a
 * drop set or a rest-pause set, not both. The buttons never say "drop set", which names the
 * **Drop** control that takes a set off today's list.
 */
export default function StageRows({
  setNum,
  entries,
  setWeight,
  increment,
  disabled,
  onChange,
}: {
  setNum: number;
  entries: StageEntries;
  /** The set's weight input, which a new stage starts from. */
  setWeight: string;
  /** The lift's increment, which a new drop starts under the stage before it by. */
  increment: number;
  disabled: boolean;
  onChange: (entries: StageEntries) => void;
}) {
  const { setStyle, stages } = entries;

  function add(style: SetStyle) {
    onChange({ setStyle: style, stages: [...stages, addStage(style, stages, setWeight, increment)] });
  }

  function change(i: number, patch: Partial<StageEntry>) {
    onChange({ setStyle, stages: stages.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  }

  function remove(i: number) {
    const rest = stages.filter((_, j) => j !== i);
    onChange(rest.length > 0 ? { setStyle, stages: rest } : { setStyle: null, stages: [] });
  }

  const offers: { style: SetStyle; label: string }[] = [
    { style: 'drop', label: 'Add a drop' },
    { style: 'rest_pause', label: 'Add a rest-pause' },
  ];
  return (
    <div className={styles.stages} role="group" aria-label={`Set ${setNum} stages`}>
      {stages.map((stage, i) => {
        const n = i + 2;
        return (
          <div key={i} className={styles.stageRow}>
            <span className={styles.stageLabel}>Stage {n}</span>
            <input
              className={styles.setInput}
              type="number"
              min="0"
              step="2.5"
              value={stage.weight}
              onChange={(e) => change(i, { weight: e.target.value })}
              disabled={disabled}
              aria-label={`Stage ${n} weight in lbs`}
            />
            <span className={styles.inputSep}>lbs ×</span>
            <input
              className={styles.setInput}
              type="number"
              min="1"
              step="1"
              value={stage.reps}
              onChange={(e) => change(i, { reps: e.target.value })}
              disabled={disabled}
              aria-label={`Stage ${n} reps`}
            />
            {setStyle === 'rest_pause' && stage.restSeconds !== undefined && (
              <span className={styles.inputSep}>after {stage.restSeconds} s</span>
            )}
            <button className={styles.cancelBtn} type="button" onClick={() => remove(i)} disabled={disabled}>
              Remove stage {n}
            </button>
          </div>
        );
      })}
      <div className={styles.stageRow}>
        {offers
          .filter((o) => (setStyle === null || o.style === setStyle) && stages.length < SET_STRUCTURE_LIMITS.MAX_STAGES)
          .map((o) => (
            <button key={o.style} className={styles.modAdd} type="button" onClick={() => add(o.style)} disabled={disabled}>
              {o.label}
            </button>
          ))}
      </div>
    </div>
  );
}
