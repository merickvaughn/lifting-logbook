'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { COMPLEX_LIMITS } from '@lifting-logbook/types/values';
import type { BarbellComplexResponse } from '@lifting-logbook/types';
import {
  COMPLEX_TIMING_FIELDS as TIMING_FIELDS,
  EMPTY_COMPLEX_DRAFT,
  NEW_COMPLEX_COMPONENT,
  complexDraftOf,
  complexRequestOf,
  copyComplexDraftOf,
  describeComplexComponents as describe,
  describeInterval,
  groupSaveError,
  type ComplexDraft as Draft,
  type ComplexField as Field,
} from '@lifting-logbook/view-models/groupsEditor';
import { createBarbellComplex, deleteBarbellComplex, updateBarbellComplex } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import buttons from '@/components/button.module.css';
import styles from './GroupsEditor.module.css';
import LiftSelect, { type CustomLiftOption } from './LiftSelect';

/**
 * Create, edit and delete barbell complexes (#1495): a named sequence of lifts done back to back
 * with one bar. A program row can then plan a complex like a lift.
 *
 * Focus is moved by hand wherever a control it was on goes away: to the confirm button when Delete
 * asks, to the name when the form opens, to the lift beside one removed and to one added, and back
 * to **New complex** when the form closes or a complex is deleted.
 */
export default function ComplexesEditor({
  initialComplexes,
  customLifts,
}: {
  initialComplexes: BarbellComplexResponse[];
  customLifts: CustomLiftOption[];
}) {
  // Built-in complexes (#1818) come with the app and can't be changed, so they are listed apart
  // from the lifter's own and never edited here.
  const builtIns = initialComplexes.filter((c) => c.builtIn);
  const [complexes, setComplexes] = useState(() => initialComplexes.filter((c) => !c.builtIn));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: Field } | null>(null);
  // Where focus goes once the next render has put the target on the page.
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  // What the last save or delete did, announced as other Settings editors do.
  const [status, setStatus] = useState('');
  const root = useRef<HTMLElement>(null);
  const errorId = useId();
  const hintId = useId();

  useEffect(() => {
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
  }

  function close() {
    edit(null);
    setFocusTarget('new');
  }

  function open(next: Draft) {
    edit(next);
    setFocusTarget('name');
  }

  function setComponent(index: number, patch: Partial<Draft['components'][number]>) {
    if (!draft) return;
    edit({ ...draft, components: draft.components.map((c, i) => (i === index ? { ...c, ...patch } : c)) });
  }

  /** Removes lift `index`; focus goes to the lift now in its place, or the last one. */
  function removeComponent(index: number) {
    if (!draft) return;
    const components = draft.components.filter((_, j) => j !== index);
    edit({ ...draft, components });
    setFocusTarget(`lift-${Math.min(index, components.length - 1)}`);
  }

  /** Adds an unchosen lift at the end, and focuses it. */
  function addComponent() {
    if (!draft) return;
    edit({ ...draft, components: [...draft.components, NEW_COMPLEX_COMPONENT] });
    setFocusTarget(`lift-${draft.components.length}`);
  }

  /** Props tying a field to the message about it. */
  const invalidProps = (field: Field) =>
    error?.field === field ? { 'aria-invalid': true as const, 'aria-describedby': errorId } : {};

  async function save() {
    if (!draft) return;
    const body = complexRequestOf(draft);
    if ('message' in body) {
      setError(body);
      setFocusTarget(body.field);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = draft.id === null ? await createBarbellComplex(body) : await updateBarbellComplex(draft.id, body);
      if (!result.ok) {
        setError({ message: result.conflictMessage, field: 'name' });
        setFocusTarget('name');
        return;
      }
      const saved = result.data;
      setComplexes((list) =>
        draft.id === null ? [...list, saved] : list.map((c) => (c.id === saved.id ? saved : c)),
      );
      close();
      setStatus(`Saved ${saved.name}.`);
    } catch (err) {
      logClientError(draft.id === null ? 'createBarbellComplex' : 'updateBarbellComplex', err, {
        ...(draft.id !== null && { complexId: draft.id }),
      });
      const { message, gone } = groupSaveError(err, 'complex', draft.id !== null);
      if (gone) {
        // Deleted elsewhere, such as another tab: a retry can't succeed, so it leaves the list.
        const id = draft.id;
        setComplexes((list) => list.filter((c) => c.id !== id));
        close();
      }
      setError({ message });
    } finally {
      setBusy(false);
    }
  }

  async function remove(complex: BarbellComplexResponse) {
    setBusy(true);
    setError(null);
    try {
      await deleteBarbellComplex(complex.id);
      setComplexes((list) => list.filter((c) => c.id !== complex.id));
      setConfirmingDelete(null);
      setStatus(`Deleted ${complex.name}.`);
      // The form can't stay open on a complex that no longer exists. New complex is only there while
      // the form is closed, so with another complex's form open, focus goes back to that form.
      const formStays = draft !== null && draft.id !== complex.id;
      if (!formStays) setDraft(null);
      setFocusTarget(formStays ? 'name' : 'new');
    } catch (err) {
      logClientError('deleteBarbellComplex', err, { complexId: complex.id });
      setError({ message: 'Couldn’t delete the complex. Try again.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section ref={root}>
      <h2>Complexes</h2>
      <p>
        A complex is a run of lifts done back to back with one bar, such as a Bear. Add one to a
        program day from the Programs editor; it is planned from the lowest training max among its
        lifts, or from a training max you give the complex itself.
      </p>

      {complexes.length === 0 ?
        <p>No complexes of your own yet.</p>
      : <ul aria-label="Your complexes" className={styles.list}>
          {complexes.map((c) => (
            <li key={c.id} className={styles.item}>
              <span className={styles.summary}>
                <strong>{c.name}</strong> <span>{describe(c.components)}</span>
                {c.interval != null && <span> · {describeInterval(c.interval)}</span>}
                {c.trainingMax != null && <span> · training max {c.trainingMax} lbs</span>}
              </span>
              <span className={styles.actions}>
                <button type="button" className={buttons.button} disabled={busy} onClick={() => open(complexDraftOf(c))}>
                  Edit {c.name}
                </button>
                {confirmingDelete === c.id ?
                  <>
                    <span>Programs that plan it will show it as deleted.</span>
                    <button
                      type="button"
                      className={buttons.button}
                      data-focus="confirm"
                      disabled={busy}
                      onClick={() => remove(c)}
                    >
                      Yes, delete {c.name}
                    </button>
                    <button
                      type="button"
                      className={buttons.button}
                      disabled={busy}
                      onClick={() => {
                        setConfirmingDelete(null);
                        setFocusTarget(`delete-${c.id}`);
                      }}
                    >
                      Keep it
                    </button>
                  </>
                : <button
                    type="button"
                    className={buttons.button}
                    data-focus={`delete-${c.id}`}
                    disabled={busy}
                    onClick={() => {
                      setConfirmingDelete(c.id);
                      setError(null);
                      setFocusTarget('confirm');
                    }}
                  >
                    Delete {c.name}
                  </button>
                }
              </span>
            </li>
          ))}
        </ul>
      }

      {draft === null ?
        <button
          type="button"
          className={buttons.button}
          data-focus="new"
          disabled={busy}
          onClick={() => open(EMPTY_COMPLEX_DRAFT)}
        >
          New complex
        </button>
      : <form
          className={styles.form}
          aria-label={draft.id === null ? 'New complex' : 'Edit complex'}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label htmlFor="complex-name">Complex name</label>
          <input
            id="complex-name"
            data-focus="name"
            value={draft.name}
            maxLength={COMPLEX_LIMITS.MAX_NAME_LENGTH}
            onChange={(e) => edit({ ...draft, name: e.target.value })}
            {...invalidProps('name')}
          />
          <ol className={styles.components}>
            {draft.components.map((c, i) => (
              <li key={i} className={styles.row}>
                <LiftSelect
                  label={`Lift ${i + 1}`}
                  focusKey={`lift-${i}`}
                  value={c.lift}
                  storedName={c.name}
                  customLifts={customLifts}
                  onChange={(lift) => setComponent(i, { lift })}
                  {...invalidProps(`lift-${i}`)}
                />{' '}
                <input
                  type="number"
                  className={styles.number}
                  min={1}
                  max={COMPLEX_LIMITS.MAX_REPS}
                  step={1}
                  aria-label={`Reps ${i + 1}`}
                  data-focus={`reps-${i}`}
                  value={c.reps}
                  onChange={(e) => setComponent(i, { reps: e.target.value })}
                  {...invalidProps(`reps-${i}`)}
                />{' '}
                <button
                  type="button"
                  className={buttons.button}
                  aria-label={`Remove lift ${i + 1}`}
                  disabled={draft.components.length <= COMPLEX_LIMITS.MIN_COMPONENTS}
                  onClick={() => removeComponent(i)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ol>
          <div className={styles.row}>
            <button
              type="button"
              className={buttons.button}
              disabled={draft.components.length >= COMPLEX_LIMITS.MAX_COMPONENTS}
              onClick={addComponent}
            >
              Add lift
            </button>
          </div>
          <label className={styles.row}>
            Training max (lbs), optional{' '}
            <input
              type="number"
              className={styles.number}
              inputMode="decimal"
              min={0}
              step="any"
              data-focus="trainingMax"
              value={draft.trainingMax}
              onChange={(e) => edit({ ...draft, trainingMax: e.target.value })}
              aria-describedby={hintId}
              {...invalidProps('trainingMax')}
            />
          </label>
          <p id={hintId} className={styles.hint}>
            Left empty, the complex is planned from the lowest training max among its lifts. A
            program row’s percentages apply to whichever it uses.
          </p>
          <fieldset className={styles.timing}>
            <legend>Interval timing</legend>
            <label>
              <input
                type="checkbox"
                checked={draft.timed}
                onChange={(e) => edit({ ...draft, timed: e.target.checked })}
              />{' '}
              Time each round, with rest between
            </label>
            {draft.timed &&
              TIMING_FIELDS.map(({ field, label, max }) => (
                <label key={field}>
                  {label}{' '}
                  <input
                    type="number"
                    className={styles.number}
                    min={1}
                    max={max(draft.components.length)}
                    step={1}
                    data-focus={field}
                    value={draft.timing[field]}
                    onChange={(e) => edit({ ...draft, timing: { ...draft.timing, [field]: e.target.value } })}
                    {...invalidProps(field)}
                  />
                </label>
              ))}
          </fieldset>
          <div className={styles.row}>
            <button type="submit" className={buttons.primary} disabled={busy}>
              {busy ? 'Saving…' : 'Save complex'}
            </button>
            <button type="button" className={buttons.button} disabled={busy} onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      }

      {builtIns.length > 0 && (
        <>
          <h3 className={styles.builtInHeading}>Built-in complexes</h3>
          <p>
            These come with the app, for the programs that plan them, and are planned from the lowest
            training max among their lifts. They can&apos;t be changed: to change one, copy it and save
            the copy as a complex of your own.
          </p>
          <ul aria-label="Built-in complexes" className={styles.list}>
            {builtIns.map((c) => (
              <li key={c.id} className={styles.item}>
                <span className={styles.summary}>
                  <strong>{c.name}</strong> <span>{describe(c.components)}</span>
                </span>
                <span className={styles.actions}>
                  <button
                    type="button"
                    className={buttons.button}
                    disabled={busy}
                    onClick={() => open(copyComplexDraftOf(c, complexes))}
                  >
                    Copy {c.name}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      <p role="status">{status}</p>
      {error && (
        <p id={errorId} role="alert">
          {error.message}
        </p>
      )}
    </section>
  );
}
