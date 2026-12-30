import type { LiftModificationRef, LiftModificationResponse } from '@lifting-logbook/types';
import { groupIntervalRounds, liftSets, planLift, type StagePlan } from '../workoutPlan';
import { modificationIds, setKey } from './sets';
import type { LiftData, LoggedSet, WorkingSetData } from './types';

// A lift occurrence's modification toggles in the logger (#1152, #1153, #1155), and the plan an
// `own` toggle gives it.

/**
 * A lift's modifications as the logger has them: the list, `null` when the read failed (the toggles
 * hide and sets log without them), or `undefined` while it runs.
 */
export type ModificationList = readonly LiftModificationResponse[] | null | undefined;

/** `ids` with `id` toggled. Turning on one with its own max turns off any other: a set can have one. */
export function toggleModification(
  ids: readonly string[],
  id: string,
  modifications: readonly Pick<LiftModificationResponse, 'id' | 'maxMode'>[],
): string[] {
  if (ids.includes(id)) return ids.filter((x) => x !== id);
  const ownMax = (x: string) => modifications.find((m) => m.id === x)?.maxMode === 'own';
  return [...ids.filter((x) => !(ownMax(id) && ownMax(x))), id];
}

/**
 * ` · Wide grip, Paused` for a logged set with modifications, `''` for one without, so a set
 * reads `65 lbs × 10 · Wide grip` (#1152). Moved from apps/web for the mobile logger (#3107).
 */
export function modificationSuffix(record: { modifications?: readonly LiftModificationRef[] } | undefined): string {
  const names = (record?.modifications ?? []).map((m) => (m.amount === undefined ? m.name : `${m.name} ${m.amount} lb`));
  return names.length > 0 ? ` · ${names.join(', ')}` : '';
}

/** `byLift` with each of `lifts` set to `list(lift)`. */
export function withLists(
  byLift: ReadonlyMap<string, LiftModificationResponse[] | null>,
  lifts: readonly string[],
  list: (lift: string) => LiftModificationResponse[] | null,
): ReadonlyMap<string, LiftModificationResponse[] | null> {
  const next = new Map(byLift);
  for (const lift of lifts) next.set(lift, list(lift));
  return next;
}

/** `list` with `modification` added, in place of any copy of it a refresh already brought. */
export function withModificationAdded(
  list: readonly LiftModificationResponse[] | null | undefined,
  modification: LiftModificationResponse,
): LiftModificationResponse[] {
  return [...(list ?? []).filter((m) => m.id !== modification.id), modification];
}

/** Two id lists hold the same ids. */
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

/**
 * The ids a lift occurrence's toggles start from when the lifter hasn't changed them: `saved`, the
 * toggles saved on this device, then its last logged set's, then the slot's start-on list (#1155).
 *
 * The saved toggle comes first: logging a set clears it, so one that's left was changed after the
 * occurrence's last log on this device. The draft is local, so a set logged since on another device
 * doesn't clear it, and this device's toggle still wins.
 */
export function startingModifications(
  lift: LiftData,
  saved: string[] | null,
  loggedSets: ReadonlyMap<string, LoggedSet>,
): string[] {
  if (saved) return saved;
  const lastLogged = [...lift.workingSets]
    .reverse()
    .map((ws) => loggedSets.get(setKey(lift, ws.setNum)))
    .find((record) => record !== undefined);
  return lastLogged ? modificationIds(lastLogged) : lift.startOn ?? [];
}

/**
 * The ids on for a lift occurrence's next set, from the ids `chosen`, limited to the modifications
 * still listed. Until the list loads the toggles are hidden and can't have changed, so a set logged
 * then takes the ids it starts from as they are, and the API checks them. That can carry an archived
 * one the loaded list would drop (the API accepts it, as it does on an edit); the next set, once the
 * list is in, drops it. A failed fetch sends none, and says so.
 */
export function activeModifications(listed: ModificationList, chosen: readonly string[]): string[] {
  if (listed === null) return [];
  return listed === undefined ? [...chosen] : chosen.filter((id) => listed.some((m) => m.id === id));
}

/**
 * The amount a modification that takes one starts at, as the amount field shows it: the last
 * logged set of the lift occurrence that had the modification on with an amount, else the
 * modification's default, else blank (#2157).
 */
export function startingAmount(
  lift: LiftData,
  modification: Pick<LiftModificationResponse, 'id' | 'defaultAmount'>,
  loggedSets: ReadonlyMap<string, LoggedSet>,
): string {
  for (const ws of [...lift.workingSets].reverse()) {
    const ref = loggedSets.get(setKey(lift, ws.setNum))?.modifications?.find((m) => m.id === modification.id);
    if (ref?.amount !== undefined) return String(ref.amount);
  }
  return modification.defaultAmount === null || modification.defaultAmount === undefined
    ? ''
    : String(modification.defaultAmount);
}

/**
 * What a new set sends as `modificationAmounts`: the typed amount of each active modification that
 * takes one. A blank field saves as no amount, and an entry that isn't a number of 0 or more is
 * left out, so the set logs without it rather than failing on it. Empty when nothing is sent.
 */
export function amountsToSend(
  listed: ModificationList,
  active: readonly string[],
  typed: Readonly<Record<string, string>>,
): Record<string, number> {
  const sent: Record<string, number> = {};
  for (const m of listed ?? []) {
    const text = typed[m.id]?.trim();
    if (!m.takesAmount || !active.includes(m.id) || !text) continue;
    const amount = Number(text);
    if (Number.isFinite(amount) && amount >= 0) sent[m.id] = amount;
  }
  return sent;
}

/**
 * The typed amounts a logged set doesn't hold (#2293): one for a modification the set was logged
 * without, or one that differs from the set's. A blank field matches a set with no amount.
 */
export function amountsNotLogged(
  typed: Readonly<Record<string, string>>,
  record: Pick<LoggedSet, 'modifications'>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(typed).filter(([id, text]) => {
      const ref = record.modifications?.find((m) => m.id === id);
      const amount = text.trim() === '' ? undefined : Number(text);
      return !ref || ref.amount !== amount;
    }),
  );
}

/** The modification with its own max that's on, if any (at most one is). */
export function ownModification(
  listed: ModificationList,
  active: readonly string[],
): LiftModificationResponse | undefined {
  return listed?.find((m) => m.maxMode === 'own' && active.includes(m.id));
}

/**
 * The own max the lift plans from, if any. Before the lift's list loads, the ids it starts from are
 * already what a set logs, so one of them with a max plans the set: the page reads maxes only for
 * modifications whose mode is `own`. Without this, a set logged in that window would send the
 * modification with the lift's weight, and start its max from it. Not before mount (`mounted`),
 * since those ids can come from the device's storage, which a server render can't read.
 */
export function ownMaxFor(
  listed: ModificationList,
  active: readonly string[],
  ownMaxes: Readonly<Record<string, number>> | null,
  mounted: boolean,
): number | undefined {
  if (listed === undefined) {
    if (!mounted) return undefined;
    const id = active.find((m) => ownMaxes?.[m] !== undefined);
    return id === undefined ? undefined : ownMaxes?.[id];
  }
  const own = ownModification(listed, active);
  return own ? ownMaxes?.[own.id] : undefined;
}

/**
 * Says which max the lift planned from while an `own` toggle is on, and why when it's the lift's.
 * `name` is what to call the lift, since `lift.lift` can be a stored id (#1760).
 */
export function ownMaxNote(
  lift: LiftData,
  own: Pick<LiftModificationResponse, 'id' | 'name'> | undefined,
  ownMaxes: Readonly<Record<string, number>> | null,
  name: string,
): string | null {
  if (!own || !lift.plan) return null;
  if (ownMaxes === null) return `${own.name}'s own max didn't load, so this plans from ${name}'s.`;
  if (ownMaxes[own.id] === undefined) {
    return `${own.name} has no max of its own yet, so this plans from ${name}'s. Sets logged with it start one when maxes next move.`;
  }
  return `Planned from ${own.name}'s own max.`;
}

/**
 * The lift as it plans now (#1153): from `ownMax`, an `own` modification's max, when there is one,
 * otherwise as the page planned it, from the lift's. Only the sets not yet logged change; a logged
 * one shows what it recorded. A lift with no spec row (focus work, an added lift) keeps its sets.
 *
 * A bodyweight lift's drop stages cut the added load and keep the day's `bodyWeight` (#1741). The
 * page plans them only with a weigh-in it already has, so with no `ownMax` the stages alone are
 * re-planned from the current body weight, which the weigh-in gate can set after the page loaded.
 */
export function replanLift(lift: LiftData, ownMax: number | undefined, bodyWeight?: number | null): LiftData {
  if (!lift.plan) return lift;
  const dayBodyWeight = lift.isBodyweightComponent && bodyWeight != null ? bodyWeight : undefined;
  if (ownMax === undefined && dayBodyWeight === undefined) return lift;
  const { warmUpSets, workSets } = liftSets(
    groupIntervalRounds(
      planLift(lift.plan.spec, lift.plan.liftMax, {
        ...(ownMax !== undefined && { ownMax }),
        progression: lift.plan.progression,
        ...(dayBodyWeight !== undefined && { bodyWeight: dayBodyWeight }),
        ...(lift.plan.unit !== undefined && { unit: lift.plan.unit }),
      }),
      lift.groupTiming,
    ),
  );
  return {
    ...lift,
    ...(ownMax !== undefined && { warmUpSets }),
    // A `double` lift re-plans its reps as well as its load (#1211), and a staged set its stages (#1741).
    workingSets: lift.workingSets.map((ws) => {
      const p = workSets.find((w) => w.setNum === ws.setNum);
      if (!p) return ws;
      return withStagePlan(ownMax === undefined ? ws : { ...ws, totalLoad: p.totalLoad, reps: p.reps }, p.stagePlan);
    }),
  };
}

/** `ws` with the stages its re-plan gives it, or none when it gives none (a drop plan at the floor). */
function withStagePlan(ws: WorkingSetData, stagePlan: StagePlan | undefined): WorkingSetData {
  if (stagePlan) return { ...ws, stagePlan };
  const rest = { ...ws };
  delete rest.stagePlan;
  return rest;
}

/** A toggle offered while editing a logged set. */
export type EditChoice = Pick<LiftModificationResponse, 'id' | 'name' | 'description' | 'maxMode'>;

/**
 * The toggles offered while editing a logged set: the lift's, plus any the set names that are no
 * longer listed (archived), so the lifter can take them off. None when the lift's list didn't load.
 * A ref doesn't carry its mode, so an archived one reads as `none` here; if it had its own max and
 * the lifter turns on another, the API's `one-own-modification` message says why the save failed.
 */
export function editChoices(
  modifications: ModificationList,
  loggedRecord: LoggedSet | undefined,
): EditChoice[] {
  if (!modifications) return [];
  return [
    ...modifications,
    ...(loggedRecord?.modifications ?? [])
      .filter((r) => !modifications.some((m) => m.id === r.id))
      .map((r) => ({ id: r.id, name: r.name, description: '', maxMode: 'none' as const })),
  ];
}

/**
 * What an edit of a logged set sends for its modifications. `before` are the set's own ids. The ids
 * are sent only when changed (`changed`), so an edit that leaves them alone sends what it always
 * did; an empty list clears them. They are limited to the toggles showing, so one removed elsewhere
 * since Edit was clicked (and gone from the refreshed list) isn't sent again with no button left to
 * turn it off. With no list there are no edit toggles, and the set's own ids stand.
 */
export function editedModifications(
  modifications: ModificationList,
  chosenIds: readonly string[],
  choices: readonly Pick<EditChoice, 'id'>[],
  loggedRecord: LoggedSet,
): { before: string[]; changed: boolean; sent: string[] } {
  const before = modificationIds(loggedRecord);
  const chosen = modifications ? chosenIds.filter((id) => choices.some((m) => m.id === id)) : [...chosenIds];
  const changed = !sameIds(chosen, before);
  return { before, changed, sent: changed ? chosen : [] };
}

/**
 * The modifications a write sends that the set doesn't already carry (`known`, on an edit): the
 * only ones an uncoded 400 can be about having been removed elsewhere (#1152). The API accepts a
 * set's own even when archived, and an archived one is never in the list.
 */
export function modificationsAdded(sent: readonly string[], known: readonly string[] = []): string[] {
  return sent.filter((id) => !known.includes(id));
}
