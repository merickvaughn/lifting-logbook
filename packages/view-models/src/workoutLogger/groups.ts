import { GROUP_KIND_LABELS, groupKindOf, liftOccurrenceKey, type GroupKind } from '@lifting-logbook/core';
import { withAddedSets, type DayState } from './dayEdits';
import { occurrenceKey, setKey } from './sets';
import type { DayPairing, LiftData, LoggedSet, WorkingSetData, WorkoutDayEdits } from './types';

// The day's supersets and circuits in the logger (#1744): which lifts are done together, round by
// round, and where each came from. Complexes are slots of their own (#1496) and aren't in here.

/**
 * Where a group comes from, which decides what **Ungroup** does: `row`, the program's row
 * (#1739), which the logger doesn't ungroup (#1846); `day`, a program-day group (#1743), ungrouped
 * for this workout or for every Day *N*; `workout`, a pairing made for this workout only.
 */
export type GroupSource = 'row' | 'day' | 'workout';

/** A superset or circuit of the day, as the logger shows it on one card. */
export interface LoggerGroup<L = LiftData> {
  /** The letter it is shown with: "Superset A". */
  label: string;
  /**
   * Its identity, which every set logged in it carries as `setGroup` and a pairing kept on the
   * device is stored under. A planned group's is its letter. A group made for this workout keeps
   * the tag it was made with, whatever letter it is shown with: the API letters the planned groups
   * anew when one is added or opted out of, and may give one the same letter (#1744).
   */
  tag: string;
  kind: GroupKind;
  source: GroupSource;
  /** The program-day group's id, for a `day` group. */
  dayGroupId?: string;
  /** Its lifts, in the day's order, which is the order each round goes in. */
  members: L[];
}

/** What grouping reads of a workout lift. */
export interface GroupableLift {
  lift: string;
  occurrence?: number | undefined;
  /** The group the workout plans the lift in (`WorkoutLiftResponse.group`). */
  group?: string | undefined;
  dayGroupId?: string | undefined;
  /** The lift whose slot it took through a swap, which a pairing may still name. */
  replaces?: string | undefined;
  replacesOccurrence?: number | undefined;
  /** Focus work, which is never grouped. */
  focus?: unknown;
}

const LETTERS = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));

/** The tags of `lift`'s logged sets, today's added sets included. */
function loggedTags(lift: LiftData, state: DayState): Set<string> {
  const tags = new Set<string>();
  for (const ws of withAddedSets(lift, state.dayEdits).workingSets) {
    const tag = state.loggedSets.get(setKey(lift, ws.setNum))?.setGroup;
    if (tag) tags.add(tag);
  }
  return tags;
}

/** A pairing member's key, as a lift occurrence's. */
const memberKey = (member: DayPairing['members'][number]) => liftOccurrenceKey(member.lift, member.occurrence);

/**
 * The groups of `lifts`, each lift in at most one. A group the workout plans (a row's or a
 * program-day group, by `group`) comes first. Then, among the lifts left, a group made for this
 * workout, by its tag: on the device that made it, the pairing kept there names its lifts, a
 * pairing member's swapped-in lift included; elsewhere, or once the pairing is gone, the tag the
 * lifts' logged sets carry (`tagsOf`). So the device that made a pairing groups by it even where a
 * set logged earlier carries another tag. A tag a planned group's letter also uses still makes its
 * group, shown with a letter no planned group uses. A group with fewer than two lifts groups
 * nothing. Focus work is never grouped.
 */
export function groupLifts<L extends GroupableLift>(
  lifts: readonly L[],
  tagsOf: (lift: L) => Iterable<string>,
  pairings: readonly DayPairing[],
): LoggerGroup<L>[] {
  const planned = new Map<string, LoggerGroup<L>>();
  const taken = new Set<string>();
  for (const lift of lifts) {
    if (lift.focus || lift.group === undefined) continue;
    const group = planned.get(lift.group) ?? {
      label: lift.group,
      tag: lift.group,
      kind: 'superset' as GroupKind,
      source: lift.dayGroupId === undefined ? ('row' as const) : ('day' as const),
      ...(lift.dayGroupId !== undefined && { dayGroupId: lift.dayGroupId }),
      members: [],
    };
    group.members.push(lift);
    planned.set(lift.group, group);
    taken.add(liftOccurrenceKey(lift.lift, lift.occurrence));
  }
  const paired = new Map<string, string>();
  for (const pairing of pairings) {
    for (const member of pairing.members) paired.set(memberKey(member), pairing.label);
  }
  const made = new Map<string, LoggerGroup<L>>();
  for (const lift of lifts) {
    const key = liftOccurrenceKey(lift.lift, lift.occurrence);
    if (lift.focus || taken.has(key)) continue;
    const swapped = lift.replaces === undefined ? undefined : liftOccurrenceKey(lift.replaces, lift.replacesOccurrence);
    const tag = paired.get(key) ?? (swapped === undefined ? undefined : paired.get(swapped)) ?? [...tagsOf(lift)][0];
    if (tag === undefined) continue;
    const group = made.get(tag) ?? { label: tag, tag, kind: 'superset' as GroupKind, source: 'workout' as const, members: [] };
    group.members.push(lift);
    made.set(tag, group);
    taken.add(key);
  }
  const shown = [...planned.values()].filter((g) => g.members.length >= 2);
  const kept = [...made.values()].filter((g) => g.members.length >= 2);
  const used = new Set(shown.map((g) => g.label));
  const tags = new Set(kept.map((g) => g.tag));
  for (const group of kept) {
    const label = used.has(group.tag) ? LETTERS.find((l) => !used.has(l) && !tags.has(l)) : group.tag;
    if (label === undefined) continue;
    used.add(label);
    shown.push({ ...group, label });
  }
  return shown.map((g) => ({ ...g, kind: groupKindOf(g.members.length) }));
}

/** The day's groups by {@link groupLifts}: the lifts as the logger shows them, today's edits included. */
export function dayGroups(lifts: readonly LiftData[], state: DayState): LoggerGroup[] {
  return groupLifts(lifts, (lift) => loggedTags(lift, state), state.dayEdits.pairings ?? []);
}

/** A workout lift as the workout response gives it, which is all {@link dayGroupLetters} reads. */
export interface GroupingLift extends GroupableLift {
  /** Its logged sets, each with the group it was done in, if any. */
  sets: readonly { setNum: number; setGroup?: string | undefined }[];
}

/**
 * Each lift's group letter by {@link groupLifts}, index-aligned with `lifts`, `undefined` for a lift
 * in none: the groups the logger's card shows, a pairing kept on the device in `dayEdits` included,
 * so the rest timer runs the same groups round by round (#1744).
 */
export function dayGroupLetters(lifts: readonly GroupingLift[], dayEdits: WorkoutDayEdits): (string | undefined)[] {
  const tagsOf = (lift: GroupingLift) => lift.sets.flatMap((s) => (s.setGroup ? [s.setGroup] : []));
  const letterOf = new Map<GroupingLift, string>();
  for (const group of groupLifts(lifts, tagsOf, dayEdits.pairings ?? [])) {
    for (const member of group.members) letterOf.set(member, group.label);
  }
  return lifts.map((lift) => letterOf.get(lift));
}

/**
 * The program day a workout is, from 1, as the program editor numbers its days: the place of the
 * workout's `offset` among the distinct offsets of the program's rows (#1744). Leangains plans
 * offsets 0, 2 and 4, which are Days 1, 2 and 3. `undefined` for an offset no row is on.
 */
export function programDayNumber(specs: readonly { offset: number }[], offset: number): number | undefined {
  const offsets = [...new Set(specs.map((s) => s.offset))].sort((a, b) => a - b);
  const at = offsets.indexOf(offset);
  return at === -1 ? undefined : at + 1;
}

/** "Superset A", "Circuit B". */
export function groupTitle(group: Pick<LoggerGroup, 'kind' | 'label'>): string {
  return `${GROUP_KIND_LABELS[group.kind]} ${group.label}`;
}

/**
 * The tag for a pairing made now: the first letter from A to Z that no planned group, no logged
 * set, no pairing of the day and no group's shown letter uses, so it can't join another group on
 * reload and is shown as itself. `undefined` once all 26 are used.
 */
export function nextGroupLabel(lifts: readonly LiftData[], state: DayState): string | undefined {
  const used = new Set<string>();
  for (const lift of lifts) {
    if (lift.group) used.add(lift.group);
    for (const tag of loggedTags(lift, state)) used.add(tag);
  }
  for (const pairing of state.dayEdits.pairings ?? []) used.add(pairing.label);
  for (const group of dayGroups(lifts, state)) used.add(group.label);
  return LETTERS.find((letter) => !used.has(letter));
}

/** One set of a group's round: the member it belongs to and the set. */
export interface RoundSet {
  lift: LiftData;
  set: WorkingSetData;
}

/**
 * The group's sets in the order they are done: round *k* is each member's *k*th set, in the
 * members' order. A member with fewer sets drops out of the later rounds. `members` are the lifts as
 * the logger shows them, with today's added sets.
 */
export function groupRounds(members: readonly LiftData[]): RoundSet[][] {
  const rounds = Math.max(0, ...members.map((m) => m.workingSets.length));
  return Array.from({ length: rounds }, (_, k) =>
    members.flatMap((lift) => {
      const set = lift.workingSets[k];
      return set ? [{ lift, set }] : [];
    }),
  );
}

/**
 * The group's members' logged sets that carry any `setGroup`, by `setKey`: what **Ungroup** clears,
 * so a reload doesn't group the lifts again. Any tag, not only the group's own: a set logged while
 * the API lettered the group otherwise still carries the old letter (#1744).
 */
export function taggedSets(group: LoggerGroup, state: DayState): { key: string; set: LoggedSet }[] {
  return group.members.flatMap((lift) =>
    withAddedSets(lift, state.dayEdits).workingSets.flatMap((ws) => {
      const key = setKey(lift, ws.setNum);
      const set = state.loggedSets.get(key);
      return set?.setGroup ? [{ key, set }] : [];
    }),
  );
}

/** `edits` with a pairing for this workout only. */
export function withPairing(edits: WorkoutDayEdits, pairing: DayPairing): WorkoutDayEdits {
  return { ...edits, pairings: [...(edits.pairings ?? []).filter((p) => p.label !== pairing.label), pairing] };
}

/** `edits` without the pairing tagged `tag`. */
export function withoutPairing(edits: WorkoutDayEdits, tag: string): WorkoutDayEdits {
  const pairings = (edits.pairings ?? []).filter((p) => p.label !== tag);
  if (pairings.length > 0) return { ...edits, pairings };
  const next = { ...edits };
  delete next.pairings;
  return next;
}

/**
 * The logger's positions, for its lift navigation: each lift on its own, or a group at its first
 * member's place, so a group is one position (#1744). `index` is a lift's place in `lifts`.
 */
export type LoggerPosition = { kind: 'lift'; index: number } | { kind: 'group'; group: LoggerGroup; index: number };

export function loggerPositions(lifts: readonly LiftData[], groups: readonly LoggerGroup[]): LoggerPosition[] {
  const groupOf = new Map<string, LoggerGroup>();
  for (const group of groups) for (const member of group.members) groupOf.set(occurrenceKey(member), group);
  const placed = new Set<LoggerGroup>();
  return lifts.flatMap((lift, index): LoggerPosition[] => {
    const group = groupOf.get(occurrenceKey(lift));
    if (!group) return [{ kind: 'lift', index }];
    if (placed.has(group)) return [];
    placed.add(group);
    return [{ kind: 'group', group, index }];
  });
}
