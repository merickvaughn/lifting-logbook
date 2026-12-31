import { isWorkoutSlot } from '@lifting-logbook/core';
import type { SupplementItem, SupplementSlot } from '@lifting-logbook/types';
import { SUPPLEMENT_SLOTS } from '@lifting-logbook/types/values';
import { SLOT_OPTION_LABEL } from './supplementForm';
import type { RowModel, Stack } from './supplementsView';

// Edit stack's Move and Combine rules (#1410, #2314, #2345, #2667), moved from the web's
// BulkDialogs for the phone's Edit stack (#3306), so both clients ask and say the same.

/** A row's identity for an Edit stack tick: the row, plus the slot and status it showed when ticked. */
export const selectionKey = (r: RowModel): string => `${r.key}|${r.slot ?? ''}|${r.item.status}`;

const plural = (n: number) => `${n} item${n === 1 ? '' : 's'}`;

/** What the selection bar says is ticked: `2 selected`, or `3 rows selected (2 items)` when an item has several rows. */
export const selectedText = (rows: number, items: number): string =>
  rows === items ? `${rows} selected` : `${rows} rows selected (${plural(items)})`;

/** What Mark active or Mark pending says it did. */
export const markedText = (items: number, status: 'active' | 'pending'): string => `Marked ${plural(items)} ${status}.`;

/** What Remove says it did, and what its first tap asks. */
export const removedText = (items: number): string => `Removed ${plural(items)}.`;
export const removeAgainText = (items: number): string => `Tap Remove again to remove ${plural(items)}.`;

/** What Start on a pending row says it did. */
export const startedText = (name: string): string => `Started ${name}.`;

/** The items the rows are of, each once, in row order. */
const bulkItems = (rows: readonly RowModel[]): SupplementItem[] => [...new Map(rows.map((r) => [r.item.id, r.item])).values()];

/** When an item is taken, for the Combine choice: "Morning, Pre-workout", or "no set time". */
export const slotTimes = (item: { doses: { slot: SupplementSlot }[] }): string =>
  [...new Set(item.doses.map((d) => SLOT_OPTION_LABEL[d.slot]))].join(', ') || 'no set time';

/** "A", "A and B", "A, B and C". */
export const listNames = (names: readonly string[]): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** The slots a dose can move to: a workout dose needs a day type to show on, so with none only the daily ones. */
export const moveSlots = (stack: Stack): SupplementSlot[] =>
  stack.dayTypes.length > 0 ? [...SUPPLEMENT_SLOTS] : SUPPLEMENT_SLOTS.filter((s) => !isWorkoutSlot(s));

/**
 * The slots the rows are in, among those they can move to, in row order. Move starts at the first,
 * so the lifter needn't find it; with several, the dialog says it shows the first row's.
 */
export const rowSlots = (rows: readonly RowModel[], slots: readonly SupplementSlot[]): SupplementSlot[] => [
  ...new Set(rows.flatMap((r) => (r.slot !== undefined && slots.includes(r.slot) ? [r.slot] : []))),
];

/**
 * `Move to…`: each row is one time an item is taken (a dose, after FHIR Dosage), so only those doses
 * move, named by position in one `doses/move`. An item can have two doses in one slot on different
 * day types; moving "the item's doses in that slot" would move both. The error is what to say
 * instead of sending.
 */
export function moveRequest(
  rows: readonly RowModel[],
  slot: SupplementSlot,
  dayTypes: string[],
): { error: string } | { body: { itemIds: string[]; doses: { itemId: string; index: number; slot: SupplementSlot }[]; to: SupplementSlot; dayTypes: string[] } } {
  if (isWorkoutSlot(slot) && dayTypes.length === 0) return { error: `Pick at least one day type for ${SLOT_OPTION_LABEL[slot]}.` };
  const doses = rows.flatMap((r) =>
    r.slot !== undefined && r.doseIndex !== undefined ? [{ itemId: r.item.id, index: r.doseIndex, slot: r.slot }] : [],
  );
  if (doses.length === 0) return { error: 'None of the selected items has a time to move.' };
  return { body: { itemIds: [...new Set(doses.map((d) => d.itemId))], doses, to: slot, dayTypes } };
}

export const MOVE_FAILED = 'Couldn’t move them. Nothing was changed; your choices are still here, so try again.';

/** The title of Move: `Move 3 rows`. */
export const moveTitle = (rows: number) => `Move ${rows} row${rows === 1 ? '' : 's'}`;

/** What Move says it did. */
export const movedText = (rows: number) => `Moved ${rows === 1 ? '1 row' : `${rows} rows`}.`;

/**
 * What `Combine into mix…` does with the ticked rows, worked out once:
 * - `pick`: one plain item and several mixes on the page, none chosen yet (#2314);
 * - `add`: a mix to add the rest to (one ticked, or the one mix the lone item can join);
 * - `create`: two or more items and no mix among them (#2345);
 * - `needSecond`: nothing to combine (one item and no mix on the page, or a mix ticked alone).
 *
 * `pickedId` is the mix chosen in `pick`. With several mixes none is chosen for the lifter, so a
 * quick submit can't add to the wrong one.
 */
export interface CombinePlan {
  mode: 'pick' | 'add' | 'create' | 'needSecond';
  items: SupplementItem[];
  /** The one plain item ticked, which can join a mix on the page. */
  lone?: SupplementItem | undefined;
  /** The mixes the lone item can join. */
  mixes: SupplementItem[];
  /** The mix the others join. */
  target?: SupplementItem | undefined;
  /** What joins the target. */
  joining: SupplementItem[];
  /** The mixes among what joins: their parts move in, and they go. */
  merged: SupplementItem[];
}

export function combinePlan(stack: Stack, rows: readonly RowModel[], pickedId: string | undefined): CombinePlan {
  const items = bulkItems(rows);
  const lone = items.length === 1 && items[0]?.parts === undefined ? items[0] : undefined;
  const mixes = lone ? stack.items.filter((i) => i.parts !== undefined) : [];
  const target = mixes.length > 1 ? mixes.find((m) => m.id === pickedId) : (mixes[0] ?? items.find((i) => i.parts !== undefined));
  const joining = items.filter((i) => i !== target);
  const merged = joining.filter((i) => i.parts !== undefined);
  const mode = mixes.length > 1 && !target ? 'pick' : target && joining.length > 0 ? 'add' : !target && items.length > 1 ? 'create' : 'needSecond';
  return { mode, items, lone, mixes, target, joining, merged };
}

/** Combine's title and the line under it. */
export function combineHeading(plan: CombinePlan): { title: string; subtitle: string } {
  const { mode, lone, target, joining, items } = plan;
  return {
    title: { pick: 'Add to a mix', add: `Add to ${target?.name}`, create: 'Combine into a mix', needSecond: 'Combine into a mix' }[mode],
    subtitle: {
      pick: `Pick the mix ${lone?.name} joins; totals and overlaps still count each one.`,
      add: `${listNames(joining.map((i) => i.name))} ${joining.length === 1 ? 'joins' : 'join'} ${target?.name}; totals and overlaps still count each one.`,
      create: `${items.map((i) => i.name).join(', ')} become one row; totals and overlaps still count each one.`,
      // No items: a re-read unticked them while the dialog was open.
      needSecond: items[0] ? `${items[0].name} needs something to combine with.` : 'Nothing ticked is left to combine.',
    }[mode],
  };
}

/** The items in the order a new mix is sent: `anchor` first, as the mix takes its doses and place. */
export const anchorFirst = (items: readonly SupplementItem[], anchor: SupplementItem | undefined): SupplementItem[] =>
  [...items].sort((a, b) => Number(b === anchor) - Number(a === anchor));

/** Which item a new mix takes its doses and times from: the first listed until the lifter picks another. */
export const anchorText = (items: readonly SupplementItem[], anchor: SupplementItem | undefined): string =>
  `The mix takes the doses and times of ${anchor?.name}, ${anchor === items[0] ? 'the first listed unless you choose another' : 'the one you chose'}.`;

/** What Combine says it did. */
export function combinedText(plan: CombinePlan): string {
  const { mode, target, joining, items } = plan;
  return mode === 'add' && target
    ? `Added ${joining.length === 1 ? listNames(joining.map((i) => i.name)) : `${joining.length} items`} to ${target.name}.`
    : `Combined ${items.length} items into a mix.`;
}

/**
 * What Combine says when the write fails. A lost response can hide a write that went through, so it
 * asks the lifter to check what they see first: the web's `page`, the phone's `list`.
 */
export function combineFailedText(plan: CombinePlan, where: 'page' | 'list' = 'page'): string {
  return plan.mode === 'add' && plan.target
    ? `Couldn’t add them to ${plan.target.name}. Check the ${where}, then try again.`
    : `Couldn’t combine them. The name is still here; check the ${where}, then try again.`;
}
