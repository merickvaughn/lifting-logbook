'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ApiClientError } from '@lifting-logbook/api-client';
import { maxComplexRounds } from '@lifting-logbook/core';
import { COMPLEX_LIMITS } from '@lifting-logbook/types/values';
import type {
  BarbellComplexResponse,
  ComplexComponent,
  ComplexComponentResponse,
  ComplexInterval,
} from '@lifting-logbook/types';
import { describeInterval } from '@lifting-logbook/view-models';
import { createBarbellComplex, deleteBarbellComplex, updateBarbellComplex } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import buttons from '@/components/button.module.css';
import MoreDetail from '@/components/MoreDetail';
import styles from './GroupsEditor.module.css';
import LiftSelect, { type CustomLiftOption } from './LiftSelect';

/** The complex being written: a new one, or an existing one by id. */
interface Draft {
  id: string | null;
  name: string;
  /** `lift` as stored: a catalog lift's name or a custom lift's id. `name` is what the API showed. */
  components: { lift: string; name: string; reps: string }[];
  /** Whether it is timed as intervals (#1556), and the timing as typed. */
  timed: boolean;
  timing: Record<keyof ComplexInterval, string>;
  /** Whether the saved complex has timing: a save that leaves an untimed one untimed sends none. */
  wasTimed: boolean;
  /** Its own training max in lbs as typed (#1571); empty for none. */
  trainingMax: string;
  /** Whether the saved complex has its own max: a save that leaves none sends none. */
  hadMax: boolean;
}

/** What a complex without timing offers when timing is turned on. */
const DEFAULT_TIMING: Draft['timing'] = { workSeconds: '60', restSeconds: '30', rounds: '5' };

const EMPTY_DRAFT: Draft = {
  id: null,
  name: '',
  components: [
    { lift: '', name: '', reps: '5' },
    { lift: '', name: '', reps: '5' },
  ],
  timed: false,
  timing: DEFAULT_TIMING,
  wasTimed: false,
  trainingMax: '',
  hadMax: false,
};

/** The draft of a saved complex. */
function draftOf(c: BarbellComplexResponse): Draft {
  return {
    id: c.id,
    name: c.name,
    components: c.components.map((x) => ({ lift: x.lift, name: x.name, reps: String(x.reps) })),
    // `!= null`: an API from before #1556 sends no `interval`.
    timed: c.interval != null,
    timing:
      c.interval != null ?
        {
          workSeconds: String(c.interval.workSeconds),
          restSeconds: String(c.interval.restSeconds),
          rounds: String(c.interval.rounds),
        }
      : DEFAULT_TIMING,
    wasTimed: c.interval != null,
    // `!= null`: an API from before #1571 sends no `trainingMax`.
    trainingMax: c.trainingMax != null ? String(c.trainingMax) : '',
    hadMax: c.trainingMax != null,
  };
}

/**
 * A new complex's draft from a built-in one (#2088): its lifts and reps, under the first of
 * "<name> (copy)", "<name> (copy 2)", … that none of the lifter's complexes has, ignoring case as
 * the API does when it refuses a taken name.
 */
function copyDraftOf(builtIn: BarbellComplexResponse, own: readonly BarbellComplexResponse[]): Draft {
  const taken = new Set(own.map((c) => c.name.toLowerCase()));
  let name = `${builtIn.name} (copy)`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${builtIn.name} (copy ${n})`;
  return { ...EMPTY_DRAFT, name, components: draftOf(builtIn).components };
}

/** The field a refusal is about, so it can be marked invalid and point at the message. */
type Field = 'name' | `lift-${number}` | `reps-${number}` | keyof ComplexInterval | 'trainingMax';

/**
 * Each timing field's label and upper bound for a complex of `lifts` lifts. Each round takes a set
 * number per lift, so more lifts leave room for fewer rounds (`maxComplexRounds`).
 */
const TIMING_FIELDS: { field: keyof ComplexInterval; label: string; max: (lifts: number) => number }[] = [
  { field: 'workSeconds', label: 'Work (seconds)', max: () => COMPLEX_LIMITS.MAX_INTERVAL_SECONDS },
  { field: 'restSeconds', label: 'Rest (seconds)', max: () => COMPLEX_LIMITS.MAX_INTERVAL_SECONDS },
  {
    field: 'rounds',
    label: 'Rounds, at most',
    max: (lifts) => Math.min(COMPLEX_LIMITS.MAX_ROUNDS, maxComplexRounds(lifts)),
  },
];

function describe(components: readonly ComplexComponentResponse[]): string {
  return components.map((c) => `${c.name} × ${c.reps}`).join(' → ');
}

type ComplexRequest = {
  name: string;
  components: ComplexComponent[];
  interval?: ComplexInterval | null;
  trainingMax?: number | null;
};

/** The draft as a request, or what to fix and where. */
function toRequest(draft: Draft): ComplexRequest | { message: string; field: Field } {
  const name = draft.name.trim();
  if (name === '') return { message: 'Give the complex a name.', field: 'name' };
  const components: ComplexComponent[] = [];
  for (const [i, c] of draft.components.entries()) {
    if (c.lift === '') return { message: `Choose lift ${i + 1}.`, field: `lift-${i}` };
    const reps = Number(c.reps);
    if (!Number.isInteger(reps) || reps < 1 || reps > COMPLEX_LIMITS.MAX_REPS) {
      return {
        message: `Reps for lift ${i + 1} must be a whole number from 1 to ${COMPLEX_LIMITS.MAX_REPS}.`,
        field: `reps-${i}`,
      };
    }
    components.push({ lift: c.lift, reps });
  }
  // Only clearing a max sends `null`, so a complex without one saves as it did before #1571.
  const typedMax = draft.trainingMax.trim();
  const maxValue = Number(typedMax);
  if (typedMax !== '' && (!Number.isFinite(maxValue) || maxValue <= 0 || maxValue > COMPLEX_LIMITS.MAX_TRAINING_MAX)) {
    return { message: `Training max must be a number above 0, up to ${COMPLEX_LIMITS.MAX_TRAINING_MAX}.`, field: 'trainingMax' };
  }
  const withMax: ComplexRequest =
    typedMax !== '' ? { name, components, trainingMax: maxValue }
    : draft.hadMax ? { name, components, trainingMax: null }
    : { name, components };
  // Only clearing timing sends `null`, so an untimed complex saves as it did before #1556.
  if (!draft.timed) return draft.wasTimed ? { ...withMax, interval: null } : withMax;
  const interval: ComplexInterval = { workSeconds: 0, restSeconds: 0, rounds: 0 };
  for (const { field, label, max: maxFor } of TIMING_FIELDS) {
    const max = maxFor(components.length);
    const value = Number(draft.timing[field]);
    if (draft.timing[field].trim() === '' || !Number.isInteger(value) || value < 1 || value > max) {
      return { message: `${label} must be a whole number from 1 to ${max}.`, field };
    }
    interval[field] = value;
  }
  return { ...withMax, interval };
}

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
    edit({ ...draft, components: [...draft.components, { lift: '', name: '', reps: '5' }] });
    setFocusTarget(`lift-${draft.components.length}`);
  }

  /** Props tying a field to the message about it. */
  const invalidProps = (field: Field) =>
    error?.field === field ? { 'aria-invalid': true as const, 'aria-describedby': errorId } : {};

  async function save() {
    if (!draft) return;
    const body = toRequest(draft);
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
      if (draft.id !== null && err instanceof ApiClientError && err.status === 404) {
        // Deleted elsewhere, such as another tab: a retry can't succeed, so it leaves the list.
        const gone = draft.id;
        setComplexes((list) => list.filter((c) => c.id !== gone));
        close();
        setError({ message: 'That complex was deleted elsewhere, so it wasn’t saved.' });
        return;
      }
      setError({
        message:
          err instanceof ApiClientError && err.status === 400 ? err.message : 'Couldn’t save the complex. Try again.',
      });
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
      {/* One sentence here, the rest a tap away, so the list isn't pushed down on a phone (#2096). */}
      <p>A complex is a run of lifts done back to back with one bar, such as a Bear.</p>
      <MoreDetail topic="complexes">
        <p>
          Add one to a program day from the Programs editor; it is planned from the lowest training
          max among its lifts, or from a training max you give the complex itself.
        </p>
      </MoreDetail>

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
                <button type="button" className={buttons.button} disabled={busy} onClick={() => open(draftOf(c))}>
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
          onClick={() => open(EMPTY_DRAFT)}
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
              aria-describedby={`${hintId} ${hintId}-more`}
              {...invalidProps('trainingMax')}
            />
          </label>
          {/* The field is described by both sentences; only the second waits behind the control (#2096). */}
          <div className={styles.hint}>
            <p id={hintId} className={styles.hint}>
              Left empty, the complex is planned from the lowest training max among its lifts.
            </p>
            <MoreDetail topic="the training max">
              <p id={`${hintId}-more`}>A program row’s percentages apply to whichever it uses.</p>
            </MoreDetail>
          </div>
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
          <p>These come with the app and can’t be changed; copy one to change it.</p>
          <MoreDetail topic="built-in complexes">
            <p>
              They are there for the programs that plan them, and are planned from the lowest training
              max among their lifts. A copy is saved as a complex of your own.
            </p>
          </MoreDetail>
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
                    onClick={() => open(copyDraftOf(c, complexes))}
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
