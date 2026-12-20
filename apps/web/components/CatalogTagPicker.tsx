'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { LIFT_CATALOG } from '@lifting-logbook/core';
import { liftMatchesQuery, matchedSpelling } from '@/lib/liftNames';
import styles from './CatalogTagPicker.module.css';

interface Props {
  id?: string;
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
  /**
   * What the search offers; defaults to the catalog's lift names. A value outside it (a
   * legacy free-text muscle tag, say) still shows as a chip and can be removed.
   */
  options?: readonly string[];
  placeholder?: string;
  /** What a search that finds nothing says, before the quoted search. */
  noMatchText?: string;
}

const CATALOG_NAMES = LIFT_CATALOG.map((l) => l.name);
// How long typing must pause before the no-match line fills in (#2506).
const MESSAGE_DELAY_MS = 500;

export default function CatalogTagPicker({
  id,
  value,
  onChange,
  disabled,
  options = CATALOG_NAMES,
  placeholder = 'Search lifts…',
  noMatchText = 'No lift in the catalog matches',
}: Props) {
  const [query, setQuery] = useState('');
  // The option the arrow keys have marked, which Enter adds; -1 for none (#2506).
  const [active, setActive] = useState(-1);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const ids = useId();
  const listboxId = `${ids}-list`;

  const typed = query.trim();
  // Any spelling of a lift matches, so "RDL" finds Romanian Deadlift, as the workout's lift
  // picker does (#2137, #2506). A muscle has no other spelling, so it matches by name.
  const matching = typed === '' ? [] : options.filter((name) => liftMatchesQuery(name, typed));
  const filtered = matching.filter((name) => !value.includes(name));
  const open = filtered.length > 0;
  // A search that finds nothing says so, rather than showing nothing (#2506).
  const message =
    typed === '' || open ? ''
    : matching.length > 0 ? `Everything matching “${typed}” is already added.`
    : `${noMatchText} “${typed}”.`;
  // The line fills in once typing pauses, so a screen reader reads it once, not once per key; it
  // clears at once when the search is emptied or matches again.
  const [shown, setShown] = useState('');
  useEffect(() => {
    if (message === '') {
      setShown('');
      return;
    }
    const timer = setTimeout(() => setShown(message), MESSAGE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [message]);

  useEffect(() => {
    function handleMouseDown(e: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setQuery('');
        setActive(-1);
      }
    }
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, []);

  // The list scrolls past a few options, so keep the marked one in view.
  useEffect(() => {
    if (open && active >= 0) document.getElementById(`${ids}-opt-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active, ids]);

  function select(name: string) {
    onChange([...value, name]);
    setQuery('');
    setActive(-1);
  }

  function remove(name: string) {
    onChange(value.filter((v) => v !== name));
  }

  // The combobox pattern: the arrow keys move through the matches, Enter adds the marked one
  // and Escape clears the search (https://www.w3.org/WAI/ARIA/apg/patterns/combobox/).
  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && open) {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i === -1 ? (step === 1 ? 0 : filtered.length - 1) : (i + step + filtered.length) % filtered.length));
    } else if (e.key === 'Enter' && open && filtered[active] !== undefined) {
      e.preventDefault();
      select(filtered[active]);
    } else if (e.key === 'Escape') {
      setQuery('');
      setActive(-1);
    }
  }

  // A match through another spelling shows it, so the lifter sees why it's offered (#2164).
  function optionText(name: string): string {
    const spelling = matchedSpelling(name, typed);
    return spelling ? `${name} (${spelling})` : name;
  }

  return (
    <div ref={wrapperRef} className={styles.wrapper}>
      <div className={styles.chipList}>
        {value.map((name) => (
          <span key={name} className={styles.chip}>
            {name}
            <button
              type="button"
              className={styles.chipRemove}
              aria-label={`Remove ${name}`}
              onClick={() => remove(name)}
              disabled={disabled}
            >
              ×
            </button>
          </span>
        ))}
        <input
          id={id}
          className={styles.textInput}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(-1);
          }}
          onKeyDown={handleKeyDown}
          placeholder={value.length === 0 ? placeholder : ''}
          disabled={disabled}
          autoComplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-activedescendant={open && active >= 0 ? `${ids}-opt-${active}` : undefined}
        />
      </div>
      {/* Stays mounted, so the message is read out when it fills in. */}
      <p className={shown ? styles.noMatch : styles.srOnly} aria-live="polite">
        {shown}
      </p>
      {open && (
        <ul id={listboxId} className={styles.dropdown} role="listbox">
          {filtered.map((name, i) => (
            <li
              key={name}
              id={`${ids}-opt-${i}`}
              className={i === active ? `${styles.option} ${styles.optionActive}` : styles.option}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault(); // keep focus in the search, so it isn't lost when the option goes
                select(name);
              }}
            >
              {optionText(name)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
