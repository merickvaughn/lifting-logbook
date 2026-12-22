'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  macrocycleLengthStepWeeks,
  programLengthWeeks,
  withMacrocycleLength,
} from '@lifting-logbook/core';
import type {
  ChangeMacrocycleLengthResponse,
  LiftingProgramSpecResponse,
  LoggedPastEndChoice,
  MacrocycleLengthScheduleChange,
} from '@lifting-logbook/types';
import { ApiClientError } from '@lifting-logbook/api-client';
import { changeMacrocycleLength } from '@/lib/client-api';
import { formatDay } from '@/lib/formatSchedule';
import { logClientError } from '@/lib/log-client-error';
import { writeFailureMessage } from '@/lib/macrocycleUrl';
import MacrocycleLengthField, { lengthText, parseLength } from '../MacrocycleLengthField';
import form from '../NextMacrocycleForm.module.css';
import styles from './EndMacrocycle.module.css';

interface Props {
  program: string;
  macrocycleNum: number;
  /** The program's own spec, before any length chosen for this macrocycle. */
  spec: LiftingProgramSpecResponse[];
  /** The length chosen for this macrocycle, if one was (#2675). */
  lengthWeeks: number | undefined;
  /** The last workout's date (YYYY-MM-DD) as the dashboard dates it. */
  lastDate: string | null;
  /** Whether a schedule is saved, so dates follow training days and the schedule choice applies. */
  scheduled: boolean;
  /** The lifter's local date (YYYY-MM-DD), from which Redistribute re-dates. */
  today: string;
}

/** How long after the last key press a length is checked. */
const PREVIEW_DELAY_MS = 300;

/** A refused save that means what is logged past the end changed since the check. */
const STALE_CHECK_CODES: ReadonlySet<string> = new Set(['length-plan-changed', 'logged-past-end', 'logged-past-end-no-room']);

/**
 * The dashboard's Change length (#2726): the wizard's Length field for the macrocycle in
 * progress, beside its way to the next macrocycle. Each valid length is checked with a dry run,
 * which gives the new last workout day and, when the shorter run would leave logged workouts past
 * its end, what the lifter can do about them. The lifter also chooses how the schedule follows.
 */
export default function ChangeMacrocycleLength({
  program,
  macrocycleNum,
  spec,
  lengthWeeks,
  lastDate,
  scheduled,
  today,
}: Props) {
  const router = useRouter();
  const ids = useId();
  const stepWeeks = macrocycleLengthStepWeeks(program, spec);
  const currentWeeks = programLengthWeeks(program, withMacrocycleLength(spec, lengthWeeks));
  const initialValue = stepWeeks > 0 && currentWeeks % stepWeeks === 0 ? String(currentWeeks / stepWeeks) : '';

  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(initialValue);
  const [schedule, setSchedule] = useState<MacrocycleLengthScheduleChange>('extend');
  // The choice holds only for the workouts it was made about, so a new length asks again.
  const [loggedChoice, setLoggedChoice] = useState<{ forPastEnd: string; value: LoggedPastEndChoice } | null>(null);
  const [preview, setPreview] = useState<{ key: string; data: ChangeMacrocycleLengthResponse } | null>(null);
  // A failed check, kept with the length and schedule it was for, as the preview is.
  const [previewFailed, setPreviewFailed] = useState<{ key: string; message: string } | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const parsed = parseLength(value, stepWeeks);
  const weeks = parsed.weeks;
  const changed = weeks !== null && weeks !== currentWeeks;
  const key = `${weeks}:${schedule}`;
  const current = preview?.key === key ? preview.data : null;
  const failed = previewFailed?.key === key ? previewFailed.message : null;

  // Checks each valid, changed length once the lifter stops typing. A check the lifter has typed
  // past is aborted, so it doesn't keep running on the server.
  useEffect(() => {
    if (!open || !changed || weeks === null) return;
    let cancelled = false;
    const controller = new AbortController();
    const checked = `${weeks}:${schedule}`;
    const timer = setTimeout(() => {
      changeMacrocycleLength(
        program,
        macrocycleNum,
        { lengthWeeks: weeks, schedule, today, dryRun: true },
        controller.signal,
      ).then(
        (data) => {
          if (cancelled) return;
          setPreview({ key: checked, data });
          setPreviewFailed(null);
        },
        (err: unknown) => {
          // An aborted check was cancelled first, so its rejection isn't reported.
          if (cancelled) return;
          logClientError('changeMacrocycleLength', err, { program, macrocycleNum, dryRun: true });
          setPreviewFailed({ key: checked, message: writeFailureMessage(err, 'The change couldn’t be checked.') });
        },
      );
    }, PREVIEW_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, changed, weeks, schedule, program, macrocycleNum, today, previewAttempt]);

  // Opening moves focus to the form's heading; closing puts it back on the button.
  const heading = useRef<HTMLHeadingElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) heading.current?.focus();
    else if (wasOpen.current) openButton.current?.focus();
    wasOpen.current = open;
  }, [open]);

  function close() {
    setOpen(false);
    setSchedule('extend');
    setLoggedChoice(null);
    setPreview(null);
    setPreviewFailed(null);
    setSaveError(null);
  }

  const pastEnd = current?.loggedPastEnd ?? [];
  const shortest = current?.shortestHoldingWeeks ?? null;
  const needsChoice = pastEnd.length > 0;
  const pastEndKey = pastEnd.join(',');
  // A Move chosen for a length with room doesn't carry over to one without.
  const choice =
    needsChoice &&
    loggedChoice?.forPastEnd === pastEndKey &&
    (loggedChoice.value !== 'move' || current?.canMove === true)
      ? loggedChoice.value
      : null;
  const choose = (value: LoggedPastEndChoice) => setLoggedChoice({ forPastEnd: pastEndKey, value });
  const ready = changed && current !== null && !parsed.invalid && (!needsChoice || choice !== null) && !saving;
  // Why Save can't be pressed yet, said beside it rather than left to a dimmed button.
  const blocker = parsed.invalid
    ? 'Fix the length to save.'
    : !changed
      ? 'Enter a different length to save.'
      : failed && !current
        ? 'The change has to be checked before it can be saved.'
        : !current
          ? 'Checking the change…'
          : needsChoice && choice === null
            ? 'Choose what happens to the logged workouts to save.'
            : null;

  async function save() {
    if (!ready || weeks === null) return;
    setSaving(true);
    setSaveError(null);
    try {
      const result = await changeMacrocycleLength(program, macrocycleNum, {
        lengthWeeks: weeks,
        schedule,
        today,
        ...(choice && { loggedPastEnd: choice }),
        // What the lifter saw, so a workout logged since is a refusal rather than a silent move.
        expectedLoggedPastEnd: pastEnd,
      });
      // The card's own line gives the new last workout once the page reloads, so this says only
      // what changed, and can't disagree with it.
      setSaved(`Saved: Macrocycle ${macrocycleNum} now runs ${lengthText(result.lengthWeeks, stepWeeks)}.`);
      close();
      router.refresh();
    } catch (err) {
      logClientError('changeMacrocycleLength', err, { program, macrocycleNum });
      setSaveError(writeFailureMessage(err, 'The length couldn’t be changed. Nothing was changed; try again.'));
      // The check is out of date when what is logged past the end changed: check again, so the form
      // asks about the workouts the save would really keep or move.
      if (err instanceof ApiClientError && err.code !== undefined && STALE_CHECK_CODES.has(err.code)) {
        setPreview(null);
        setPreviewAttempt((n) => n + 1);
      }
    } finally {
      setSaving(false);
    }
  }

  if (stepWeeks <= 0) return null;

  if (!open) {
    return (
      <section className={styles.card} aria-labelledby={`${ids}-heading`}>
        <h2 id={`${ids}-heading`} className={styles.heading}>
          Length
        </h2>
        <p className={styles.text}>
          Macrocycle {macrocycleNum} runs {lengthText(currentWeeks, stepWeeks)}
          {lastDate ? `, last workout ${formatDay(lastDate)}` : ''}.
        </p>
        <p className={styles.text} role="status">
          {saved}
        </p>
        <button
          ref={openButton}
          type="button"
          className={styles.secondary}
          onClick={() => {
            // From the length it runs now, which a save and the page's refresh may have changed.
            setValue(initialValue);
            setSaved(null);
            setOpen(true);
          }}
        >
          Change length…
        </button>
      </section>
    );
  }

  const lengthening = weeks !== null && weeks > currentWeeks;
  const hint =
    weeks === null
      ? null
      : !changed
        ? `${weeks} week${weeks === 1 ? '' : 's'} (the length it runs now)`
        : current
          ? `${weeks} weeks, last workout ${current.lastDate ? formatDay(current.lastDate) : 'not dated'}${
              // A moved workout keeps the day it was logged, so the scheduled last day may change.
              choice === 'move' ? ' as scheduled, before the logged workouts move' : ''
            }`
          : failed
            ? `${weeks} weeks`
            : `${weeks} weeks, checking the last workout…`;
  const lastLogged = pastEnd.length === 1 ? `Workout ${pastEnd[0]} is` : `Workouts ${pastEnd.join(', ')} are`;

  return (
    <section className={styles.card} aria-labelledby={`${ids}-heading`}>
      <h2 id={`${ids}-heading`} className={styles.heading} ref={heading} tabIndex={-1}>
        Change the length of Macrocycle {macrocycleNum}
      </h2>
      <p className={styles.text}>
        It runs {lengthText(currentWeeks, stepWeeks)} now. Lengthen or shorten it; workouts you’ve logged stay
        logged.{scheduled ? ' You’ll choose how your schedule follows.' : ''}
      </p>
      <MacrocycleLengthField id={`${ids}-length`} stepWeeks={stepWeeks} value={value} onChange={setValue} hint={hint} />
      {failed && changed && (
        <span className={form.errorInline} role="alert">
          {failed}{' '}
          <button type="button" className={form.linkButton} onClick={() => setPreviewAttempt((n) => n + 1)}>
            Try again
          </button>
        </span>
      )}

      {changed && scheduled && (
        <fieldset className={form.fieldset}>
          <legend className={form.legend}>How should the schedule change?</legend>
          <label className={form.choice}>
            <input
              type="radio"
              name={`${ids}-schedule`}
              checked={schedule === 'extend'}
              onChange={() => setSchedule('extend')}
            />
            {lengthening ? 'Extend the end' : 'Trim the end'}
          </label>
          <span className={form.hint}>
            {lengthening
              ? 'Every workout keeps its date. The added weeks follow your last workout on your training days.'
              : 'Every workout keeps its date. Workouts you haven’t logged past the new end are dropped.'}
          </span>
          <label className={form.choice}>
            <input
              type="radio"
              name={`${ids}-schedule`}
              checked={schedule === 'redistribute'}
              onChange={() => setSchedule('redistribute')}
            />
            Redistribute
          </label>
          <span className={form.hint}>
            Every workout you haven’t logged gets a new date, from today, across the new length. Dates you
            changed by hand are kept.
          </span>
        </fieldset>
      )}

      {needsChoice && current && (
        <fieldset className={form.fieldset}>
          <legend className={form.legend}>
            {lastLogged} logged past week {weeks}
          </legend>
          <label className={form.choice}>
            <input
              type="radio"
              name={`${ids}-logged`}
              checked={choice === 'keep'}
              onChange={() => choose('keep')}
            />
            Keep as extra
          </label>
          <span className={form.hint}>
            {pastEnd.length === 1 ? 'It stays' : 'They stay'} logged, listed under the schedule, and no longer
            count toward the program’s weeks.
          </span>
          <label className={form.choice}>
            <input
              type="radio"
              name={`${ids}-logged`}
              checked={choice === 'move'}
              disabled={!current.canMove}
              aria-describedby={`${ids}-move-hint`}
              onChange={() => choose('move')}
            />
            Move onto the last scheduled days
          </label>
          <span id={`${ids}-move-hint`} className={form.hint}>
            {current.canMove
              ? `The sets move onto the last ${pastEnd.length === 1 ? 'day' : `${pastEnd.length} days`} you haven’t logged, keeping the day they were logged. This can’t be undone by changing the length back.`
              : 'The shorter macrocycle has too few days you haven’t logged to move them onto.'}
          </span>
          {shortest !== null && (
            <button type="button" className={styles.secondary} onClick={() => setValue(String(shortest / stepWeeks))}>
              Shorten less: {lengthText(shortest, stepWeeks)}, through week {shortest}
            </button>
          )}
        </fieldset>
      )}

      {saveError && (
        <p className={form.error} role="alert">
          {saveError}
        </p>
      )}
      {blocker && !saving && (
        <p id={`${ids}-blocker`} className={styles.text}>
          {blocker}
        </p>
      )}
      <div className={form.actions}>
        <button
          type="button"
          className={styles.primary}
          onClick={() => void save()}
          disabled={!ready}
          aria-describedby={blocker && !saving ? `${ids}-blocker` : undefined}
        >
          {saving ? 'Saving…' : 'Save length'}
        </button>
        <button type="button" className={styles.secondary} onClick={close} disabled={saving}>
          Cancel
        </button>
      </div>
    </section>
  );
}
