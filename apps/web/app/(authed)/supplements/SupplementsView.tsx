'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { localToday } from '@/lib/calendarDay';
import { removeSupplementItems, setSupplementStatus } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { SLOT_LABEL, buildView, mixLine, type RowModel, type Stack } from '@/lib/supplementsView';
import SelectAllCheckbox from '@/components/SelectAllCheckbox';
import { CombineDialog, MoveDialog } from './BulkDialogs';
import { DayTypesDialog, type DaySettings } from './DayTypesDialog';
import ExportDialog from './ExportDialog';
import HistoryDialog from './HistoryDialog';
import ImportDialog from './ImportDialog';
import SupplementDetail from './SupplementDetail';
import SupplementForm, { type FormMode } from './SupplementForm';
import styles from './supplements.module.css';

/** What a row does in Edit stack mode: a checkbox, Edit, and Start on a pending row. */
interface EditControls {
  selected: boolean;
  busy: boolean;
  onToggle: () => void;
  onStart?: () => void;
  /** Focuses the selection bar's first button, from a ticked row (#2667, #2710). */
  onGoToActions: () => void;
}

function Row({ row, onOpen, edit }: { row: RowModel; onOpen: (row: RowModel, opener: HTMLElement) => void; edit?: EditControls }) {
  const flagged = row.advisories.length > 0;
  return (
    <li className={flagged ? `${styles.row} ${styles.flagged}` : styles.row}>
      <button type="button" className={styles.rowButton} onClick={(e) => onOpen(row, e.currentTarget)}>
        <span className={styles.rowMain}>
          <span className={styles.line1}>
            <span className={styles.name}>
              {row.item.name}
              {row.also.length > 0 && <span className={styles.pill}>also {row.also.join(', ').toLowerCase()}</span>}
              {!row.counted && row.item.status === 'active' && <span className={styles.pill}>unverified, not counted</span>}
            </span>
            <span className={styles.dose}>
              {row.amount ? (
                <>
                  {row.amount}
                  {row.range && <span className={`${styles.muted} ${styles.range}`}> (typical {row.range})</span>}
                </>
              ) : (
                <em className={styles.muted}>dose?</em>
              )}
              {row.protein && <span className={styles.protein}>{row.protein}</span>}
            </span>
          </span>
          {/* A mix says so and names its parts, so the lifter needn't open it to check (#2341). */}
          {row.item.parts && <span className={styles.line2}>{mixLine(row.item)}</span>}
          {row.detail && <span className={styles.line2}>{row.detail}</span>}
          {/* The lifter's own words, kept visibly apart from the reference text above. */}
          {row.note && <span className={styles.line3}>{row.note}</span>}
          {row.advisories.map((a) => (
            <span key={a.rule} className={styles.advisory}>
              • {a.line}
            </span>
          ))}
        </span>
        {!edit && (
          <span aria-hidden="true" className={styles.chevron}>
            ›
          </span>
        )}
      </button>
      {edit && (
        <span className={styles.rowControls}>
          {/* An item can have a row in several slots, so the label names which one this is. The label
              around the box makes a 24 px target (WCAG 2.2 SC 2.5.8, #2344). */}
          <label className={styles.tick}>
            <input
              type="checkbox"
              aria-label={`Select ${row.item.name}${row.slot && row.item.status === 'active' ? `, ${SLOT_LABEL[row.slot]}` : ''}`}
              // Which item the row is, so focus can come back to a row after a write (#2660).
              data-item-id={row.item.id}
              checked={edit.selected}
              onChange={edit.onToggle}
            />
          </label>
          {/* The selection bar comes after every row in the Tab order, so a ticked row offers a way
              there, hidden until focused like Skip to main content (#2667, #2710). */}
          {edit.selected && (
            <button type="button" className={styles.goToActions} onClick={edit.onGoToActions}>
              Go to actions
            </button>
          )}
          {edit.onStart && (
            <button type="button" className={styles.startButton} disabled={edit.busy} onClick={edit.onStart} aria-label={`Start ${row.item.name}`}>
              Start
            </button>
          )}
          <button type="button" className={styles.editButton} aria-label={`Edit ${row.item.name}`} onClick={(e) => onOpen(row, e.currentTarget)}>
            Edit
          </button>
        </span>
      )}
    </li>
  );
}

function ColumnHeader() {
  return (
    <div className={styles.columns} aria-hidden="true">
      <span>Item</span>
      <span>Your dose</span>
    </div>
  );
}

const plural = (n: number) => `${n} item${n === 1 ? '' : 's'}`;

/** A row's identity for a tick: the row, plus the slot and status it showed when ticked. */
const selectionKey = (r: RowModel) => `${r.key}|${r.slot ?? ''}|${r.item.status}`;

/**
 * The Supplements page: day-type switcher, protein total, the Workout and Every day cards, Pending,
 * and the detail panel. `historyDate` opens History at that date, from a Lift History link.
 */
export default function SupplementsView({ stack, historyDate }: { stack: Stack; historyDate?: string }) {
  const [dayTypeId, setDayTypeId] = useState(stack.dayTypes[0]?.id ?? '');
  const [openId, setOpenId] = useState<string | null>(null);
  const [pendingOpen, setPendingOpen] = useState(false);
  const [form, setForm] = useState<FormMode | null>(null);
  // Edit stack mode: rows ticked (by `selectionKey`), the open bulk dialog, the selection a first
  // Remove tap was for, the last write's error, and what the screen reader last heard.
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<'move' | 'combine' | null>(null);
  const [daysOpen, setDaysOpen] = useState(false);
  const daysOpener = useRef<HTMLButtonElement>(null);
  const [historyOpen, setHistoryOpen] = useState(historyDate !== undefined);
  const [importOpen, setImportOpen] = useState(false);
  const importOpener = useRef<HTMLButtonElement>(null);
  const importWasOpen = useRef(false);
  const historyOpener = useRef<HTMLButtonElement>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const exportOpener = useRef<HTMLButtonElement>(null);
  // The day types just saved, until the refresh brings a stack that has them: reopening Edit days
  // before then must start from what was saved, or a second Save would write the old ones back.
  const [savedDays, setSavedDays] = useState<{ against: Stack; settings: DaySettings }>();
  const daysStack = savedDays?.against === stack ? { ...stack, ...savedDays.settings } : stack;
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [writeError, setWriteError] = useState<string | undefined>();
  // What the last change did (#2379). A select-all count is for screen readers only: the bar shows it.
  const [announcement, setAnnouncement] = useState('');
  const [countOnly, setCountOnly] = useState(false);
  // Bumped by each select-all click, so a count the same as the last one is still read (#2309).
  const [announceKey, setAnnounceKey] = useState(0);
  const router = useRouter();
  const opener = useRef<HTMLElement | null>(null);
  // What opened the form, to take focus back when it's saved or closed with ×.
  const formOpener = useRef<HTMLElement | null>(null);
  // The bulk bar's button that opened a dialog, and the Edit stack/Done toggle, for focus when the bar goes.
  const bulkOpener = useRef<HTMLElement | null>(null);
  const modeToggle = useRef<HTMLButtonElement>(null);
  // The bar's first button, where Go to actions lands, and the page, to find rows' checkboxes in.
  const firstBulkButton = useRef<HTMLButtonElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  // Where focus goes once a dismissed form, bulk dialog or detail panel has gone: until it and any
  // panel under it leave the page, a modal dialog makes everything behind it inert, so focusing it
  // at once would fail (#2333). After a bulk write it also waits for the bar to go (#2660).
  const afterClose = useRef<HTMLElement | null>(null);
  const openForm = (mode: FormMode, el: HTMLElement | null) => {
    formOpener.current = el;
    setForm(mode);
  };
  const view = useMemo(() => buildView(stack, dayTypeId), [stack, dayTypeId]);
  // Every row on screen: in Edit stack mode Pending is always open.
  const shown = useMemo(
    () => [...view.workout.slots, ...view.daily.slots].flatMap((s) => s.rows).concat(view.unscheduled, view.pending),
    [view],
  );

  useEffect(() => {
    if (view.advisoryError) logClientError('supplements.advisories', view.advisoryError, { dayTypeId: view.dayType.id });
  }, [view]);

  // Focus goes back to Import once its dialog has gone, cancelled or done: until the dialog leaves
  // the page, a modal dialog makes everything behind it inert, so focusing the button would fail.
  useEffect(() => {
    if (importWasOpen.current && !importOpen) importOpener.current?.focus();
    importWasOpen.current = importOpen;
  }, [importOpen]);

  useEffect(() => {
    if (form || dialog || openId || !afterClose.current) return;
    afterClose.current.focus();
    afterClose.current = null;
  }, [form, dialog, openId, selected]);

  // A tick belongs to a row as it was: after a day-type switch, a refresh, Start or an edit, a row
  // that's gone or now shows another slot or status is unticked rather than left selected unseen.
  useEffect(() => {
    const live = new Set(shown.map(selectionKey));
    setSelected((prev) => {
      const next = new Set([...prev].filter((k) => live.has(k)));
      return next.size === prev.size ? prev : next;
    });
  }, [shown]);

  const hasDayTypes = stack.dayTypes.length > 0;
  const open = (row: RowModel, el: HTMLElement) => {
    opener.current = el;
    // In Edit stack mode a tap goes straight to the form.
    if (editing) openForm({ kind: 'edit', item: row.item }, el);
    else setOpenId(row.item.id);
  };
  const selectedRows = shown.filter((r) => selected.has(selectionKey(r)));
  const clearSelection = () => {
    setSelected(new Set());
    setConfirmRemove(null);
    setWriteError(undefined);
  };
  /**
   * Where focus goes once a write has acted on the items in `gone`: the checkbox of the nearest row
   * of another item, after their last row or else before their first, so the lifter stays where they
   * were on the page (#2660). By item, as Remove, a status change and Combine change every row of an
   * item, so an unticked row of a ticked item can go too. Done, at the top, only when no row is left.
   */
  const focusAfter = (gone: ReadonlySet<string>): HTMLElement | null => {
    const boxes = [...(pageRef.current?.querySelectorAll<HTMLInputElement>('input[data-item-id]') ?? [])];
    const isGone = (box: HTMLInputElement) => gone.has(box.dataset.itemId ?? '');
    const after = boxes.slice(boxes.findLastIndex(isGone) + 1).find((b) => !isGone(b));
    return after ?? boxes.slice(0, boxes.findIndex(isGone)).findLast((b) => !isGone(b)) ?? modeToggle.current;
  };
  /**
   * After a write that empties the selection, the bar goes, so focus moves to the nearest row and the
   * result is announced. Focus waits for `afterClose`, once the bar has left the page (its scroll
   * padding would scroll the row clear of a bar that's going) and any bulk dialog has too (a modal
   * dialog makes the page inert until it leaves, #2333).
   */
  const finishBulk = (message: string) => {
    afterClose.current = focusAfter(new Set(selectedRows.map((r) => r.item.id)));
    clearSelection();
    setAnnouncement(message);
  };
  const controls = (r: RowModel): EditControls | undefined =>
    editing
      ? {
          selected: selected.has(selectionKey(r)),
          busy: writing,
          onGoToActions: () => firstBulkButton.current?.focus(),
          onToggle: () => {
            const key = selectionKey(r);
            setSelected((prev) => {
              const next = new Set(prev);
              if (!next.delete(key)) next.add(key);
              return next;
            });
          },
          onStart:
            r.item.status === 'pending'
              ? () =>
                  void write('supplements.start', { itemId: r.item.id }, () => setSupplementStatus([r.item.id], 'active', localToday()), {
                    done: `Started ${r.item.name}.`,
                    item: r.item.id,
                  })
              : undefined,
        }
      : undefined;

  /**
   * Runs a write, then refreshes; on failure reports it and leaves the selection as it was.
   * `clear` empties the selection on success; Start keeps it, and passes the started `item`'s id.
   */
  async function write(
    op: string,
    ctx: Record<string, unknown>,
    run: () => Promise<unknown>,
    { done, clear = false, item }: { done: string; clear?: boolean; item?: string },
  ) {
    setWriting(true);
    setWriteError(undefined);
    try {
      await run();
      router.refresh();
      // Either way the button tapped can go (the bar, or a started row's Start), so focus moves to the nearest row.
      if (clear) finishBulk(done);
      else {
        setAnnouncement(done);
        focusAfter(new Set(item === undefined ? [] : [item]))?.focus();
      }
    } catch (err) {
      logClientError(op, err, ctx);
      setWriteError('Couldn’t save that. Your selection is kept; try again.');
    } finally {
      setWriting(false);
    }
  }
  const itemIds = [...new Set(selectedRows.map((r) => r.item.id))];
  // The selection a first Remove tap was for; a second tap only removes if it hasn't changed since.
  const removeKey = itemIds.join(',');
  const markAll = (status: 'active' | 'pending') =>
    write('supplements.bulkStatus', { status, items: itemIds.length }, () => setSupplementStatus(itemIds, status, localToday()), {
      done: `Marked ${plural(itemIds.length)} ${status}.`,
      clear: true,
    });
  const removeAll = () => {
    if (confirmRemove !== removeKey) return setConfirmRemove(removeKey);
    setConfirmRemove(null);
    // One write removes them all or none (#1414), so a failure leaves the stack as the page shows it.
    return write('supplements.bulkRemove', { items: itemIds.length }, () => removeSupplementItems(itemIds, localToday()), {
      done: `Removed ${plural(itemIds.length)}.`,
      clear: true,
    });
  };
  const rowCount = selectedRows.length;
  const selectedText =
    rowCount === itemIds.length ? `${rowCount} selected` : `${rowCount} rows selected (${plural(itemIds.length)})`;
  const closeDialog = () => {
    setDialog(null);
    afterClose.current = bulkOpener.current;
  };
  const dialogDone = (message: string) => {
    setDialog(null);
    finishBulk(message);
  };
  const openItem = stack.items.find((i) => i.id === openId);
  const noWorkout = !view.dayType.sessionTime && view.workout.count === 0;
  const flagged = view.flaggedCount;
  /** A card's select-all in Edit stack mode (#2309): ticks or clears that card's rows, then says how many are ticked. */
  const selectAll = (card: string, rows: readonly RowModel[]) => {
    if (!editing || rows.length === 0) return null;
    const keys = rows.map(selectionKey);
    return (
      <SelectAllCheckbox
        label={`Select all in ${card}`}
        text="Select all"
        total={keys.length}
        selected={keys.filter((k) => selected.has(k)).length}
        onChange={(all) => {
          const next = new Set(selected);
          for (const k of keys) {
            if (all) next.add(k);
            else next.delete(k);
          }
          setSelected(next);
          setAnnouncement(next.size === 0 ? 'Selection cleared' : `${next.size} selected`);
          setCountOnly(true);
          setAnnounceKey((n) => n + 1);
        }}
      />
    );
  };

  return (
    // The next tap or click anywhere here, dialogs included, clears the last message. Not in the
    // capture phase: that renders before a ticked checkbox's change is handled, which undoes the tick.
    <div
      ref={pageRef}
      onClick={() => {
        setAnnouncement('');
        setCountOnly(false);
      }}
    >
      <div className={styles.toolbar}>
        <button ref={historyOpener} type="button" onClick={() => setHistoryOpen(true)}>
          History
        </button>
        <button ref={exportOpener} type="button" onClick={() => setExportOpen(true)}>
          Export
        </button>
        <button
          ref={modeToggle}
          type="button"
          className={editing ? styles.primary : undefined}
          onClick={() => {
            setEditing((e) => !e);
            clearSelection();
          }}
        >
          {editing ? 'Done' : 'Edit stack'}
        </button>
      </div>
      <p className={styles.subtitle}>
        {view.activeCount} active · {flagged} item{flagged === 1 ? ' has' : 's have'} a note worth a look · tap any item for details
      </p>

      <div className={styles.dayBar}>
        {hasDayTypes && (
          <div role="group" aria-label="Day type" className={styles.switcher}>
            {stack.dayTypes.map((d) => (
              <button
                key={d.id}
                type="button"
                aria-pressed={d.id === view.dayType.id}
                className={d.id === view.dayType.id ? `${styles.segment} ${styles.segmentOn}` : styles.segment}
                onClick={() => setDayTypeId(d.id)}
              >
                {d.name}
              </button>
            ))}
          </div>
        )}
        <button ref={daysOpener} type="button" onClick={() => setDaysOpen(true)}>
          Edit days
        </button>
        <button ref={importOpener} type="button" onClick={() => setImportOpen(true)}>
          Import
        </button>
      </div>

      {editing && (
        <p className={styles.infoBanner} role="status">
          Editing: tap any item to change it, or tick several to move, combine into a mix, or remove them. <strong>Start</strong> moves a
          pending item into your stack.
        </p>
      )}

      {view.advisoryError !== undefined && (
        <p className={styles.muted}>Notes worth a look couldn’t be worked out for this day, so none are shown.</p>
      )}

      <section className={styles.card} aria-label="Supplemental protein">
        <h2 className={styles.cardTitle}>Supplemental protein</h2>
        <p className={styles.bigNumber}>
          {view.protein.total} <small>{view.dayType.name.toLowerCase()}</small>
        </p>
        <p className={styles.muted}>
          {[view.protein.contributors, ...view.protein.others, 'free amino acids (citrulline, taurine, glycine) aren’t counted'].join(' · ')}
        </p>
      </section>

      <section className={styles.card} aria-labelledby="supp-workout">
        <header className={styles.cardHeader}>
          <div>
            <h2 id="supp-workout" className={styles.cardTitle}>
              {hasDayTypes ? `Workout · ${view.dayType.name}` : 'Workout'}
            </h2>
            {hasDayTypes && <p className={styles.muted}>{view.workout.sessionLine}</p>}
          </div>
          <div className={styles.cardSide}>
            <span className={styles.muted}>{plural(view.workout.count)}</span>
            {hasDayTypes && !noWorkout && selectAll('Workout', view.workout.slots.flatMap((s) => s.rows))}
          </div>
        </header>
        {!hasDayTypes ? (
          <p className={styles.empty}>No day types set up yet, so workout doses aren’t shown.</p>
        ) : noWorkout ? (
          <p className={styles.empty}>Nothing workout-specific on rest days.</p>
        ) : (
          <>
            <ColumnHeader />
            {view.workout.slots.map(({ slot, rows }) => (
              <div key={slot}>
                <h3 className={styles.slotHeading}>{SLOT_LABEL[slot]}</h3>
                {rows.length === 0 ? (
                  <p className={styles.empty}>Nothing {slot}-workout</p>
                ) : (
                  <ul className={styles.list}>
                    {rows.map((r) => (
                      <Row key={r.key} row={r} onOpen={open} edit={controls(r)} />
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </>
        )}
        {hasDayTypes && (
          <button type="button" className={styles.addLink} onClick={(e) => openForm({ kind: 'add', preset: 'workout' }, e.currentTarget)}>
            + Add to this day
          </button>
        )}
      </section>

      <section className={styles.card} aria-labelledby="supp-daily">
        <header className={styles.cardHeader}>
          <div>
            <h2 id="supp-daily" className={styles.cardTitle}>
              Every day
            </h2>
            <p className={styles.muted}>By time of day, regardless of training</p>
          </div>
          <div className={styles.cardSide}>
            <span className={styles.muted}>{plural(view.daily.count)}</span>
            {selectAll('Every day', view.daily.slots.flatMap((s) => s.rows))}
          </div>
        </header>
        <ColumnHeader />
        {view.daily.slots
          .filter((s) => s.rows.length > 0)
          .map(({ slot, rows }) => (
            <div key={slot}>
              <h3 className={styles.slotHeading}>{SLOT_LABEL[slot]}</h3>
              <ul className={styles.list}>
                {rows.map((r) => (
                  <Row key={r.key} row={r} onOpen={open} edit={controls(r)} />
                ))}
              </ul>
            </div>
          ))}
        <button type="button" className={styles.addLink} onClick={(e) => openForm({ kind: 'add', preset: 'daily' }, e.currentTarget)}>
          + Add daily item
        </button>
      </section>

      {view.unscheduled.length > 0 && (
        <section className={styles.card} aria-labelledby="supp-unscheduled">
          <header className={styles.cardHeader}>
            <div>
              <h2 id="supp-unscheduled" className={styles.cardTitle}>
                Not scheduled
              </h2>
              <p className={styles.muted}>Active, but no dose applies on any day yet</p>
            </div>
            <div className={styles.cardSide}>
              <span className={styles.muted}>{plural(view.unscheduled.length)}</span>
              {selectAll('Not scheduled', view.unscheduled)}
            </div>
          </header>
          <ColumnHeader />
          <ul className={styles.list}>
            {view.unscheduled.map((r) => (
              <Row key={r.key} row={r} onOpen={open} edit={controls(r)} />
            ))}
          </ul>
        </section>
      )}

      <section className={styles.card} aria-label="Pending">
        {view.pending.length > 0 && (
          <div className={styles.pendingHeader}>
            <button
              type="button"
              className={styles.pendingToggle}
              aria-expanded={pendingOpen || editing}
              // Edit stack mode keeps Pending open, so the toggle would do nothing.
              disabled={editing}
              onClick={() => setPendingOpen((o) => !o)}
            >
              <span aria-hidden="true">{pendingOpen || editing ? '▼' : '▶'}</span> Pending · {view.pending.length}
            </button>
            {selectAll('Pending', view.pending)}
          </div>
        )}
        {(pendingOpen || editing) && view.pending.length > 0 && (
          <>
            <ColumnHeader />
            <ul className={styles.list}>
              {view.pending.map((r) => (
                <Row key={r.key} row={r} onOpen={open} edit={controls(r)} />
              ))}
            </ul>
          </>
        )}
        <button type="button" className={styles.addLink} onClick={(e) => openForm({ kind: 'add', preset: 'pending' }, e.currentTarget)}>
          + Add a pending item
        </button>
      </section>

      <p className={styles.muted}>Not medical advice.</p>

      {/* Pinned to the bottom of the window, so a message shows wherever the lifter has scrolled to. */}
      <div className={styles.pinned}>
        <p className={announcement && !countOnly ? styles.saved : styles.srOnly} aria-live="polite" data-testid="supp-announcement">
          <span key={announceKey}>{announcement}</span>
        </p>
        {editing && (writeError || rowCount > 0) && (
          <div className={styles.bulkBar} role="region" aria-label="Selected items">
            {/* The text that changes, the count, Remove's second-tap prompt and an error, has a line
                of its own above the buttons: the bar is pinned to the window's foot and grows upward,
                so no button moves under the lifter's finger as it changes (#2660). */}
            <div className={styles.bulkStatus}>
              <span>{selectedText}</span>
              <span id="supp-remove-confirm" role="status">
                {confirmRemove === removeKey && rowCount > 0 ? `Tap Remove again to remove ${plural(itemIds.length)}.` : ''}
              </span>
              {writeError && <span role="alert">{writeError}</span>}
            </div>
            <span className={styles.bulkButtons}>
              {rowCount > 0 && (
                <>
                  <button
                    ref={firstBulkButton}
                    type="button"
                    disabled={writing}
                    onClick={(e) => {
                      bulkOpener.current = e.currentTarget;
                      setDialog('move');
                    }}
                  >
                    Move to…
                  </button>
                  <button
                    type="button"
                    disabled={writing}
                    onClick={(e) => {
                      bulkOpener.current = e.currentTarget;
                      setDialog('combine');
                    }}
                  >
                    Combine into mix…
                  </button>
                  <button type="button" disabled={writing} onClick={() => void markAll('active')}>
                    Mark active
                  </button>
                  <button type="button" disabled={writing} onClick={() => void markAll('pending')}>
                    Mark pending
                  </button>
                  {/* Remove takes the whole item, every dose, so it counts items, not rows. Its label
                      and size stay put after the first tap, so the second lands on it (#2660); the
                      line above says what the second tap does, and so does its name. */}
                  <button
                    type="button"
                    className={confirmRemove === removeKey ? `${styles.removeButton} ${styles.removeArmed}` : styles.removeButton}
                    disabled={writing}
                    aria-label={confirmRemove === removeKey ? `Tap again to remove ${plural(itemIds.length)}` : undefined}
                    onClick={(e) => {
                      // The second click of a double-click isn't a second, deliberate tap.
                      if (e.detail > 1) return;
                      void removeAll();
                    }}
                  >
                    Remove
                  </button>
                </>
              )}
              <button type="button" disabled={writing} onClick={clearSelection}>
                Clear
              </button>
            </span>
          </div>
        )}
      </div>

      {dialog === 'move' && (
        <MoveDialog stack={stack} rows={selectedRows} onCancel={closeDialog} onDone={() => dialogDone(`Moved ${rowCount === 1 ? '1 row' : `${rowCount} rows`}.`)} />
      )}
      {dialog === 'combine' && (
        <CombineDialog stack={stack} rows={selectedRows} onCancel={closeDialog} onDone={dialogDone} />
      )}

      {daysOpen && (
        <DayTypesDialog
          stack={daysStack}
          onCancel={() => {
            setDaysOpen(false);
            daysOpener.current?.focus();
          }}
          onDone={(saved) => {
            setDaysOpen(false);
            setSavedDays({ against: stack, settings: saved });
            // A day type that was removed can't stay selected.
            const ids = saved.dayTypes.map((d) => d.id);
            if (!ids.includes(view.dayType.id)) setDayTypeId(ids[0] ?? '');
            setAnnouncement('Saved day types.');
            daysOpener.current?.focus();
          }}
        />
      )}

      {importOpen && (
        <ImportDialog
          stack={stack}
          onCancel={() => setImportOpen(false)}
          onDone={(added, updated = 0) => {
            setImportOpen(false);
            setAnnouncement(
              updated === 0
                ? `Imported ${plural(added)}.`
                : added === 0
                  ? `Updated ${plural(updated)}.`
                  : `Imported ${plural(added)} and updated ${plural(updated)}.`,
            );
          }}
        />
      )}
      {exportOpen && (
        <ExportDialog
          stack={stack}
          onClose={() => {
            setExportOpen(false);
            exportOpener.current?.focus();
          }}
        />
      )}
      {historyOpen && (
        <HistoryDialog
          stack={stack}
          initialDate={historyDate}
          onClose={() => {
            setHistoryOpen(false);
            // Opened from a link: drop the date from the address, so a reload doesn't reopen it.
            // The native call, which Next.js syncs with its router: `router.replace` would render the
            // page again for the new search params, remounting it and losing focus.
            if (historyDate !== undefined) window.history.replaceState(null, '', '/supplements');
            historyOpener.current?.focus();
          }}
        />
      )}

      {openItem && (
        <SupplementDetail
          stack={stack}
          item={openItem}
          dayTypeId={view.dayType.id}
          notes={view.notesByItem.get(openItem.id) ?? []}
          onClose={() => {
            setOpenId(null);
            opener.current?.focus();
          }}
          onEdit={() => openForm({ kind: 'edit', item: openItem }, opener.current)}
          onReplace={() => openForm({ kind: 'replace', item: openItem }, opener.current)}
          onSplit={(message) => {
            // The mix's row goes with it, so focus moves to the page's Edit stack button.
            setOpenId(null);
            setAnnouncement(message);
            afterClose.current = modeToggle.current;
          }}
        />
      )}

      {form && (
        <SupplementForm
          stack={stack}
          mode={form}
          dayTypeId={view.dayType.id}
          fromDetails={openItem !== undefined}
          onCancel={() => {
            setForm(null);
            // Cancel returns to the detail panel when the form came from one; from Edit stack mode there's none, so back to the row.
            if (!openItem) formOpener.current?.focus();
          }}
          onDismiss={(done) => {
            setForm(null);
            setOpenId(null);
            if (done) setAnnouncement(done);
            // The add button, or for an edit the row whose panel it came from. A replace moves or
            // removes that row, so focus goes to the Edit stack toggle, which stays.
            afterClose.current = form.kind === 'replace' ? modeToggle.current : formOpener.current;
          }}
        />
      )}
    </div>
  );
}
