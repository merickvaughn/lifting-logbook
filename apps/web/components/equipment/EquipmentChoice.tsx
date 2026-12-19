'use client';

import { useId, useState } from 'react';
import type { EquipmentItem } from '@lifting-logbook/types';
import { EQUIPMENT_IMPLIES, EQUIPMENT_ITEMS } from '@lifting-logbook/types/values';
import SelectAllCheckbox from '@/components/SelectAllCheckbox';
import styles from './EquipmentChoice.module.css';

const LABELS = new Map(EQUIPMENT_ITEMS.map(({ id, label }) => [id, label]));

/** What else an item counts as, for its hint: an adjustable bench is a flat bench too. */
function alsoCountsAs(id: EquipmentItem): string | null {
  const implied = EQUIPMENT_IMPLIES[id];
  return implied ? `Also counts as a ${implied.map((i) => LABELS.get(i)?.toLowerCase()).join(' and a ')}` : null;
}

/**
 * The equipment a lifter has (#2287), in Settings and onboarding. `null` is "I have everything",
 * which is no saved list; a list, even an empty one, is "Only what I tick". Choosing everything
 * and coming back keeps the ticks made so far.
 */
export default function EquipmentChoice({
  value,
  onChange,
  disabled,
}: {
  value: readonly EquipmentItem[] | null;
  onChange: (value: EquipmentItem[] | null) => void;
  /** While a save is in flight: a change made then would look saved and not be. */
  disabled: boolean;
}) {
  const id = useId();
  const [ticked, setTicked] = useState<readonly EquipmentItem[]>(value ?? []);

  function change(next: EquipmentItem[]) {
    setTicked(next);
    onChange(next);
  }

  function toggle(item: EquipmentItem, on: boolean) {
    // Built from the checklist, so the list keeps its order whatever order it was ticked in.
    change(EQUIPMENT_ITEMS.map((i) => i.id).filter((i) => (i === item ? on : ticked.includes(i))));
  }

  const mode = (everything: boolean, label: string, hint: string) => {
    const hintId = `${id}-${everything ? 'all' : 'some'}-hint`;
    return (
      <label className={styles.mode}>
        <input
          type="radio"
          name={`${id}-mode`}
          checked={(value === null) === everything}
          onChange={() => onChange(everything ? null : [...ticked])}
          aria-label={label}
          aria-describedby={hintId}
        />
        <span>
          <span className={styles.label}>{label}</span>
          <span id={hintId} className={styles.hint}>
            {hint}
          </span>
        </span>
      </label>
    );
  };

  return (
    <div className={styles.choice}>
      <fieldset className={styles.modes} disabled={disabled}>
        <legend className={styles.legend}>What can you train with?</legend>
        {mode(true, 'I have everything', 'For a full gym. Every lift counts as one you can do.')}
        {mode(false, 'Only what I tick', 'For a home gym, or a gym that lacks some equipment.')}
      </fieldset>
      {value !== null && (
        <fieldset className={styles.items} disabled={disabled}>
          <legend className={styles.legend}>Equipment I have</legend>
          <SelectAllCheckbox
            label="Select all equipment"
            text="Select all"
            total={EQUIPMENT_ITEMS.length}
            selected={value.length}
            onChange={(all) => change(all ? EQUIPMENT_ITEMS.map((i) => i.id) : [])}
          />
          <div className={styles.grid}>
            {EQUIPMENT_ITEMS.map(({ id: item, label }) => {
              const also = alsoCountsAs(item);
              const alsoId = `${id}-${item}-also`;
              return (
                <label key={item} className={styles.item}>
                  <input
                    type="checkbox"
                    checked={value.includes(item)}
                    onChange={(e) => toggle(item, e.target.checked)}
                    aria-label={label}
                    aria-describedby={also ? alsoId : undefined}
                  />
                  <span>
                    {label}
                    {also && (
                      <span id={alsoId} className={styles.hint}>
                        {also}
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>
          {/* Always present, so a screen reader hears the count change after Select all. */}
          <p role="status" className={styles.count}>
            {value.length === 0
              ? 'Nothing ticked: only lifts that need no equipment will count as ones you can do.'
              : `${value.length} of ${EQUIPMENT_ITEMS.length} ticked`}
          </p>
        </fieldset>
      )}
    </div>
  );
}
