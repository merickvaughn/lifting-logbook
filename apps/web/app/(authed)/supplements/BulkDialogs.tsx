'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { isWorkoutSlot } from '@lifting-logbook/core';
import { SUPPLEMENT_SLOTS, SUPPLEMENT_TEXT_MAX } from '@lifting-logbook/types/values';
import type { SupplementSlot } from '@lifting-logbook/types';
import { localToday } from '@/lib/calendarDay';
import { addToSupplementMix, createSupplementMix, moveSupplementDoses } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { SLOT_OPTION_LABEL } from '@/lib/supplementForm';
import type { RowModel, Stack } from '@/lib/supplementsView';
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
 */
export function BulkDialog({
  id,
  title,
  subtitle,
  busy,
  onCancel,
  children,
}: {
  id: string;
  title: string;
  subtitle: string;
  busy: boolean;
  onCancel: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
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
  const [slot, setSlot] = useState<SupplementSlot>('pm');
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
          <select value={slot} onChange={(e) => setSlot(slots.find((s) => s === e.target.value) ?? slot)}>
            {slots.map((s) => (
              <option key={s} value={s}>
                {SLOT_OPTION_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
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
              <span className={styles.muted}>{isWorkoutSlot(slot) ? 'Pick at least one.' : 'None ticked = every day.'}</span>
            </div>
          </fieldset>
        ) : (
          <p className={styles.muted}>Add day types in Settings to move items into a workout slot.</p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className={styles.formButtons}>
          <button type="submit" disabled={busy}>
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
 * selected ones as parts, so totals and overlaps still count each part. Takes the name only; the
 * mix takes the first part's doses.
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
  const choosing = mixes.length > 1;
  const [pickedId, setChosenId] = useState<string | undefined>();
  const chosenId = choosing ? mixes.find((m) => m.id === pickedId)?.id : mixes[0]?.id;
  const target = mixes.find((m) => m.id === chosenId) ?? items.find((i) => i.parts !== undefined);
  const joining = items.filter((i) => i !== target);
  const merged = joining.filter((i) => i.parts !== undefined);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (joining.length === 0 || (!target && items.length < 2)) return setError('Pick two or more different items to combine.');
    if (!target && name.trim() === '') return setError('Give the mix a name.');
    setBusy(true);
    setError(undefined);
    try {
      if (target) {
        await addToSupplementMix(target.id, joining.map((i) => i.id), localToday());
        router.refresh();
        onDone(`Added ${joining.length === 1 ? listNames(joining.map((i) => i.name)) : `${joining.length} items`} to ${target.name}.`);
      } else {
        await createSupplementMix(name.trim(), items.map((i) => i.id), localToday());
        router.refresh();
        onDone(`Combined ${items.length} items into a mix.`);
      }
    } catch (err) {
      logClientError('supplements.combine', err, { items: items.length, toMix: target !== undefined });
      setError(target ? `Couldn’t add them to ${target.name}. Nothing was changed; try again.` : 'Couldn’t combine them. The name is still here; try again.');
      setBusy(false);
    }
  }

  return (
    <BulkDialog
      id="supp-combine-title"
      title={target ? `Add to ${target.name}` : choosing ? 'Add to a mix' : 'Combine into a mix'}
      subtitle={
        target
          ? `${listNames(joining.map((i) => i.name))} ${joining.length === 1 ? 'joins' : 'join'} ${target.name}; totals and overlaps still count each one.`
          : choosing
            ? `Pick the mix ${lone?.name} joins; totals and overlaps still count each one.`
            : `${items.map((i) => i.name).join(', ')} become one row; totals and overlaps still count each one.`
      }
      busy={busy}
      onCancel={onCancel}
    >
      <form className={styles.form} onSubmit={submit}>
        {choosing && (
          <fieldset>
            <legend>Add {lone?.name} to</legend>
            {mixes.map((m) => (
              <label key={m.id} className={styles.check}>
                <input type="radio" name="supp-combine-mix" checked={m.id === chosenId} onChange={() => setChosenId(m.id)} /> {m.name}
              </label>
            ))}
          </fieldset>
        )}
        {lone && mixes.length > 0 && <p className={styles.muted}>To start a new mix instead, tick a second item.</p>}
        {choosing && !target ? null : target ? (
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
        ) : items.length < 2 ? (
          <p>Tick a second item to combine with {items[0]?.name}. There’s no mix on the page to add it to yet.</p>
        ) : (
          <>
            <label>
              Mix name
              <input
                required
                autoFocus
                maxLength={SUPPLEMENT_TEXT_MAX.name}
                placeholder="e.g. All-day broth"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <p className={styles.muted}>
              The mix takes the doses and place of {items[0]?.name ?? 'the first item'}. Open the mix and choose Split to get them back
              as separate items.
            </p>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className={styles.formButtons}>
          <button type="submit" disabled={busy || (!target && (choosing || items.length < 2))} autoFocus={target !== undefined && !choosing}>
            {target ? `Add to ${target.name}` : choosing ? 'Add to mix' : 'Combine'}
          </button>
          <button type="button" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </BulkDialog>
  );
}
