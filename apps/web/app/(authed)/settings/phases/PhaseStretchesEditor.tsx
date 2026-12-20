'use client';

import Link from 'next/link';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ApiClientError } from '@lifting-logbook/api-client';
import { rangeLabel } from '@lifting-logbook/core';
import type { CreateFocusBlockRequest, FocusBlockResponse, PhaseSetting, PhaseStretchResponse } from '@lifting-logbook/types';
import { leftoverFocusBlocks, phaseFocusBlock, phaseQuality } from '@lifting-logbook/view-models';
import { localToday } from '@/lib/calendarDay';
import {
  createPhaseStretch,
  deletePhaseStretch,
  fetchFocusBlocks,
  fetchPhaseStretches,
  updatePhaseStretch,
} from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import {
  DIET_PHASE_LABELS,
  PHASE_SETTING_LABELS,
  TRAINING_PHASE_LABELS,
  endedStretch,
  stretchInTheWay,
  stretchLabel,
} from '@/lib/phases';
import { formatDay, isIsoDay } from '@/lib/supplementHistory';
import { withTimeout } from '@/lib/with-timeout';
import buttons from '@/components/button.module.css';
import styles from '../groups/GroupsEditor.module.css';
import PhaseFocusOffer from './PhaseFocusOffer';
import own from './Phases.module.css';

const LABELS: Record<PhaseSetting, Record<string, string>> = {
  diet: DIET_PHASE_LABELS,
  training: TRAINING_PHASE_LABELS,
};

/** The stretch being written: a new one, or an existing one by id. Dates are `YYYY-MM-DD` or ''. */
interface Draft {
  id: string | null;
  phase: string;
  startDate: string;
  endDate: string;
}

type Field = 'phase' | 'start' | 'end';

/**
 * How long a saved or deleted phase waits for the focus blocks. They only add an offer or a note, so
 * a slow read is given up, and the Focus page still makes the offer.
 */
const BLOCKS_TIMEOUT_MS = 3_000;

/** Newest first, as the page lists them. */
const newestFirst = (list: PhaseStretchResponse[]) =>
  [...list].sort((a, b) => (a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : 0));

const span = (s: Pick<PhaseStretchResponse, 'startDate' | 'endDate'>) =>
  s.endDate === null ? `${formatDay(s.startDate)} onward` : `${formatDay(s.startDate)} to ${formatDay(s.endDate)}`;

/**
 * One setting's stretches on Settings → Phases (#1563): list them newest first, add, edit and
 * delete. The API decides, and another tab may have changed what it holds, so after an add or a
 * refusal the page reads the list back: an add may have ended an open stretch the day before
 * (#1562), and a refusal names the stretch in the way as the list writes it, or shows the API's
 * own message when the list can't be read or doesn't explain it.
 *
 * Focus moves as in the Settings → Groups editors: to the phase when the form opens, to the
 * confirm button when Delete asks, and back to **Add** when the form closes or a stretch is deleted.
 * A saved training phase that suggests a focus block (#2478) takes it to that offer instead.
 */
export default function PhaseStretchesEditor({
  setting,
  initialStretches,
}: {
  setting: PhaseSetting;
  initialStretches: PhaseStretchResponse[];
}) {
  const [stretches, setStretches] = useState(() => newestFirst(initialStretches));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: Field } | null>(null);
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  /** The focus block the phase just saved suggests, until it is answered. */
  const [offer, setOffer] = useState<{ stretch: PhaseStretchResponse; block: CreateFocusBlockRequest } | null>(null);
  /** The focus block the status line names, to link to. */
  const [linkedBlock, setLinkedBlock] = useState<{ id: string; text: string } | null>(null);
  const root = useRef<HTMLElement>(null);
  const ids = useId();
  const errorId = `${ids}-error`;
  const labels = LABELS[setting];
  const heading = PHASE_SETTING_LABELS[setting];
  const noun = heading.toLowerCase();
  const name = (s: Pick<PhaseStretchResponse, 'phase'>) => stretchLabel({ setting, phase: s.phase });

  // With the commit that shows the target, so focus is never left on a form that has gone.
  useLayoutEffect(() => {
    if (focusTarget === null) return;
    const targets = root.current?.querySelectorAll<HTMLElement>('[data-focus]') ?? [];
    Array.from(targets).find((el) => el.dataset.focus === focusTarget)?.focus();
    setFocusTarget(null);
  }, [focusTarget]);

  function edit(next: Draft | null) {
    setDraft(next);
    setConfirmingDelete(null);
    setError(null);
    setStatus('');
    setOffer(null);
    setLinkedBlock(null);
  }

  function close() {
    edit(null);
    setFocusTarget('add');
  }

  function open(next: Draft) {
    edit(next);
    setFocusTarget('phase');
  }

  const invalidProps = (field: Field) =>
    error?.field === field ? { 'aria-invalid': true as const, 'aria-describedby': errorId } : {};

  /** What to fix and where, or nothing. Overlap is left to the API. */
  function problem(d: Draft): { message: string; field: Field } | undefined {
    if (d.phase === '') return { message: `Choose a ${noun}.`, field: 'phase' };
    if (!isIsoDay(d.startDate)) return { message: 'Enter the date it started.', field: 'start' };
    if (d.endDate !== '' && !isIsoDay(d.endDate)) return { message: 'Enter a whole end date, or leave it blank.', field: 'end' };
    if (d.endDate !== '' && d.endDate < d.startDate) return { message: 'The end date can’t be before the start date.', field: 'end' };
    return undefined;
  }

  /** This setting's stretches as stored now, newest first, or `null` when they can't be read. */
  async function reread(): Promise<PhaseStretchResponse[] | null> {
    try {
      return newestFirst((await fetchPhaseStretches()).filter((s) => s.setting === setting));
    } catch (err) {
      logClientError('fetchPhaseStretches', err, { setting });
      return null;
    }
  }

  /** The lifter's focus blocks, or `null` when they can't be read: nothing is then said about them. */
  function readBlocks(stretchId: string, today: string): Promise<FocusBlockResponse[] | null> {
    const failed = (err: unknown) => {
      logClientError('fetchFocusBlocks', err, { stretchId });
      return null;
    };
    // fallback-covered-by: apps/web/app/(authed)/settings/phases/PhaseStretchesEditor.test.tsx
    return withTimeout(fetchFocusBlocks(today).catch(failed), BLOCKS_TIMEOUT_MS, null, () =>
      failed(new Error(`No answer in ${BLOCKS_TIMEOUT_MS} ms`)),
    );
  }

  /** Adds the focus blocks a changed, ended or deleted phase leaves planned, if any, to what was done. */
  function report(done: string, left: FocusBlockResponse[]) {
    const [first] = left;
    if (!first) {
      setStatus(done);
      setLinkedBlock(null);
      return;
    }
    // They are all for the one quality the phase worked on.
    const ranges = left.map(rangeLabel);
    setStatus(
      left.length === 1 ?
        `${done} Your ${first.area} focus block, ${ranges[0]}, is still planned.`
      : `${done} Your ${first.area} focus blocks, ${ranges.join(' and ')}, are still planned.`,
    );
    setLinkedBlock({ id: first.id, text: left.length === 1 ? 'See it on Focus work' : 'See them on Focus work' });
  }

  async function save() {
    if (!draft) return;
    const wrong = problem(draft);
    if (wrong) {
      setError(wrong);
      setFocusTarget(wrong.field);
      return;
    }
    const endDate = draft.endDate === '' ? null : draft.endDate;
    const body = { phase: draft.phase, startDate: draft.startDate, endDate };
    setBusy(true);
    setError(null);
    try {
      const result =
        draft.id === null ? await createPhaseStretch({ setting, ...body }) : await updatePhaseStretch(draft.id, body);
      if (!result.ok) {
        // This page's list may be out of date (another tab), so name the stretch in the way only
        // from the list as stored now, the way the list writes it. Without a fresh list, the API's
        // own message stands.
        const fresh = await reread();
        if (fresh) setStretches(fresh);
        const inTheWay = fresh && stretchInTheWay(fresh, setting, body, draft.id ?? undefined);
        const apiMessage = /[.!?]$/.test(result.conflictMessage) ? result.conflictMessage : `${result.conflictMessage}.`;
        setError({
          message: `${
            inTheWay ? `This overlaps ${name(inTheWay)}, ${span(inTheWay)}.` : apiMessage
          } Change the dates, or edit that one first.`,
          field: 'start',
        });
        setFocusTarget('start');
        return;
      }
      const saved = result.data;
      // Adding may have ended an open stretch (#1562), and the response names only the new one,
      // so read the list back rather than guess from this page's copy.
      const today = localToday();
      // The phase this save may have changed: the one edited, or the open one an add may have ended.
      const touched = (s: PhaseStretchResponse) => (draft.id === null ? s.endDate === null : s.id === draft.id);
      // Most saved phases have nothing to do with focus blocks, so they need no read.
      const needsBlocks = phaseQuality(saved) !== null || stretches.some((s) => touched(s) && phaseQuality(s) !== null);
      const [fresh, blocks] = await Promise.all([
        draft.id === null ? reread() : null,
        needsBlocks ? readBlocks(saved.id, today) : null,
      ]);
      const ended = fresh && endedStretch(stretches, fresh, saved);
      const block = blocks && phaseFocusBlock(saved, blocks, today);
      const now = fresh ?? newestFirst([...stretches.filter((s) => s.id !== saved.id), saved]);
      const before = stretches.find((s) => s.id === (ended ? ended.id : draft.id));
      setStretches(now);
      close();
      if (block) {
        setOffer({ stretch: saved, block });
        setFocusTarget('offer');
      }
      report(
        ended ? `Saved ${name(saved)}, ${span(saved)}. ${name(ended)} now ends ${formatDay(ended.endDate)}.`
        : draft.id === null && !fresh ? `Saved ${name(saved)}, ${span(saved)}. Reload to see any phase it ended.`
        : `Saved ${name(saved)}, ${span(saved)}.`,
        before && blocks ? leftoverFocusBlocks(before, now, blocks, today) : [],
      );
    } catch (err) {
      logClientError(draft.id === null ? 'createPhaseStretch' : 'updatePhaseStretch', err, {
        setting,
        ...(draft.id !== null && { stretchId: draft.id }),
      });
      if (draft.id !== null && err instanceof ApiClientError && err.status === 404) {
        // Deleted elsewhere, such as another tab: a retry can't succeed, so it leaves the list.
        const gone = draft.id;
        setStretches((list) => list.filter((s) => s.id !== gone));
        close();
        setError({ message: `That ${noun} was deleted elsewhere, so it wasn’t saved.` });
        return;
      }
      setError({
        message: err instanceof ApiClientError && err.status === 400 ? err.message : `Couldn’t save the ${noun}. Try again.`,
      });
    } finally {
      setBusy(false);
    }
  }

  async function remove(stretch: PhaseStretchResponse) {
    setBusy(true);
    setError(null);
    try {
      await deletePhaseStretch(stretch.id);
      const today = localToday();
      const blocks = phaseQuality(stretch) && (await readBlocks(stretch.id, today));
      const now = stretches.filter((s) => s.id !== stretch.id);
      setStretches(now);
      setConfirmingDelete(null);
      setOffer(null);
      report(
        `Deleted ${name(stretch)}, ${span(stretch)}.`,
        blocks ? leftoverFocusBlocks(stretch, now, blocks, today) : [],
      );
      const formStays = draft !== null && draft.id !== stretch.id;
      if (!formStays) setDraft(null);
      setFocusTarget(formStays ? 'phase' : 'add');
    } catch (err) {
      logClientError('deletePhaseStretch', err, { setting, stretchId: stretch.id });
      setError({ message: `Couldn’t delete the ${noun}. Try again.` });
    } finally {
      setBusy(false);
    }
  }

  // In the form while it's open, beside the buttons that caused it; below the list otherwise.
  const errorMessage = error && (
    <p id={errorId} role="alert" className={own.error}>
      {error.message}
    </p>
  );

  return (
    <section ref={root} className={own.section}>
      <h2>{heading}</h2>

      {stretches.length === 0 ?
        <p>No {noun}s yet.</p>
      : <ul aria-label={`Your ${noun}s`} className={styles.list}>
          {stretches.map((s) => {
            const label = `${name(s)}, ${span(s)}`;
            return (
              <li key={s.id} className={styles.item}>
                <span className={styles.summary}>
                  <strong>{name(s)}</strong> <span>{span(s)}</span>
                </span>
                <span className={styles.actions}>
                  <button
                    type="button"
                    className={buttons.button}
                    disabled={busy}
                    aria-label={`Edit ${label}`}
                    onClick={() =>
                      open({ id: s.id, phase: s.phase, startDate: s.startDate, endDate: s.endDate ?? '' })
                    }
                  >
                    Edit
                  </button>
                  {confirmingDelete === s.id ?
                    <>
                      <button
                        type="button"
                        className={buttons.button}
                        data-focus="confirm"
                        disabled={busy}
                        aria-label={`Yes, delete ${label}`}
                        onClick={() => remove(s)}
                      >
                        Yes, delete
                      </button>
                      <button
                        type="button"
                        className={buttons.button}
                        disabled={busy}
                        onClick={() => {
                          setConfirmingDelete(null);
                          setFocusTarget(`delete-${s.id}`);
                        }}
                      >
                        Keep it
                      </button>
                    </>
                  : <button
                      type="button"
                      className={buttons.button}
                      data-focus={`delete-${s.id}`}
                      disabled={busy}
                      aria-label={`Delete ${label}`}
                      onClick={() => {
                        setConfirmingDelete(s.id);
                        setError(null);
                        setFocusTarget('confirm');
                      }}
                    >
                      Delete
                    </button>
                  }
                </span>
              </li>
            );
          })}
        </ul>
      }

      {draft === null ?
        <button
          type="button"
          className={buttons.button}
          data-focus="add"
          disabled={busy}
          onClick={() => open({ id: null, phase: '', startDate: '', endDate: '' })}
        >
          Add {noun}
        </button>
      : <form
          className={styles.form}
          aria-label={draft.id === null ? `New ${noun}` : `Edit ${noun}`}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label htmlFor={`${ids}-phase`}>{heading}</label>
          <select
            id={`${ids}-phase`}
            data-focus="phase"
            value={draft.phase}
            onChange={(e) => edit({ ...draft, phase: e.target.value })}
            {...invalidProps('phase')}
          >
            <option value="">Choose…</option>
            {Object.entries(labels).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
          <label htmlFor={`${ids}-start`}>Start date</label>
          <input
            id={`${ids}-start`}
            type="date"
            data-focus="start"
            value={draft.startDate}
            onChange={(e) => edit({ ...draft, startDate: e.target.value })}
            {...invalidProps('start')}
          />
          <label htmlFor={`${ids}-end`}>End date (leave blank if it’s still going)</label>
          <input
            id={`${ids}-end`}
            type="date"
            data-focus="end"
            value={draft.endDate}
            onChange={(e) => edit({ ...draft, endDate: e.target.value })}
            {...invalidProps('end')}
          />
          {draft.id === null && (
            <p className={styles.hint}>
              If a {noun} with no end date started earlier, this one ends it the day before. Any other
              overlap isn’t allowed.
            </p>
          )}
          {errorMessage}
          <div className={styles.row}>
            <button type="submit" className={buttons.primary} disabled={busy}>
              {busy ? 'Saving…' : `Save ${noun}`}
            </button>
            <button type="button" className={buttons.button} disabled={busy} onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      }

      <p role="status">{status}</p>
      {linkedBlock && (
        <p className={own.blockLink}>
          <Link href={`/programs/focus?block=${encodeURIComponent(linkedBlock.id)}`}>{linkedBlock.text}</Link>
        </p>
      )}
      {offer && (
        <PhaseFocusOffer
          key={offer.stretch.id}
          {...offer}
          disabled={busy}
          onBusy={setBusy}
          onAdded={(created) => {
            close();
            setStatus(`Added the ${created.area} focus block, ${rangeLabel(created)}.`);
            setLinkedBlock({ id: created.id, text: 'See it on Focus work' });
          }}
          onDecline={close}
        />
      )}
      {draft === null && errorMessage}
    </section>
  );
}
