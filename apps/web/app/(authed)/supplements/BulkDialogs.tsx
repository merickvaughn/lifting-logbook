'use client';

import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { useRouter } from 'next/navigation';
import { isWorkoutSlot } from '@lifting-logbook/core';
import { SUPPLEMENT_SLOTS, SUPPLEMENT_TEXT_MAX } from '@lifting-logbook/types/values';
import type { SupplementSlot } from '@lifting-logbook/types';
import { localToday } from '@/lib/calendarDay';
import { addToSupplementMix, createSupplementMix, moveSupplementDoses } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { SLOT_OPTION_LABEL } from '@/lib/supplementForm';
import { wrapTab } from '@/lib/useFocusTrap';
import type { RowModel, Stack } from '@/lib/supplementsView';
import DayTypesHint from './DayTypesHint';
import styles from './supplements.module.css';

interface Props {
  stack: Stack;
  /** The selected rows. */
  rows: RowModel[];
  /** Cancel, ×, or Esc: the selection and the dialog's input are kept by whoever reopens it. */
  onCancel: () => void;
  /** A successful write: the page clears the selection and closes the dialog. */
  onDone: () => void;
}

/**
 * A native modal `<dialog>` with a title, subtitle and ×, closed by Esc like the Add/Edit form.
 * While a write is in flight neither × nor Esc closes it, so the page can't lose track of the write.
 * Tab and Shift+Tab wrap at its ends: past the last control Chromium's modal sends focus out to the
 * browser itself (#2344).
 */
export function BulkDialog({
  id,
  title,
  subtitle,
  busy,
  onCancel,
  initialFocus,
  children,
}: {
  id: string;
  title: string;
  subtitle: string;
  busy: boolean;
  onCancel: () => void;
  /** The control focused on open. Without it, the dialog's first control, the ×, is. */
  initialFocus?: RefObject<HTMLElement | null>;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    // showModal moves focus to the first control, the ×, after React's autoFocus has run, so the
    // control meant to start focused is passed in and focused here instead (#2344).
    initialFocus?.current?.focus();
  }, [initialFocus]);
  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby={id}
      aria-busy={busy}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      onClose={onCancel}
      onKeyDown={(e) => {
        if (e.key === 'Tab') wrapTab(e.currentTarget, e);
      }}
    >
      <header className={styles.dialogHeader}>
        <div>
          <h2 id={id}>{title}</h2>
          <p className={styles.muted}>{subtitle}</p>
        </div>
        {/* Closed first, so the page isn't inert when `onCancel` (through the close event) moves focus back to it. */}
        <button type="button" className={styles.close} aria-label="Close" disabled={busy} onClick={() => ref.current?.close()}>
          ×
        </button>
      </header>
      {children}
    </dialog>
  );
}

const itemsOf = (rows: RowModel[]) => [...new Map(rows.map((r) => [r.item.id, r.item])).values()];

/** When an item is taken, for the Combine choice: "Morning, Pre-workout", or "no set time". */
const timesOf = (item: { doses: { slot: SupplementSlot }[] }) =>
  [...new Set(item.doses.map((d) => SLOT_OPTION_LABEL[d.slot]))].join(', ') || 'no set time';

/**
 * `Move to…`: each selected row is one time an item is taken (a dose, after FHIR Dosage), so only
 * those doses move, named by position in one `doses/move`. An item can have two doses in one slot
 * on different day types; moving "the item's doses in that slot" would move both.
 */
export function MoveDialog({ stack, rows, onCancel, onDone }: Props) {
  const router = useRouter();
  const hasDayTypes = stack.dayTypes.length > 0;
  // A workout dose needs a day type to show on, so a stack with none has only the daily slots.
  const slots = hasDayTypes ? SUPPLEMENT_SLOTS : SUPPLEMENT_SLOTS.filter((s) => !isWorkoutSlot(s));
  // Slot starts where the rows are, so the lifter needn't find it first; rows from several slots
  // start at the first row's, and the dialog says so (#2667).
  const rowSlots = [
    ...new Set(
      rows.flatMap((r) => {
        const own = slots.find((s) => s === r.slot);
        return own === undefined ? [] : [own];
      }),
    ),
  ];
  const [slot, setSlot] = useState<SupplementSlot>(rowSlots[0] ?? 'pm');
  const [dayTypes, setDayTypes] = useState<string[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (isWorkoutSlot(slot) && dayTypes.length === 0) return setError(`Pick at least one day type for ${SLOT_OPTION_LABEL[slot]}.`);
    const doses = rows.flatMap((r) =>
      r.slot !== undefined && r.doseIndex !== undefined ? [{ itemId: r.item.id, index: r.doseIndex, slot: r.slot }] : [],
    );
    if (doses.length === 0) return setError('None of the selected items has a time to move.');
    setBusy(true);
    setError(undefined);
    try {
      await moveSupplementDoses({ itemIds: [...new Set(doses.map((d) => d.itemId))], doses, to: slot, dayTypes }, localToday());
      router.refresh();
      onDone();
    } catch (err) {
      logClientError('supplements.bulkMove', err, { rows: rows.length, to: slot });
      setError('Couldn’t move them. Nothing was changed; your choices are still here, so try again.');
      setBusy(false);
    }
  }

  return (
    <BulkDialog
      id="supp-move-title"
      title={`Move ${rows.length} row${rows.length === 1 ? '' : 's'}`}
      subtitle="Each selected row is one time an item is taken; only those times move."
      busy={busy}
      onCancel={onCancel}
    >
      <form className={styles.form} onSubmit={submit}>
        <label>
          Slot
          <select
            value={slot}
            aria-describedby={rowSlots.length > 1 ? 'supp-move-slots' : undefined}
            onChange={(e) => setSlot(slots.find((s) => s === e.target.value) ?? slot)}
          >
            {slots.map((s) => (
              <option key={s} value={s}>
                {SLOT_OPTION_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        {rowSlots.length > 1 && (
          <p id="supp-move-slots" className={styles.muted}>
            These rows are in different slots. Slot shows the first row’s: choose where they should all go.
          </p>
        )}
        {hasDayTypes ? (
          <fieldset>
            <legend>Day types</legend>
            <div className={styles.dayTypes}>
              {stack.dayTypes.map((t) => (
                <label key={t.id} className={styles.check}>
                  <input
                    type="checkbox"
                    checked={dayTypes.includes(t.id)}
                    onChange={(e) => setDayTypes(e.target.checked ? [...dayTypes, t.id] : dayTypes.filter((x) => x !== t.id))}
                  />
                  {t.name}
                </label>
              ))}
              <DayTypesHint slot={slot} ticked={dayTypes.length} />
            </div>
          </fieldset>
        ) : (
          <p className={styles.muted}>Add day types in Settings to move items into a workout slot.</p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className={styles.formButtons}>
          <button type="submit" className={styles.primary} disabled={busy}>
            Move
          </button>
          <button type="button" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </BulkDialog>
  );
}

/** "A", "A and B", "A, B and C". */
const listNames = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/**
 * `Combine into mix…`: a Composite, after the pattern — the API makes one new item holding the
 * selected ones as parts, so totals and overlaps still count each part. Takes the name, and which
 * part's doses and place the mix takes (#2345).
 *
 * With a mix among the selection, the others join that mix instead (#2314): no name, and it keeps
 * its name, doses and place. Any other mix selected is merged in: its parts join, and it goes.
 */
export function CombineDialog({ stack, rows, onCancel, onDone }: Omit<Props, 'onDone'> & { onDone: (message: string) => void }) {
  const router = useRouter();
  const items = itemsOf(rows);
  // One plain item ticked: offer the page's mixes to add it to (#2314, the owner's choice).
  const lone = items.length === 1 && items[0]?.parts === undefined ? items[0] : undefined;
  const mixes = lone ? stack.items.filter((i) => i.parts !== undefined) : [];
  // With several mixes the lifter picks one: none is chosen for them, so a quick submit can't add to the
  // wrong mix (#2322 usability round 3). One mix needs no pick. Read each render: the page can refresh
  // in a mix made just before the dialog opened.
  const [pickedId, setPickedId] = useState<string | undefined>();
  const target = mixes.length > 1 ? mixes.find((m) => m.id === pickedId) : (mixes[0] ?? items.find((i) => i.parts !== undefined));
  const joining = items.filter((i) => i !== target);
  const merged = joining.filter((i) => i.parts !== undefined);
  /**
   * What the dialog does, worked out once:
   * - `pick`: one item, several mixes, none chosen yet;
   * - `add`: a mix to add the rest to;
   * - `create`: two or more items and no mix among them;
   * - `needSecond`: nothing to combine (one item and no mix on the page, or a mix ticked alone).
   */
  const mode = mixes.length > 1 && !target ? 'pick' : target && joining.length > 0 ? 'add' : !target && items.length > 1 ? 'create' : 'needSecond';
  const [name, setName] = useState('');
  // A new mix takes the doses and place of the item chosen here, the first in page order until the
  // lifter picks another (#2345). The API takes them from the first id it's given.
  const [anchorId, setAnchorId] = useState<string | undefined>();
  const anchor = items.find((i) => i.id === anchorId) ?? items[0];
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  // Where focus starts: the name to type, or with one mix to add to, the button that adds.
  const nameRef = useRef<HTMLInputElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const initialFocus = mode === 'create' ? nameRef : mode === 'add' && mixes.length < 2 ? submitRef : undefined;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || mode === 'pick' || mode === 'needSecond') return;
    if (mode === 'create' && name.trim() === '') return setError('Give the mix a name.');
    setBusy(true);
    setError(undefined);
    try {
      if (mode === 'add' && target) {
        await addToSupplementMix(target.id, joining.map((i) => i.id), localToday());
        router.refresh();
        onDone(`Added ${joining.length === 1 ? listNames(joining.map((i) => i.name)) : `${joining.length} items`} to ${target.name}.`);
      } else {
        // The chosen item first: the mix takes its doses and place.
        await createSupplementMix(name.trim(), [...items].sort((a, b) => Number(b === anchor) - Number(a === anchor)).map((i) => i.id), localToday());
        router.refresh();
        onDone(`Combined ${items.length} items into a mix.`);
      }
    } catch (err) {
      logClientError('supplements.combine', err, { items: items.length, toMix: mode === 'add' });
      // A lost response can hide a write that went through, so show the page as it is now.
      router.refresh();
      setError(
        mode === 'add' && target
          ? `Couldn’t add them to ${target.name}. Check the page, then try again.`
          : 'Couldn’t combine them. The name is still here; check the page, then try again.',
      );
      setBusy(false);
    }
  }

  const title = { pick: 'Add to a mix', add: `Add to ${target?.name}`, create: 'Combine into a mix', needSecond: 'Combine into a mix' }[mode];
  const subtitle = {
    pick: `Pick the mix ${lone?.name} joins; totals and overlaps still count each one.`,
    add: `${listNames(joining.map((i) => i.name))} ${joining.length === 1 ? 'joins' : 'join'} ${target?.name}; totals and overlaps still count each one.`,
    create: `${items.map((i) => i.name).join(', ')} become one row; totals and overlaps still count each one.`,
    needSecond: `${items[0]?.name} needs something to combine with.`,
  }[mode];

  return (
    <BulkDialog id="supp-combine-title" title={title} subtitle={subtitle} busy={busy} onCancel={onCancel} initialFocus={initialFocus}>
      <form className={styles.form} onSubmit={submit}>
        {mixes.length > 1 && (
          <fieldset>
            <legend>Add {lone?.name} to</legend>
            {mixes.map((m) => (
              <label key={m.id} className={styles.check}>
                <input type="radio" name="supp-combine-mix" checked={m.id === pickedId} onChange={() => setPickedId(m.id)} /> {m.name}
              </label>
            ))}
          </fieldset>
        )}
        {mixes.length > 0 && <p className={styles.muted}>To start a new mix instead, tick a second item.</p>}
        {mode === 'add' && target && (
          <>
            {merged.length > 0 && (
              <p>
                {listNames(merged.map((i) => i.name))} {merged.length === 1 ? 'is a mix' : 'are mixes'} too: {merged.length === 1 ? 'its' : 'their'} parts
                move into {target.name}, and {merged.length === 1 ? 'it goes' : 'they go'}.
              </p>
            )}
            <p className={styles.muted}>
              {target.name} keeps its name, doses and place, so what joins it is taken on {target.name}’s schedule. Open it and choose
              Split to get every part back as a separate item, with its own dose and time.
            </p>
          </>
        )}
        {mode === 'needSecond' && (
          <p>
            Tick a second item to combine with {items[0]?.name}.{' '}
            {target ? 'To add to this mix, tick the items to add with it.' : 'There’s no mix on the page to add it to yet.'}
          </p>
        )}
        {mode === 'create' && (
          <>
            <label>
              Mix name
              <input
                ref={nameRef}
                required
                maxLength={SUPPLEMENT_TEXT_MAX.name}
                placeholder="e.g. All-day broth"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <fieldset>
              <legend>Takes the doses and times of</legend>
              {/* Each with its times, so the choice says where the mix will go (#2345 usability). */}
              {items.map((i) => (
                <label key={i.id} className={styles.check}>
                  <input type="radio" name="supp-combine-anchor" checked={i === anchor} onChange={() => setAnchorId(i.id)} /> {i.name} —{' '}
                  {timesOf(i)}
                </label>
              ))}
            </fieldset>
            <p className={styles.muted}>
              The mix takes the doses and times of {anchor?.name}, the first listed unless you choose another. Open the mix and choose
              Split to get them back as separate items.
            </p>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className={styles.formButtons}>
          <button ref={submitRef} type="submit" className={styles.primary} disabled={busy || mode === 'pick' || mode === 'needSecond'}>
            {mode === 'add' ? `Add to ${target?.name}` : mode === 'pick' ? 'Add to mix' : 'Combine'}
          </button>
          <button type="button" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </BulkDialog>
  );
}
