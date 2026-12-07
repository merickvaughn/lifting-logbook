'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ApiClientError } from '@lifting-logbook/api-client';
import { GROUP_KIND_LABELS, LIFT_CATALOG, groupKindOf, lookupLift, savedGroupLiftsProblem } from '@lifting-logbook/core';
import { SAVED_GROUP_LIMITS } from '@lifting-logbook/types';
import type { SavedGroupResponse } from '@lifting-logbook/types';
import { createSavedGroup, deleteSavedGroup, updateSavedGroup } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import buttons from '@/components/button.module.css';
import type { ComplexLiftOption } from './ComplexesEditor';
import styles from './ComplexesEditor.module.css';

/** The group being written: a new one, or an existing one by id. */
interface Draft {
  id: string | null;
  name: string;
  /** `lift` as stored: a catalog lift's name or a custom lift's id. `name` is what the API showed. */
  lifts: { lift: string; name: string }[];
}

const EMPTY_DRAFT: Draft = {
  id: null,
  name: '',
  lifts: [
    { lift: '', name: '' },
    { lift: '', name: '' },
  ],
};

const draftOf = (g: SavedGroupResponse): Draft => ({ id: g.id, name: g.name, lifts: g.lifts.map((l) => ({ ...l })) });

/** "Superset" for two lifts, "Circuit" for three or more. */
const kindOf = (lifts: number): string => GROUP_KIND_LABELS[groupKindOf(lifts)];

/** The field a refusal is about, so it can be marked invalid and point at the message. */
type Field = 'name' | `lift-${number}`;

/**
 * Create, edit and delete saved groups (#1742): a superset or circuit saved by name, beside the
 * lifter's complexes. Unlike a complex, each lift keeps its own weight.
 *
 * Focus moves as in {@link ComplexesEditor}: to the name when the form opens, to the confirm button
 * when Delete asks, and back to **New group** when the form closes or a group is deleted.
 */
export default function SavedGroupsEditor({
  initialGroups,
  customLifts,
}: {
  initialGroups: SavedGroupResponse[];
  customLifts: ComplexLiftOption[];
}) {
  const [groups, setGroups] = useState(initialGroups);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: Field } | null>(null);
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null);
  const errorId = useId();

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

  function setLift(index: number, lift: string) {
    if (!draft) return;
    edit({ ...draft, lifts: draft.lifts.map((l, i) => (i === index ? { ...l, lift } : l)) });
  }

  const invalidProps = (field: Field) =>
    error?.field === field ? { 'aria-invalid': true as const, 'aria-describedby': errorId } : {};

  /** The draft as a request, or what to fix and where. The lift check is the API's and the import's. */
  function toRequest(d: Draft): { name: string; lifts: string[] } | { message: string; field?: Field } {
    const name = d.name.trim();
    if (name === '') return { message: 'Give the group a name.', field: 'name' };
    const unchosen = d.lifts.findIndex((l) => l.lift === '');
    if (unchosen !== -1) return { message: `Choose lift ${unchosen + 1}.`, field: `lift-${unchosen}` };
    const lifts = d.lifts.map((l) => l.lift);
    const label = (lift: string) => options.find((o) => o.value === lift)?.label ?? d.lifts.find((l) => l.lift === lift)?.name ?? lift;
    const problem = savedGroupLiftsProblem(lifts, label);
    if (problem === undefined) return { name, lifts };
    const repeat = lifts.findIndex((lift, i) => lifts.indexOf(lift) !== i);
    return repeat === -1 ? { message: problem } : { message: problem, field: `lift-${repeat}` };
  }

  async function save() {
    if (!draft) return;
    const body = toRequest(draft);
    if ('message' in body) {
      setError(body);
      if (body.field) setFocusTarget(body.field);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = draft.id === null ? await createSavedGroup(body) : await updateSavedGroup(draft.id, body);
      if (!result.ok) {
        setError({ message: result.conflictMessage, field: 'name' });
        setFocusTarget('name');
        return;
      }
      const saved = result.data;
      setGroups((list) => (draft.id === null ? [...list, saved] : list.map((g) => (g.id === saved.id ? saved : g))));
      close();
    } catch (err) {
      logClientError(draft.id === null ? 'createSavedGroup' : 'updateSavedGroup', err, {
        ...(draft.id !== null && { groupId: draft.id }),
      });
      setError({
        message: err instanceof ApiClientError && err.status === 400 ? err.message : 'Couldn’t save the group. Try again.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function remove(group: SavedGroupResponse) {
    setBusy(true);
    setError(null);
    try {
      await deleteSavedGroup(group.id);
      setGroups((list) => list.filter((g) => g.id !== group.id));
      setConfirmingDelete(null);
      setFocusTarget('new');
    } catch (err) {
      logClientError('deleteSavedGroup', err, { groupId: group.id });
      setError({ message: 'Couldn’t delete the group. Try again.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section ref={root}>
      <h2>Supersets and circuits</h2>
      <p>
        Save lifts you do in turn, round by round: two make a superset, three or more a circuit.
        Each lift keeps its own weight.
      </p>

      {groups.length === 0 ?
        <p>No saved groups yet.</p>
      : <ul aria-label="Your saved groups" className={styles.list}>
          {groups.map((g) => (
            <li key={g.id} className={styles.item}>
              <span className={styles.summary}>
                <strong>{g.name}</strong> <span>{kindOf(g.lifts.length)}: {g.lifts.map((l) => l.name).join(', ')}</span>
              </span>
              <span className={styles.actions}>
                <button type="button" className={buttons.button} disabled={busy} onClick={() => open(draftOf(g))}>
                  Edit {g.name}
                </button>
                {confirmingDelete === g.id ?
                  <>
                    <button
                      type="button"
                      className={buttons.button}
                      data-focus="confirm"
                      disabled={busy}
                      onClick={() => remove(g)}
                    >
                      Yes, delete {g.name}
                    </button>
                    <button
                      type="button"
                      className={buttons.button}
                      disabled={busy}
                      onClick={() => {
                        setConfirmingDelete(null);
                        setFocusTarget(`delete-${g.id}`);
                      }}
                    >
                      Keep it
                    </button>
                  </>
                : <button
                    type="button"
                    className={buttons.button}
                    data-focus={`delete-${g.id}`}
                    disabled={busy}
                    onClick={() => {
                      setConfirmingDelete(g.id);
                      setError(null);
                      setFocusTarget('confirm');
                    }}
                  >
                    Delete {g.name}
                  </button>
                }
              </span>
            </li>
          ))}
        </ul>
      }

      {draft === null ?
        <button type="button" className={buttons.button} data-focus="new" disabled={busy} onClick={() => open(EMPTY_DRAFT)}>
          New group
        </button>
      : <form
          className={styles.form}
          aria-label={draft.id === null ? 'New group' : 'Edit group'}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label htmlFor="group-name">Group name</label>
          <input
            id="group-name"
            data-focus="name"
            value={draft.name}
            maxLength={SAVED_GROUP_LIMITS.MAX_NAME_LENGTH}
            onChange={(e) => edit({ ...draft, name: e.target.value })}
            {...invalidProps('name')}
          />
          <p className={styles.hint}>{kindOf(draft.lifts.length)}</p>
          <ol className={styles.components}>
            {draft.lifts.map((l, i) => (
              <li key={i} className={styles.row}>
                <select
                  aria-label={`Group lift ${i + 1}`}
                  data-focus={`lift-${i}`}
                  value={l.lift}
                  onChange={(e) => setLift(i, e.target.value)}
                  {...invalidProps(`lift-${i}`)}
                >
                  <option value="" disabled>
                    Choose a lift…
                  </option>
                  {/* A stored lift not offered (a deleted custom lift, another spelling) is kept. */}
                  {l.lift !== '' && !options.some((o) => o.value === l.lift) && (
                    <option value={l.lift}>{isStale(l.lift) ? `${l.name} (no longer a lift)` : l.name}</option>
                  )}
                  {options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>{' '}
                <button
                  type="button"
                  className={buttons.button}
                  aria-label={`Remove group lift ${i + 1}`}
                  disabled={draft.lifts.length <= SAVED_GROUP_LIMITS.MIN_LIFTS}
                  onClick={() => edit({ ...draft, lifts: draft.lifts.filter((_, j) => j !== i) })}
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
              disabled={draft.lifts.length >= SAVED_GROUP_LIMITS.MAX_LIFTS}
              onClick={() => edit({ ...draft, lifts: [...draft.lifts, { lift: '', name: '' }] })}
            >
              Add lift to group
            </button>
          </div>
          <div className={styles.row}>
            <button type="submit" className={buttons.primary} disabled={busy}>
              {busy ? 'Saving…' : 'Save group'}
            </button>
            <button type="button" className={buttons.button} disabled={busy} onClick={close}>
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
