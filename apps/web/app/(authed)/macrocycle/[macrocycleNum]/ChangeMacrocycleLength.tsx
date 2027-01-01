'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { macrocycleLengthStepWeeks } from '@lifting-logbook/core';
import type {
  ChangeMacrocycleLengthResponse,
  LiftingProgramSpecResponse,
  LoggedPastEndChoice,
  MacrocycleLengthScheduleChange,
} from '@lifting-logbook/types';
import {
  LENGTH_CHECK_DELAY_MS,
  LENGTH_CHECK_FAILED,
  LENGTH_SAVE_FAILED,
  LENGTH_STALE_CHECK_CODES,
  currentLengthWeeks,
  heldLoggedChoice,
  lengthChangeIntro,
  lengthFieldValue,
  lengthHint,
  lengthSaveBlocker,
  lengthSavedText,
  lengthSummary,
  loggedPastEndTexts,
  parseLength,
  pastEndKey,
  scheduleChoiceTexts,
  shortenLessText,
  type LoggedChoice,
} from '@lifting-logbook/view-models';
import { ApiClientError } from '@lifting-logbook/api-client';
import { changeMacrocycleLength } from '@/lib/client-api';
import { formatDay } from '@/lib/formatSchedule';
import { logClientError } from '@/lib/log-client-error';
import { writeFailureMessage } from '@/lib/macrocycleUrl';
import MacrocycleLengthField from '../MacrocycleLengthField';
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

/**
 * The dashboard's Change length (#2726): the wizard's Length field for the macrocycle in
 * progress, beside its way to the next macrocycle. Each valid length is checked with a dry run,
 * which gives the new last workout day and, when the shorter run would leave logged workouts past
 * its end, what the lifter can do about them. The lifter also chooses how the schedule follows.
 * What it says and when Save can be pressed are shared with the phone (`macrocycleLength` in
 * view-models, #3449).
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
  const currentWeeks = currentLengthWeeks(program, spec, lengthWeeks);
  const initialValue = lengthFieldValue(currentWeeks, stepWeeks);

  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(initialValue);
  const [schedule, setSchedule] = useState<MacrocycleLengthScheduleChange>('extend');
  // The choice holds only for the workouts it was made about, so a new length asks again.
  const [loggedChoice, setLoggedChoice] = useState<LoggedChoice | null>(null);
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
          setPreviewFailed({ key: checked, message: writeFailureMessage(err, LENGTH_CHECK_FAILED) });
        },
      );
    }, LENGTH_CHECK_DELAY_MS);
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
  const choice = heldLoggedChoice(current, loggedChoice);
  const choose = (value: LoggedPastEndChoice) => setLoggedChoice({ forPastEnd: pastEndKey(pastEnd), value });
  const ready = changed && current !== null && !parsed.invalid && (!needsChoice || choice !== null) && !saving;
  // Why Save can't be pressed yet, said beside it rather than left to a dimmed button.
  const blocker = lengthSaveBlocker({
    invalid: parsed.invalid,
    changed,
    checked: current !== null,
    checkFailed: failed !== null,
    needsChoice,
    choice,
  });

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
      setSaved(lengthSavedText(macrocycleNum, result.lengthWeeks, stepWeeks));
      close();
      router.refresh();
    } catch (err) {
      logClientError('changeMacrocycleLength', err, { program, macrocycleNum });
      setSaveError(writeFailureMessage(err, LENGTH_SAVE_FAILED));
      // The check is out of date when what is logged past the end changed: check again, so the form
      // asks about the workouts the save would really keep or move.
      if (err instanceof ApiClientError && err.code !== undefined && LENGTH_STALE_CHECK_CODES.has(err.code)) {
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
        <p className={styles.text}>{lengthSummary(macrocycleNum, currentWeeks, stepWeeks, lastDate, formatDay)}</p>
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

  const scheduleTexts = scheduleChoiceTexts(weeks !== null && weeks > currentWeeks);
  const hint = lengthHint(weeks, { changed, check: current, checkFailed: failed !== null, choice }, formatDay);
  const loggedTexts = current && weeks !== null && needsChoice ? loggedPastEndTexts(pastEnd, weeks, current.canMove) : null;

  return (
    <section className={styles.card} aria-labelledby={`${ids}-heading`}>
      <h2 id={`${ids}-heading`} className={styles.heading} ref={heading} tabIndex={-1}>
        Change the length of Macrocycle {macrocycleNum}
      </h2>
      <p className={styles.text}>{lengthChangeIntro(currentWeeks, stepWeeks, scheduled)}</p>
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
          <legend className={form.legend}>{scheduleTexts.legend}</legend>
          <label className={form.choice}>
            <input
              type="radio"
              name={`${ids}-schedule`}
              checked={schedule === 'extend'}
              onChange={() => setSchedule('extend')}
            />
            {scheduleTexts.extend.label}
          </label>
          <span className={form.hint}>{scheduleTexts.extend.hint}</span>
          <label className={form.choice}>
            <input
              type="radio"
              name={`${ids}-schedule`}
              checked={schedule === 'redistribute'}
              onChange={() => setSchedule('redistribute')}
            />
            {scheduleTexts.redistribute.label}
          </label>
          <span className={form.hint}>{scheduleTexts.redistribute.hint}</span>
        </fieldset>
      )}

      {loggedTexts && current && (
        <fieldset className={form.fieldset}>
          <legend className={form.legend}>{loggedTexts.legend}</legend>
          <label className={form.choice}>
            <input
              type="radio"
              name={`${ids}-logged`}
              checked={choice === 'keep'}
              onChange={() => choose('keep')}
            />
            {loggedTexts.keep.label}
          </label>
          <span className={form.hint}>{loggedTexts.keep.hint}</span>
          <label className={form.choice}>
            <input
              type="radio"
              name={`${ids}-logged`}
              checked={choice === 'move'}
              disabled={!current.canMove}
              aria-describedby={`${ids}-move-hint`}
              onChange={() => choose('move')}
            />
            {loggedTexts.move.label}
          </label>
          <span id={`${ids}-move-hint`} className={form.hint}>
            {loggedTexts.move.hint}
          </span>
          {shortest !== null && (
            <button type="button" className={styles.secondary} onClick={() => setValue(String(shortest / stepWeeks))}>
              {shortenLessText(shortest, stepWeeks)}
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
