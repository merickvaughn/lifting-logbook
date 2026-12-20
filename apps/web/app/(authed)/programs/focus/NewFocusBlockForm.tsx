'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { defaultFocusPool } from '@lifting-logbook/core';
import { shortDate } from '@lifting-logbook/view-models';
import type { EquipmentItem, FocusTarget } from '@lifting-logbook/types';
import { Select } from '@/components/form/Select';
import { focusTargetOptions } from '@/lib/focusDisplay';
import { AreaDot } from './FocusBlockCard';
import styles from './focus.module.css';

/** A start date offered by name, such as the next macrocycle's. */
export interface FocusStartOption {
  label: string;
  /** ISO date, from today on. */
  date: string;
}

/** The choice that shows the date field, beside the named ones. */
const ANOTHER_DATE = 'another-date';

/**
 * A new focus block: the area, its default pool and a start date, filled in and not saved. The
 * block runs a month from its start on its own calendar. Only Save creates it, and the parent does
 * the saving. Shared by Programs → Focus, for an area a physique finding named (#2276, proposal
 * section 5), and the form that starts the next macrocycle (#2318).
 */
export default function NewFocusBlockForm({
  area,
  today,
  owned,
  starts,
  startsNote,
  intro,
  headingLevel: Heading = 'h2',
  focusOnOpen = false,
  disabled,
  checking,
  holdCancel = false,
  failure,
  onArea,
  onSave,
  onCancel,
}: {
  area: FocusTarget;
  today: string;
  /** The lifter's equipment, which the pool is picked from (#2289); undefined with no saved list. */
  owned: readonly EquipmentItem[] | undefined;
  /** The named starts, the first one chosen to begin with. */
  starts: readonly [FocusStartOption, ...FocusStartOption[]];
  /** Said after the named starts, such as why one isn't offered. */
  startsNote?: string;
  /** Where the filled-in choices came from. */
  intro: string;
  headingLevel?: 'h2' | 'h3' | 'h4';
  /** Move focus to the heading on mount, for a form that replaces the button that opened it. */
  focusOnOpen?: boolean;
  /** Holds Save, and the area with it so a failed save's message names the area that was tried. */
  disabled: boolean;
  /** The last Save failed, and the blocks are being re-read to see whether it was stored. */
  checking: boolean;
  /** Holds Cancel too, where closing the form would hide how a running save went. */
  holdCancel?: boolean;
  /**
   * What to say when the last Save wasn't confirmed, given the start it tried, which says where a
   * stored block would be listed. Null when it didn't fail. The choices stay as they were.
   */
  failure: ((triedStart: string) => string) | null;
  onArea: (area: FocusTarget) => void;
  onSave: (area: FocusTarget, start: string) => void;
  onCancel: () => void;
}) {
  const [choice, setChoice] = useState<string>(starts[0].label);
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [triedStart, setTriedStart] = useState(today);
  const heading = useRef<HTMLHeadingElement>(null);
  const name = useId();
  const errorId = useId();
  const pool = defaultFocusPool(area, owned);

  useEffect(() => {
    if (focusOnOpen) heading.current?.focus();
  }, [focusOnOpen]);

  function save() {
    // `aria-disabled` keeps focus on Save while it runs, and leaves the press to be ignored here (#2518).
    if (disabled) return;
    const start = starts.find((option) => option.label === choice)?.date ?? date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || start < today) {
      setError('Choose a start date from today on.');
      return;
    }
    setTriedStart(start);
    onSave(area, start);
  }

  const option = (value: string, label: string) => (
    <label key={value} className={styles.draftOption}>
      <input
        type="radio"
        name={name}
        value={value}
        checked={choice === value}
        onChange={() => {
          setChoice(value);
          setError(null);
        }}
      />
      {label}
    </label>
  );

  return (
    <section className={styles.prompt} aria-labelledby={`${name}-heading`}>
      <Heading
        id={`${name}-heading`}
        className={styles.promptTitle}
        ref={heading}
        tabIndex={focusOnOpen ? -1 : undefined}
      >
        <AreaDot area={area} />
        New {area} focus block
      </Heading>
      <p className={styles.promptBody}>{intro}</p>
      <div className={styles.row}>
        <Select<FocusTarget>
          label="Area or quality"
          value={area}
          options={focusTargetOptions()}
          disabled={disabled}
          onChange={onArea}
        />
      </div>
      <fieldset className={styles.draftStart}>
        <legend>Starts</legend>
        {starts.map((start) => option(start.label, `${start.label}, ${shortDate(start.date)}`))}
        {startsNote && <p className={styles.muted}>{startsNote}</p>}
        {option(ANOTHER_DATE, 'Another date')}
        {choice === ANOTHER_DATE && (
          <label className={styles.draftOption}>
            Start date
            <input
              type="date"
              className="focus-ring"
              value={date}
              min={today}
              aria-invalid={error !== null}
              aria-describedby={error ? errorId : undefined}
              onChange={(e) => {
                setDate(e.target.value);
                setError(null);
              }}
            />
          </label>
        )}
      </fieldset>
      <p className={styles.promptBody}>
        Runs a month from its start, on a calendar of its own. Lifts:{' '}
        {pool.length > 0 ? pool.map((entry) => entry.lift).join(', ') : 'none yet; add them once it is saved'}.
        {owned !== undefined && ' Picked from the lifts your equipment allows.'}
      </p>
      {error && (
        <p id={errorId} role="alert" className={styles.alert}>
          {error}
        </p>
      )}
      <div role="status">
        {checking && <p className={styles.promptBody}>Checking whether the {area} focus block was saved…</p>}
      </div>
      {failure && (
        <p role="alert" className={styles.alert}>
          {failure(triedStart)}
        </p>
      )}
      <div className={styles.row}>
        <button type="button" className={`${styles.btn} ${styles.btnPrimary} focus-ring`} aria-disabled={disabled || undefined} onClick={save}>
          Save focus block
        </button>
        <button type="button" className={`${styles.btn} ${styles.btnGhost} focus-ring`} disabled={holdCancel} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </section>
  );
}
