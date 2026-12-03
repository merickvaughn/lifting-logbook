'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ApiClientError } from '@lifting-logbook/api-client';
import { LIFT_CATALOG, lookupLift, maxComplexRounds } from '@lifting-logbook/core';
import { COMPLEX_LIMITS } from '@lifting-logbook/types';
import type {
  BarbellComplexResponse,
  ComplexComponent,
  ComplexComponentResponse,
  ComplexInterval,
} from '@lifting-logbook/types';
import { describeInterval } from '@/lib/workoutPlan';
import { createBarbellComplex, deleteBarbellComplex, updateBarbellComplex } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import styles from './ComplexesEditor.module.css';

/** A custom lift as the editor offers it: stored by id, shown by name. */
export interface ComplexLiftOption {
  id: string;
  name: string;
}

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

/** The field a refusal is about, so it can be marked invalid and point at the message. */
type Field = 'name' | `lift-${number}` | `reps-${number}` | keyof ComplexInterval | 'trainingMax';

/** The highest training max the API takes, in lbs, as for a lift's. */
const MAX_TRAINING_MAX = 10000;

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
  if (typedMax !== '' && (!Number.isFinite(maxValue) || maxValue <= 0 || maxValue > MAX_TRAINING_MAX)) {
    return { message: `Training max must be a number above 0, up to ${MAX_TRAINING_MAX}.`, field: 'trainingMax' };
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
 * asks, to the name when the form opens, and back to **New complex** when the form closes or a
 * complex is deleted.
 */
export default function ComplexesEditor({
  initialComplexes,
  customLifts,
}: {
  initialComplexes: BarbellComplexResponse[];
  customLifts: ComplexLiftOption[];
}) {
  const [complexes, setComplexes] = useState(initialComplexes);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: Field } | null>(null);
  // Where focus goes once the next render has put the target on the page.
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null);
  const errorId = useId();
  const hintId = useId();

  useEffect(() => {
    if (focusTarget === null) return;
    const targets = root.current?.querySelectorAll<HTMLElement>('[data-focus]') ?? [];
    Array.from(targets).find((el) => el.dataset.focus === focusTarget)?.focus();
    setFocusTarget(null);
  }, [focusTarget]);

  const options = [
    ...LIFT_CATALOG.map((l) => ({ value: l.name as string, label: l.name as string })),
    ...customLifts.map((l) => ({ value: l.id, label: l.name })),
  ];
  /** A stored lift that is no longer a lift: its custom lift was deleted. */
  const isStale = (lift: string) => {
    const { builtIn, custom } = lookupLift(lift, customLifts);
    return builtIn === undefined && custom === undefined;
  };

  function edit(next: Draft | null) {
    setDraft(next);
    setConfirmingDelete(null);
    setError(null);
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
    } catch (err) {
      logClientError(draft.id === null ? 'createBarbellComplex' : 'updateBarbellComplex', err, {
        ...(draft.id !== null && { complexId: draft.id }),
      });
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
      setFocusTarget('new');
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
        <p>No complexes yet.</p>
      : <ul aria-label="Your complexes" className={styles.list}>
          {complexes.map((c) => (
            <li key={c.id} className={styles.item}>
              <span className={styles.summary}>
                <strong>{c.name}</strong> <span>{describe(c.components)}</span>
                {c.interval != null && <span> · {describeInterval(c.interval)}</span>}
                {c.trainingMax != null && <span> · training max {c.trainingMax} lbs</span>}
              </span>
              <span className={styles.actions}>
                <button type="button" className={styles.button} disabled={busy} onClick={() => open(draftOf(c))}>
                  Edit {c.name}
                </button>
                {confirmingDelete === c.id ?
                  <>
                    <span>Programs that plan it will show it as deleted.</span>
                    <button
                      type="button"
                      className={styles.button}
                      data-focus="confirm"
                      disabled={busy}
                      onClick={() => remove(c)}
                    >
                      Yes, delete {c.name}
                    </button>
                    <button
                      type="button"
                      className={styles.button}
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
                    className={styles.button}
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
          className={styles.button}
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
                <select
                  aria-label={`Lift ${i + 1}`}
                  data-focus={`lift-${i}`}
                  value={c.lift}
                  onChange={(e) => setComponent(i, { lift: e.target.value })}
                  {...invalidProps(`lift-${i}`)}
                >
                  <option value="" disabled>
                    Choose a lift…
                  </option>
                  {/* A stored lift not offered (a deleted custom lift, another spelling) is kept. */}
                  {c.lift !== '' && !options.some((o) => o.value === c.lift) && (
                    <option value={c.lift}>{isStale(c.lift) ? `${c.name} (no longer a lift)` : c.name}</option>
                  )}
                  {options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>{' '}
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
                  className={styles.button}
                  aria-label={`Remove lift ${i + 1}`}
                  disabled={draft.components.length <= COMPLEX_LIMITS.MIN_COMPONENTS}
                  onClick={() => edit({ ...draft, components: draft.components.filter((_, j) => j !== i) })}
                >
                  Remove
                </button>
              </li>
            ))}
          </ol>
          <div className={styles.row}>
            <button
              type="button"
              className={styles.button}
              disabled={draft.components.length >= COMPLEX_LIMITS.MAX_COMPONENTS}
              onClick={() =>
                edit({ ...draft, components: [...draft.components, { lift: '', name: '', reps: '5' }] })
              }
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
            <button type="submit" className={styles.primary} disabled={busy}>
              {busy ? 'Saving…' : 'Save complex'}
            </button>
            <button type="button" className={styles.button} disabled={busy} onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      }

      {error && (
        <p id={errorId} role="alert">
          {error.message}
        </p>
      )}
    </section>
  );
}
