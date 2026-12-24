'use client';

import { useEffect, useId, useState } from 'react';
import { ApiClientError } from '@lifting-logbook/api-client';
import { PROPOSED_ADDITION_LIMITS } from '@lifting-logbook/types/values';
import type { ProposedAdditionResponse } from '@lifting-logbook/types';
import { createProposedAddition, deleteProposedAddition, updateProposedAddition } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import styles from './programs.module.css';

/** A choice in a select: what it saves and what it shows. */
export type Choice<V> = { value: V; label: string };

/** A row moved out of the program, kept here until the program is saved (#2854). */
export type StagedMove = { key: string; liftName: string; dayLabel: string; undoable: boolean };

/** An entry promoted into a day, which leaves the list when the program is saved (#2854). */
export type StagedPromote = { dayLabel: string };

type Props = {
  /** The list, or null when it couldn't be read. */
  entries: readonly ProposedAdditionResponse[] | null;
  /** True while the program saves or its list update failed: the list's controls wait. */
  locked: boolean;
  /** True when the list, with the moves waiting for a save, holds as many as it can. */
  listFull: boolean;
  /** The open program's id, null for one not saved yet. */
  programId: string | null;
  /** Every custom program the lifter has, by id, for the entries' places and the Program select. */
  programNames: ReadonlyMap<string, string>;
  /** The lifts an entry can name: catalog names, then custom lifts by id. */
  liftChoices: readonly Choice<string>[];
  /** The open program's saved days, as an entry stores them, labelled as the editor shows them. */
  savedDays: readonly Choice<number>[];
  /** The editor's days a lift can be promoted to, by the day's editor id. */
  promoteDays: readonly Choice<string>[];
  /** How an entry's place is named: its program and day, or none. */
  placeOf: (entry: ProposedAdditionResponse) => string;
  /** The day a promote picks first: the entry's own when it names the open program. */
  promoteDefault: (entry: ProposedAdditionResponse) => string | undefined;
  staged: { promotes: ReadonlyMap<string, StagedPromote>; moves: readonly StagedMove[] };
  onEntries: (update: (prev: ProposedAdditionResponse[]) => ProposedAdditionResponse[]) => void;
  onReload: () => void;
  onPromote: (entry: ProposedAdditionResponse, dayId: string) => void;
  onUndoPromote: (entryId: string) => void;
  onUndoMove: (key: string) => void;
  /** What the editor last did to the list (a promote, a move, an undo), for screen readers. */
  announcement: string;
};

/** What a failed change says, in words the lifter can act on (#2854). */
export function proposedAdditionError(err: unknown, action: string): string {
  if (err instanceof ApiClientError && err.status === 400) {
    // Anchored to each message's fixed words, since the names they quote are the lifter's own.
    if (/^You can keep up to \d+ proposed additions$/.test(err.message)) {
      return `You can keep up to ${PROPOSED_ADDITION_LIMITS.MAX_ENTRIES} proposed additions. Remove one to add another.`;
    }
    if (/' has no day \d+$/.test(err.message)) {
      return 'That program has no such day. Save the program first, or pick another day or none.';
    }
    if (/' is not one of your programs$/.test(err.message)) return 'That program no longer exists. Pick another, or none.';
    if (/' is not a lift$/.test(err.message)) return 'That lift no longer exists. Pick another.';
  }
  return `Couldn’t ${action}. Check your connection and try again.`;
}

type Draft = { lift: string; programId: string; day: string; note: string };

const NO_PROGRAM = '';

/**
 * The program editor's Proposed additions section (#2846, #2854): the lifter's list of lifts they
 * might add to a program. Adding, editing and removing an entry is kept at once, since the list
 * belongs to the lifter, not to this program. Promoting an entry and moving a row here change the
 * program, so the editor applies them when the program is saved.
 */
export default function ProposedAdditionsSection({
  entries,
  locked,
  listFull,
  programId,
  programNames,
  liftChoices,
  savedDays,
  promoteDays,
  placeOf,
  promoteDefault,
  staged,
  onEntries,
  onReload,
  onPromote,
  onUndoPromote,
  onUndoMove,
  announcement,
}: Props) {
  const ids = useId();
  // The last change to the list, announced; the editor's own changes arrive as `announcement`.
  const [said, setSaid] = useState('');
  useEffect(() => setSaid(announcement), [announcement]);
  const [working, setWorking] = useState(false);
  // A change of the list's own waits while one runs, or while the editor saves.
  const busy = working || locked;
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [promoteTo, setPromoteTo] = useState<Record<string, string>>({});
  const blank: Draft = { lift: '', programId: programId ?? NO_PROGRAM, day: '', note: '' };
  const [adding, setAdding] = useState<Draft>(blank);

  async function run(action: string, op: string, change: () => Promise<void>, context: Record<string, unknown> = {}) {
    setWorking(true);
    setError(null);
    try {
      await change();
    } catch (err) {
      logClientError(op, err, { program: programId, ...context });
      setError(proposedAdditionError(err, action));
    } finally {
      setWorking(false);
    }
  }

  /** A draft's day if the open program still has it, else '' (no day). */
  const savedDay = (d: Draft) =>
    d.programId === programId && savedDays.some((c) => String(c.value) === d.day) ? d.day : '';
  /** The request fields of a draft. A day only goes with the open program, whose days are known. */
  const placeOfDraft = (d: Draft) => ({
    programId: d.programId === NO_PROGRAM ? null : d.programId,
    day: savedDay(d) === '' ? null : Number(savedDay(d)),
    note: d.note.trim() === '' ? null : d.note.trim(),
  });

  function add() {
    // The moves waiting for a save count, since each becomes an entry.
    if (listFull) {
      setError(`You can keep up to ${PROPOSED_ADDITION_LIMITS.MAX_ENTRIES} proposed additions. Remove one to add another.`);
      return;
    }
    void run('add the lift', 'createProposedAddition', async () => {
      const created = await createProposedAddition({ lift: adding.lift, ...placeOfDraft(adding) });
      onEntries((prev) => [...prev, created]);
      setAdding(blank);
      setSaid(`Added ${created.liftName} to proposed additions.`);
    });
  }

  function save(entry: ProposedAdditionResponse, draft: Draft) {
    const place = placeOfDraft(draft);
    // A program the editor can't list days for keeps the day it has.
    const keepsDay = place.programId === entry.programId && place.programId !== programId;
    void run(
      'save the change',
      'updateProposedAddition',
      async () => {
        const updated = await updateProposedAddition(entry.id, {
          ...(draft.lift !== entry.lift && { lift: draft.lift }),
          programId: place.programId,
          ...(!keepsDay && { day: place.day }),
          note: place.note,
        });
        onEntries((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
        setEditing(null);
        setSaid(`Saved the change to ${updated.liftName}.`);
      },
      { entry: entry.id },
    );
  }

  function remove(entry: ProposedAdditionResponse) {
    void run(
      'remove the lift',
      'deleteProposedAddition',
      async () => {
        await deleteProposedAddition(entry.id);
        onEntries((prev) => prev.filter((e) => e.id !== entry.id));
        setSaid(`Removed ${entry.liftName} from proposed additions.`);
      },
      { entry: entry.id },
    );
  }

  const programChoices: Choice<string>[] = [
    { value: NO_PROGRAM, label: 'No program' },
    ...[...programNames].map(([id, name]) => ({ value: id, label: id === programId ? `${name} (this program)` : name })),
  ];

  function form(draft: Draft, setDraft: (d: Draft) => void, prefix: string, liftName?: string) {
    const lifts =
      liftName !== undefined && !liftChoices.some((c) => c.value === draft.lift)
        ? [{ value: draft.lift, label: liftName }, ...liftChoices]
        : liftChoices;
    const programs =
      draft.programId !== NO_PROGRAM && !programNames.has(draft.programId)
        ? [...programChoices, { value: draft.programId, label: 'A deleted program' }]
        : programChoices;
    return (
      <div className={styles.proposedForm}>
        <label>
          Lift{' '}
          <select
            className={styles.formSelect}
            value={draft.lift}
            aria-label={`${prefix} lift`}
            onChange={(e) => setDraft({ ...draft, lift: e.target.value })}
          >
            <option value="" disabled>
              Pick a lift…
            </option>
            {lifts.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Program{' '}
          <select
            className={styles.formSelect}
            value={draft.programId}
            aria-label={`${prefix} program`}
            onChange={(e) => setDraft({ ...draft, programId: e.target.value, day: '' })}
          >
            {programs.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        {draft.programId !== NO_PROGRAM && draft.programId !== programId && (
          <span className={styles.fieldNote}>A day can be picked only for the program open here.</span>
        )}
        {draft.programId !== NO_PROGRAM && draft.programId === programId && (
          <label>
            Day{' '}
            <select
              className={styles.formSelect}
              value={savedDay(draft)}
              aria-label={`${prefix} day`}
              onChange={(e) => setDraft({ ...draft, day: e.target.value })}
            >
              <option value="">Any day</option>
              {savedDays.map((c) => (
                <option key={c.value} value={String(c.value)}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Note{' '}
          <input
            className={styles.formInput}
            type="text"
            value={draft.note}
            maxLength={PROPOSED_ADDITION_LIMITS.MAX_NOTE_LENGTH}
            placeholder="Optional"
            aria-label={`${prefix} note`}
            onChange={(e) => setDraft({ ...draft, note: e.target.value })}
          />
        </label>
      </div>
    );
  }

  return (
    <section className={styles.proposedSection} aria-labelledby={`${ids}heading`}>
      <h2 id={`${ids}heading`} className={styles.sectionLabel}>
        Proposed additions
      </h2>
      <p className={styles.infoText}>
        Lifts you might add to a program later. Adding, changing or removing one here is kept at once.
        Promote and Move to proposed additions change the program, so they take effect when you save it.
      </p>
      <p className={styles.srOnly} role="status">
        {said}
      </p>

      {staged.moves.length > 0 && (
        <ul className={styles.proposedList} aria-label="Moving to proposed additions when you save">
          {staged.moves.map((m) => (
            <li key={m.key} className={styles.proposedItem}>
              <span>
                <strong>{m.liftName}</strong>, {m.dayLabel}: moves here when you save the program.
              </span>
              {/* A day removed since has nowhere to put the row back. */}
              {m.undoable && (
                <button
                  type="button"
                  className={styles.btnSecondary}
                  aria-label={`Undo moving ${m.liftName} to proposed additions`}
                  disabled={locked}
                  onClick={() => onUndoMove(m.key)}
                >
                  Undo
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {listFull && (
        <p className={styles.infoText}>
          Your list holds {PROPOSED_ADDITION_LIMITS.MAX_ENTRIES} proposed additions, the most it can, so Move to
          proposed additions is off until you remove one.
        </p>
      )}

      {entries === null ? (
        <p className={styles.errorNote} role="alert">
          Couldn’t load your proposed additions.{' '}
          <button type="button" className={styles.btnSecondary} onClick={onReload} disabled={locked}>
            Try again
          </button>
        </p>
      ) : entries.length === 0 ? (
        <p className={styles.infoText}>None yet.</p>
      ) : (
        <ul className={styles.proposedList} aria-label="Proposed additions">
          {entries.map((entry) => {
            const promoted = staged.promotes.get(entry.id);
            const day = promoteTo[entry.id] ?? promoteDefault(entry) ?? promoteDays[0]?.value ?? '';
            return (
              <li key={entry.id} className={styles.proposedItem}>
                <span>
                  <strong>{entry.liftName}</strong> <span className={styles.customProgramMeta}>{placeOf(entry)}</span>
                  {entry.note && <span className={styles.fieldNote}>{entry.note}</span>}
                </span>
                {editing === entry.id ? (
                  <EditEntry
                    entry={entry}
                    busy={busy}
                    form={form}
                    onSave={(draft) => save(entry, draft)}
                    onCancel={() => setEditing(null)}
                  />
                ) : promoted ? (
                  <span className={styles.proposedActions}>
                    <span className={styles.infoText}>
                      Added to {promoted.dayLabel}; leaves this list when you save the program.
                    </span>
                    <button
                      type="button"
                      className={styles.btnSecondary}
                      aria-label={`Undo promoting ${entry.liftName}`}
                      disabled={locked}
                      onClick={() => onUndoPromote(entry.id)}
                    >
                      Undo
                    </button>
                  </span>
                ) : (
                  <span className={styles.proposedActions}>
                    {promoteDays.length > 0 && (
                      <>
                        <select
                          className={styles.formSelect}
                          value={day}
                          aria-label={`Day to promote ${entry.liftName} to`}
                          onChange={(e) => setPromoteTo((prev) => ({ ...prev, [entry.id]: e.target.value }))}
                        >
                          {promoteDays.map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className={styles.btnSecondary}
                          aria-label={`Promote ${entry.liftName}`}
                          disabled={busy || day === ''}
                          onClick={() => onPromote(entry, day)}
                        >
                          Promote
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className={styles.btnSecondary}
                      aria-label={`Edit ${entry.liftName}`}
                      disabled={busy}
                      onClick={() => {
                        setError(null);
                        setEditing(entry.id);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className={styles.btnDanger}
                      aria-label={`Remove ${entry.liftName} from proposed additions`}
                      disabled={busy}
                      onClick={() => remove(entry)}
                    >
                      Remove
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {entries !== null && (
        <div className={styles.proposedAdd} role="group" aria-label="Add a proposed addition">
          {form(adding, setAdding, 'New proposed addition')}
          <button
            type="button"
            className={styles.btnSecondary}
            disabled={busy || adding.lift === ''}
            onClick={add}
          >
            Add to proposed additions
          </button>
        </div>
      )}

      {error && (
        <p className={styles.errorNote} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** An entry's edit form, holding its own draft. */
function EditEntry({
  entry,
  busy,
  form,
  onSave,
  onCancel,
}: {
  entry: ProposedAdditionResponse;
  busy: boolean;
  form: (draft: Draft, setDraft: (d: Draft) => void, prefix: string, liftName?: string) => React.ReactNode;
  onSave: (draft: Draft) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Draft>({
    lift: entry.lift,
    programId: entry.programId ?? NO_PROGRAM,
    day: entry.day === null ? '' : String(entry.day),
    note: entry.note ?? '',
  });
  return (
    <div className={styles.proposedEdit} role="group" aria-label={`Edit ${entry.liftName}`}>
      {form(draft, setDraft, `${entry.liftName}`, entry.liftName)}
      <span className={styles.proposedActions}>
        <button type="button" className={styles.btnSecondary} disabled={busy || draft.lift === ''} onClick={() => onSave(draft)}>
          Save change
        </button>
        <button type="button" className={styles.btnSecondary} disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </span>
    </div>
  );
}
