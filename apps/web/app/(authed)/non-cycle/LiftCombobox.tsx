'use client';

import { useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type RefObject } from 'react';
import { liftMatchesQuery, matchedSpelling } from '@/lib/liftNames';
import styles from './NonCycleWorkout.module.css';

/**
 * The non-cycle form's **Lift** field (#1945): free text, with the catalog's lifts that match
 * what's typed as listbox options. A `<datalist>` exposed no options to a screen reader, so a
 * lifter had to guess a valid name. Arrow keys move through the options, Enter picks one and
 * Escape closes the list; any other name can still be typed, for a lift outside the catalog.
 * The list shows every match, scrolling past a few, and a lift matches on any of its spellings,
 * so every catalog lift can be found with or without typing (#2117). A click or tap opens the list
 * too, so it can be browsed without a keyboard, and the option the arrow keys reach scrolls into
 * view. The list is alphabetical, and a name that matches no lift says it will be used as typed
 * (#2137). An option matched through another spelling shows it ("Romanian Deadlift (RDL)"), and the
 * no-match message is drawn where the list is, so it doesn't push the fields below down (#2164).
 * On a wide screen the list or message reaches at least to the bottom of `covers` (the Weight and
 * Reps row), so it never hides a label while leaving its input showing (#2192).
 */
export default function LiftCombobox({
  value,
  options,
  onChange,
  onBlur,
  covers,
}: {
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
  onBlur: () => void;
  /** The fields an open list or message is drawn over on a wide screen; it covers them whole. */
  covers?: RefObject<HTMLElement | null>;
}) {
  const ids = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const query = value.trim().toLowerCase();
  // Alphabetical, so ~50 names can be scanned; the catalog's own order isn't one (#2137).
  const matches = options
    .filter((name) => name.toLowerCase() !== query && liftMatchesQuery(name, query))
    .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  const expanded = open && matches.length > 0;
  // The live region stays mounted so the message is announced when it fills in; it has no role="status" so an idle form has none (#1945).
  // A typed name that matches nothing is still used as written, so say so rather than show nothing.
  const noMatch = open && query !== '' && matches.length === 0 && !options.some((name) => name.toLowerCase() === query);

  // A lift matched through another spelling shows it, so the lifter sees why it's offered (#2164).
  function optionText(name: string): string {
    const spelling = matchedSpelling(name, query);
    return spelling ? `${name} (${spelling})` : name;
  }

  // The list scrolls past a few options, so keep the one the arrow keys reached in view (#2117).
  useEffect(() => {
    if (expanded && active >= 0) document.getElementById(`${ids}-opt-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [expanded, active, ids]);

  // On a wide screen the panel is drawn over Weight and Reps (#2117). A short one hid their labels
  // but not their inputs, so stretch it to cover the row whole (#2192). The stretched part passes
  // clicks through, so a click where Weight is still reaches it. Measured after every render, as
  // the match count, the text and the window can all change the heights.
  useLayoutEffect(() => {
    for (const el of [listRef.current, messageRef.current]) {
      if (!el) continue;
      el.style.minHeight = '';
      delete el.dataset.stretched;
    }
    const panel = expanded ? listRef.current : noMatch ? messageRef.current : null;
    const row = covers?.current;
    if (!panel) return;
    if (!row || !window.matchMedia?.('(min-width: 481px)').matches) return;
    const top = panel.getBoundingClientRect().top;
    const need = row.getBoundingClientRect().bottom - top;
    if (need > panel.offsetHeight) {
      panel.style.minHeight = `${need}px`;
      panel.dataset.stretched = '';
    }
  });

  // A resize or a phone rotation doesn't re-render, so measure again then; otherwise a stretch made
  // on a wide screen would stay on the in-flow panel of a narrow one (#2192).
  const [, remeasure] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!expanded && !noMatch) return;
    window.addEventListener('resize', remeasure);
    return () => window.removeEventListener('resize', remeasure);
  }, [expanded, noMatch]);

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
        <div ref={messageRef} aria-live="polite" className={noMatch ? styles.comboMessage : styles.srOnly}>
          {noMatch ? 'No catalog lift matches; the name you typed will be used.' : ''}
        </div>
        {expanded && (
          // tabIndex -1: Chrome makes a scrolling list a Tab stop, so Tab from Lift landed on the
          // list, which then closed, and focus was lost instead of reaching Weight (#2192).
          <ul ref={listRef} id={`${ids}-list`} role="listbox" aria-label="Catalog matches" className={styles.comboList} tabIndex={-1}>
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
                {optionText(name)}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
