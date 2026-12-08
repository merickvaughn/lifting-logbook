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
export interface LoggerGroup {
  /** Its letter, which every set logged in it carries as `setGroup`. */
  label: string;
  kind: GroupKind;
  source: GroupSource;
  /** The program-day group's id, for a `day` group. */
  dayGroupId?: string;
  /** Its lifts, in the day's order, which is the order each round goes in. */
  members: LiftData[];
}

const LETTERS = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));

/** The labels of `lift`'s logged sets, today's added sets included. */
function loggedLabels(lift: LiftData, state: DayState): Set<string> {
  const labels = new Set<string>();
  for (const ws of withAddedSets(lift, state.dayEdits).workingSets) {
    const label = state.loggedSets.get(setKey(lift, ws.setNum))?.setGroup;
    if (label) labels.add(label);
  }
  return labels;
}

/** A pairing member's key, as a lift occurrence's. */
const memberKey = (member: DayPairing['members'][number]) => liftOccurrenceKey(member.lift, member.occurrence);

/**
 * The day's groups, each lift in at most one. A group the workout plans (a row's or a program-day
 * group, by the response's `group`) comes first. Then, among the lifts left, the lifts whose logged
 * sets carry one label, or that a pairing made on this device for this workout names: the pairing
 * holds a group until a set is logged, and the sets' `setGroup` after, on any device (#1744). A label
 * with fewer than two lifts left groups nothing. Focus work is never grouped.
 */
export function dayGroups(lifts: readonly LiftData[], state: DayState): LoggerGroup[] {
  const groups = new Map<string, LoggerGroup>();
  const taken = new Set<string>();
  for (const lift of lifts) {
    if (lift.focus || lift.group === undefined) continue;
    const group = groups.get(lift.group) ?? {
      label: lift.group,
      kind: 'superset' as GroupKind,
      source: lift.dayGroupId === undefined ? ('row' as const) : ('day' as const),
      ...(lift.dayGroupId !== undefined && { dayGroupId: lift.dayGroupId }),
      members: [],
    };
    group.members.push(lift);
    groups.set(lift.group, group);
    taken.add(occurrenceKey(lift));
  }
  const planned = new Set(groups.keys());
  const paired = new Map<string, string>();
  for (const pairing of state.dayEdits.pairings ?? []) {
    for (const member of pairing.members) paired.set(memberKey(member), pairing.label);
  }
  for (const lift of lifts) {
    const key = occurrenceKey(lift);
    if (lift.focus || taken.has(key)) continue;
    const label = paired.get(key) ?? [...loggedLabels(lift, state)][0];
    if (label === undefined || planned.has(label)) continue;
    const group = groups.get(label) ?? { label, kind: 'superset' as GroupKind, source: 'workout' as const, members: [] };
    group.members.push(lift);
    groups.set(label, group);
    taken.add(key);
  }
  return [...groups.values()]
    .filter((g) => g.members.length >= 2)
    .map((g) => ({ ...g, kind: groupKindOf(g.members.length) }));
}

/** A workout lift as the workout response gives it, which is all {@link dayGroupLetters} reads. */
export interface GroupingLift {
  lift: string;
  occurrence?: number | undefined;
  /** `WorkoutLiftResponse.group`: the group the workout plans the lift in. */
  group?: string | undefined;
  dayGroupId?: string | undefined;
  /** Its logged sets, each with the group it was done in, if any. */
  sets: readonly { setNum: number; setGroup?: string | undefined }[];
}

/**
 * Each lift's group letter by {@link dayGroups}, index-aligned with `lifts`, `undefined` for a lift
 * in none: the groups the logger's card shows, a pairing kept on the device in `dayEdits` included,
 * so the rest timer runs the same groups round by round (#1744).
 */
export function dayGroupLetters(lifts: readonly GroupingLift[], dayEdits: WorkoutDayEdits): (string | undefined)[] {
  const asLogged: LiftData[] = lifts.map(({ lift, occurrence, group, dayGroupId, sets }) => ({
    lift,
    ...(occurrence !== undefined && { occurrence }),
    ...(group !== undefined && { group }),
    ...(dayGroupId !== undefined && { dayGroupId }),
    isBodyweightComponent: false,
    warmUpSets: [],
    workingSets: sets.map(({ setNum }) => ({ setNum, totalLoad: 0, reps: 0, amrap: false })),
  }));
  const loggedSets = new Map<string, LoggedSet>();
  asLogged.forEach((lift, i) => {
    for (const { setNum, setGroup } of lifts[i]?.sets ?? []) {
      if (setGroup !== undefined) loggedSets.set(setKey(lift, setNum), { id: '', weight: 0, reps: 0, notes: '', setGroup });
    }
  });
  const letterOf = new Map(
    dayGroups(asLogged, { loggedSets, dayEdits }).flatMap((g) => g.members.map((m) => [occurrenceKey(m), g.label] as const)),
  );
  return asLogged.map((lift) => letterOf.get(occurrenceKey(lift)));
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
 * The label for a pairing made now: the first letter from A to Z that no lift's planned group, no
 * logged set and no pairing of the day uses, so it can't join another group on reload. `undefined`
 * once all 26 are used.
 */
export function nextGroupLabel(lifts: readonly LiftData[], state: DayState): string | undefined {
  const used = new Set<string>();
  for (const lift of lifts) {
    if (lift.group) used.add(lift.group);
    for (const label of loggedLabels(lift, state)) used.add(label);
  }
  for (const pairing of state.dayEdits.pairings ?? []) used.add(pairing.label);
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
 * The group's logged sets that carry its label, by `setKey`: what **Ungroup** clears, so a reload
 * doesn't group the lifts again.
 */
export function labelledSets(group: LoggerGroup, state: DayState): { key: string; set: LoggedSet }[] {
  return group.members.flatMap((lift) =>
    withAddedSets(lift, state.dayEdits).workingSets.flatMap((ws) => {
      const key = setKey(lift, ws.setNum);
      const set = state.loggedSets.get(key);
      return set?.setGroup === group.label ? [{ key, set }] : [];
    }),
  );
}

/** `edits` with a pairing for this workout only. */
export function withPairing(edits: WorkoutDayEdits, pairing: DayPairing): WorkoutDayEdits {
  return { ...edits, pairings: [...(edits.pairings ?? []).filter((p) => p.label !== pairing.label), pairing] };
}

/** `edits` without the pairing labelled `label`. */
export function withoutPairing(edits: WorkoutDayEdits, label: string): WorkoutDayEdits {
  const pairings = (edits.pairings ?? []).filter((p) => p.label !== label);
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
