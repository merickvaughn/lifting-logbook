'use client';

import { useEffect, useId, useState } from 'react';
import { liftMatchesQuery } from '@/lib/liftNames';
import styles from './NonCycleWorkout.module.css';

/**
 * The non-cycle form's **Lift** field (#1945): free text, with the catalog's lifts that match
 * what's typed as listbox options. A `<datalist>` exposed no options to a screen reader, so a
 * lifter had to guess a valid name. Arrow keys move through the options, Enter picks one and
 * Escape closes the list; any other name can still be typed, for a lift outside the catalog.
 * The list shows every match, scrolling past a few, and a lift matches on any of its spellings,
 * so every catalog lift can be found with or without typing (#2117). A click or tap opens the list
 * too, so it can be browsed without a keyboard, and the option the arrow keys reach scrolls into
 * view.
 */
export default function LiftCombobox({
  value,
  options,
  onChange,
  onBlur,
}: {
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
  onBlur: () => void;
}) {
  const ids = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const query = value.trim().toLowerCase();
  const matches = options.filter((name) => name.toLowerCase() !== query && liftMatchesQuery(name, query));
  const expanded = open && matches.length > 0;

  // The list scrolls past a few options, so keep the one the arrow keys reached in view (#2117).
  useEffect(() => {
    if (expanded && active >= 0) document.getElementById(`${ids}-opt-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [expanded, active, ids]);

  function pick(name: string) {
    onChange(name);
    setOpen(false);
    setActive(-1);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!expanded) {
        setOpen(true);
        setActive(e.key === 'ArrowDown' ? 0 : matches.length - 1);
        return;
      }
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i + step + matches.length) % matches.length);
    } else if (e.key === 'Enter' && expanded && matches[active] !== undefined) {
      e.preventDefault();
      pick(matches[active]);
    } else if (e.key === 'Escape' && expanded) {
      e.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  }

  return (
    <div className={styles.field}>
      <label htmlFor={`${ids}-input`}>Lift</label>
      <div className={styles.combo}>
        <input
          id={`${ids}-input`}
          type="text"
          role="combobox"
          aria-expanded={expanded}
          aria-controls={`${ids}-list`}
          aria-autocomplete="list"
          aria-activedescendant={expanded && active >= 0 ? `${ids}-opt-${active}` : undefined}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onKeyDown={onKeyDown}
          // A click or tap opens the list, so it can be browsed without a keyboard (#2117).
          onClick={() => setOpen(true)}
          onBlur={() => {
            setOpen(false);
            setActive(-1);
            onBlur();
          }}
          maxLength={100}
          autoComplete="off"
          required
        />
        {expanded && (
          <ul id={`${ids}-list`} role="listbox" aria-label="Catalog matches" className={styles.comboList}>
            {matches.map((name, i) => (
              <li
                key={name}
                id={`${ids}-opt-${i}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? `${styles.comboOption} ${styles.comboActive}` : styles.comboOption}
                // Mouse down, not click: a click would blur the input first and close the list.
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(name);
                }}
              >
                {name}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
