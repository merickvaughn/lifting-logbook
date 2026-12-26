import type { LiftClassification } from '@lifting-logbook/types';
import { SET_STRUCTURE_LIMITS } from '@lifting-logbook/types/values';
import { GROUP_KIND_LABELS, groupKindOf } from '../services/sets/programGroups';
import { stageName } from '../services/sets/setStages';
import { liftLabel } from './labels';
import { isLeadIn } from './clock';
import { resolveDuration } from './settings';
import { LIFT_CHANGE_NAME } from './types';
import type {
  TimerDurationField,
  TimerLiftPlan,
  TimerPhase,
  TimerPresetDurations,
  TimerSettings,
  TimerSetPlan,
} from './types';

/** A flattened `(lift, set)` pair, in performance order. */
export interface TimerQueueSet {
  lift: string;
  /** Carried down from {@link TimerLiftPlan.name}. Display only. */
  name?: string | undefined;
  /**
   * Carried down from the {@link TimerLiftPlan} this set came from.
   *
   * The flatten is where the lift object stops being available, so a role
   * dropped here is a role `buildTimerQueue` can no longer resolve durations
   * with — every accessory would silently fall through to the preset.
   */
  classification?: LiftClassification | undefined;
  tm?: string | undefined;
  /** The lift's activation movement, carried through so the queue can emit its phase. */
  activation?: string | undefined;
  /** Carried down from {@link TimerLiftPlan.durations}, for the same reason as `classification`. */
  durations?: Partial<TimerPresetDurations> | undefined;
  /** Carried down from {@link TimerLiftPlan.intervals}, so a working set's rest can be marked. */
  intervals?: boolean | undefined;
  /** Carried down from {@link TimerLiftPlan.workRest}. */
  workRest?: boolean | undefined;
  /**
   * Index of the {@link TimerLiftPlan} this set came from — the lift
   * occurrence's identity, carried onto every phase as `TimerPhase.liftIndex`.
   *
   * Positional rather than the lift *name*: one workout can legitimately hold
   * the same lift twice (the program editor keys an instance by position, not
   * by name), and everything downstream — the queue, the detail page's per-set
   * ▶ map, the run's persisted anchor — keys on this so the two occurrences
   * stay distinct (issues #970, #971).
   */
  liftIndex: number;
  /**
   * Position of `set` in its lift's full set list, warm-ups included, so it is
   * stable across `skipWarmups` (unlike the flat index this list is walked by).
   */
  setOrdinal: number;
  /**
   * True on the first set of each lift that survives the flatten — the lift
   * boundary, computed here where the loop knows it, so `buildTimerQueue` needs
   * no ordering invariant to open a lift's activation phase.
   */
  firstOfLift: boolean;
  set: TimerSetPlan;
  /** Where a grouped lift's set falls (#1744), as {@link TimerPhase.lead} and {@link TimerPhase.round}. */
  lead?: number;
  round?: number;
  /** The group's name and its number of rounds, for {@link TimerPhase.groupTitle} (#1876). */
  groupTitle?: string;
  rounds?: number;
  /** The group's lifts, for {@link TimerPhase.groupLifts} (#1886). */
  groupLifts?: string;
  /** Carried down from the group's first lift's {@link TimerLiftPlan.groupInterval} (#2066). */
  groupInterval?: number;
}

/** A grouped set's place: its group's first lift's position, and its round (0 for a warm-up). */
interface GroupPlace {
  lead: number;
  round: number;
  groupTitle: string;
  rounds: number;
  groupLifts: string;
  groupInterval?: number;
}

/**
 * Flattens the plan to the ordered set list the queue is built from — and the
 * same list the detail page indexes to mark rows active or done.
 *
 * Warm-ups are dropped here rather than inside {@link buildTimerQueue} so that
 * `setIndex` always addresses the *timed* set list, keeping the two in step when
 * `skipWarmups` is on.
 *
 * A group's lifts ({@link TimerLiftPlan.group}, #1744) are flattened together where its first lift
 * is: their warm-ups lift by lift, then their working sets round by round, round *k* being each
 * member's *k*th working set in plan order. A member with fewer sets drops out of the later rounds.
 */
export function flattenSets(
  lifts: readonly TimerLiftPlan[],
  skipWarmups: boolean,
): TimerQueueSet[] {
  // Each group's lifts by label, in plan order. A label only one lift has groups nothing.
  const members = new Map<string, number[]>();
  lifts.forEach((lift, liftIndex) => {
    if (lift.group) members.set(lift.group, [...(members.get(lift.group) ?? []), liftIndex]);
  });
  const out: TimerQueueSet[] = [];
  const opened = new Set<number>();
  const push = (liftIndex: number, setOrdinal: number, set: TimerSetPlan, place?: GroupPlace) => {
    const lift = lifts[liftIndex];
    if (!lift || (skipWarmups && set.type === 'warmup')) return;
    out.push({
      lift: lift.lift,
      ...(lift.name !== undefined && { name: lift.name }),
      classification: lift.classification,
      tm: lift.tm,
      activation: lift.activation,
      durations: lift.durations,
      intervals: lift.intervals,
      workRest: lift.workRest,
      liftIndex,
      setOrdinal,
      firstOfLift: !opened.has(liftIndex),
      set,
      ...place,
    });
    opened.add(liftIndex);
  };
  const flattened = new Set<number>();
  lifts.forEach((lift, liftIndex) => {
    if (flattened.has(liftIndex)) return;
    const group = lift.group === undefined ? undefined : members.get(lift.group);
    if (!group || group.length < 2) {
      lift.sets.forEach((set, setOrdinal) => push(liftIndex, setOrdinal, set));
      return;
    }
    for (const i of group) flattened.add(i);
    const lead = liftIndex;
    const groupTitle = `${GROUP_KIND_LABELS[groupKindOf(group.length)]} ${lift.group}`;
    const groupLifts = group.map((i) => liftLabel(lifts[i] ?? { lift: '' })).join(' + ');
    const interval = lift.groupInterval;
    const sets = group.map((i) => ({ i, list: (lifts[i]?.sets ?? []).map((set, setOrdinal) => ({ set, setOrdinal })) }));
    const work = sets.map(({ i, list }) => ({ i, list: list.filter(({ set }) => set.type !== 'warmup') }));
    const rounds = Math.max(0, ...work.map(({ list }) => list.length));
    for (const { i, list } of sets) {
      for (const { set, setOrdinal } of list) if (set.type === 'warmup') push(i, setOrdinal, set, { lead, round: 0, groupTitle, rounds, groupLifts });
    }
    for (let k = 0; k < rounds; k++) {
      for (const { i, list } of work) {
        const entry = list[k];
        if (entry) push(i, entry.setOrdinal, entry.set, { lead, round: k + 1, groupTitle, rounds, groupLifts, ...(interval !== undefined && { groupInterval: interval }) });
      }
    }
  });
  return out;
}

/**
 * Whether a plan entry contributes any phases.
 *
 * A lift with no planned sets (no training max yet) is kept in the plan to hold
 * its position — see `toTimerLiftPlans` in `apps/web` — but has nothing to time:
 * {@link flattenSets} emits nothing for it, so no activation opens either. The
 * one predicate every consumer that hides such a lift should share.
 */
export function hasTimedSets(plan: Pick<TimerLiftPlan, 'sets'>): boolean {
  return plan.sets.length > 0;
}

function setLabelFor(set: TimerSetPlan): string {
  return set.type === 'warmup' ? 'Warm-up set' : 'Working set';
}

/**
 * Expands a workout plan into the ordered phase queue.
 *
 * Each set contributes up to three phases — an optional `prep` countdown, the
 * `set` itself, then `rest`. The trailing rest is dropped so a session ends on
 * a set rather than leaving the lifter counting down after the last rep; a
 * `prep` of zero is omitted rather than emitted as an instant phase.
 *
 * A rest-pause set (#1741) adds, before its `rest`, a stage rest and a `set` phase for each of its
 * mini-sets. Those phases carry `stage`, and the queue's set count and progress don't count them:
 * a staged set is one set.
 *
 * A group's working sets (#1744), in the round order {@link flattenSets} gives them, rest only after
 * each round's last member, for the longest work rest among the round's members: the members
 * between run back to back, each after its own prep, with `behavior.groupGap` between them when
 * it is above zero (#1886).
 *
 * A lift carrying an {@link TimerLiftPlan.activation} movement additionally opens
 * with one `activation` phase, before its first timed set's `prep`. Emitting it
 * from inside the *flattened* loop is what makes it inherit the flattening rules
 * for free: a lift whose sets are all warm-ups gets no activation once
 * `skipWarmups` is on, because it contributes no timed set to open.
 *
 * Every lift's first timed set is then led by a `liftChange` phase (#3064), the time to load the bar,
 * after the activation and before the prep, except where the set falls mid-round in a group.
 */
export function buildTimerQueue(
  lifts: readonly TimerLiftPlan[],
  settings: TimerSettings,
): TimerPhase[] {
  const sets = flattenSets(lifts, settings.behavior.skipWarmups);
  const queue: TimerPhase[] = [];
  // The lift's own durations, when it brings any, win over the settings chain.
  const resolveFor = (entry: TimerQueueSet, field: TimerDurationField): number =>
    entry.durations?.[field] ?? resolveDuration(settings, entry.lift, field, entry.classification);
  // A group's round (#1744) rests once, after its last member, for the longest work rest of its members.
  const roundKey = (entry: TimerQueueSet) => `${entry.lead}|${entry.round}`;
  const roundRests = new Map<string, number>();
  // Where each round's phases begin in the queue, so an interval group's round (#2066) can rest for
  // what is left of its interval once its sets are timed.
  const roundStarts = new Map<string, number>();
  for (const entry of sets) {
    if (!entry.round) continue;
    const key = roundKey(entry);
    roundRests.set(key, Math.max(roundRests.get(key) ?? 0, resolveFor(entry, 'restWork')));
  }

  sets.forEach(
    (entry, setIndex) => {
      const { lift, name, tm, activation, intervals, workRest, liftIndex, setOrdinal, firstOfLift, set, lead, round, groupTitle, rounds, groupLifts } = entry;
      const common = {
        lift,
        ...(name !== undefined && { name }),
        tm,
        set,
        setIndex,
        liftIndex,
        setOrdinal,
        ...(lead !== undefined && { lead, round: round ?? 0 }),
        ...(groupTitle !== undefined && { groupTitle, rounds, groupLifts }),
        next: null,
      };
      const resolve = (field: TimerDurationField): number => resolveFor(entry, field);
      // A grouped working set (#1744): the next member's set follows it with no rest, until the round's last.
      const following = sets[setIndex + 1];
      const inRound = round !== undefined && round > 0;
      const roundGoesOn = inRound && following !== undefined && following.lead === lead && following.round === round;
      if (inRound && !roundStarts.has(roundKey(entry))) roundStarts.set(roundKey(entry), queue.length);

      if (firstOfLift) {
        const dur = resolve('activation');
        // Zero omits the phase, matching `prep` below — that is also the per-lift
        // "turn this one off" mechanism, via an override of `activation: 0`.
        if (activation !== undefined && activation !== '' && dur > 0) {
          queue.push({
            ...common,
            kind: 'activation',
            label: 'Activation',
            dur,
            // Precedes every set of its lift — see `TimerPhase.setOrdinal`.
            setOrdinal: -1,
            // Its own set rather than the one it precedes: the dial names the
            // movement, and borrowing the first set's label would announce
            // "Warm-up 1 · 135 lbs × 5" while the lifter is doing hip airplanes.
            set: { type: 'activation', setLabel: activation, spec: '' },
          });
        }
        // The time to load the bar and set up for the lift (#3064), after its activation. A member of
        // a superset or circuit round that follows another member mid-round goes on without it.
        const before = sets[setIndex - 1];
        const midRound = inRound && before !== undefined && before.lead === lead && before.round === round;
        const liftChange = resolve('liftChange');
        if (liftChange > 0 && !midRound) {
          queue.push({
            ...common,
            kind: 'liftChange',
            // A lift change set to wait says so up front, so the lifter isn't left wondering at 0:00.
            label: settings.behavior.liftChangeWaits ? `${LIFT_CHANGE_NAME} · waits for you` : LIFT_CHANGE_NAME,
            dur: liftChange,
            ...(settings.behavior.liftChangeWaits && { waitsForTap: true as const }),
          });
        }
      }

      const prep = resolve('prep');
      if (prep > 0) {
        queue.push({ ...common, kind: 'prep', label: 'Prepare', dur: prep });
      }

      queue.push({
        ...common,
        kind: 'set',
        label: setLabelFor(set),
        dur: resolve(set.type === 'warmup' ? 'warmupSet' : 'workSet'),
      });

      // A rest-pause set's mini-sets (#1741): each a set of its own after its stage rest, which is
      // the plan's, not the lifter's presets, and moves on by itself as an interval's rest does. The
      // rest after a mini-set carries its stage, so the set's phases keep their order by key. A
      // stage rest is marked `stageRest`, since the set isn't finished until its own rest. A drop
      // set's drops have no rest between them, so they stay inside the one set phase above.
      const stages = set.setStyle === 'rest_pause' ? (set.stages ?? []) : [];
      stages.forEach((stage, i) => {
        const before = i === 0 ? {} : { stage: i };
        queue.push({
          ...common,
          ...before,
          kind: 'rest',
          label: 'Rest',
          dur: stage.restSeconds ?? SET_STRUCTURE_LIMITS.DEFAULT_STAGE_REST_SECONDS,
          autoAdvance: true,
          stageRest: true,
        });
        queue.push({
          ...common,
          stage: i + 1,
          kind: 'set',
          label: setLabelFor(set),
          dur: resolve('workSet'),
          set: { type: set.type, setLabel: `${set.setLabel}, ${stageName('rest_pause', i).toLowerCase()}`, spec: stage.spec },
        });
      });

      // Between two lifts of a work/rest group's round (#2150), each lift's own rest: every work
      // phase is followed by a rest, and the next lift starts by itself when it runs out.
      if (roundGoesOn && workRest === true && set.type === 'work') {
        queue.push({
          ...common,
          ...(stages.length > 0 && { stage: stages.length }),
          kind: 'rest',
          label: 'Rest',
          dur: resolve('restWork'),
          autoAdvance: true,
        });
        return;
      }
      // Between two lifts of a round, the time set for moving between them (#1886), if any.
      if (roundGoesOn) {
        const gap = settings.behavior.groupGap;
        if (gap > 0) {
          queue.push({
            ...common,
            ...(stages.length > 0 && { stage: stages.length }),
            kind: 'rest',
            label: 'Between lifts',
            dur: gap,
            autoAdvance: true,
            groupGap: true,
          });
        }
        return;
      }
      // An interval group's round (#2066) starts every `groupInterval` seconds: the round rests for
      // what its sets leave of the interval, and hands over to the next round when that runs out.
      // A lift's activation and lift change aren't part of the round, so they don't shorten the rest. After the last
      // round the group rests before the next lift as any other group does.
      const interval = inRound ? entry.groupInterval : undefined;
      const roundFollows = following?.lead === lead && (following?.round ?? 0) > 0;
      if (interval !== undefined && roundFollows) {
        const worked = queue
          .slice(roundStarts.get(roundKey(entry)) ?? queue.length)
          .reduce((sum, phase) => sum + (isLeadIn(phase) ? 0 : phase.dur), 0);
        queue.push({
          ...common,
          ...(stages.length > 0 && { stage: stages.length }),
          kind: 'rest',
          // Names the interval and that the next round starts by itself, and says so when the
          // round's sets fill the interval and leave no rest.
          label: roundRestLabel(interval, worked >= interval),
          dur: Math.max(0, interval - worked),
          autoAdvance: true,
        });
        return;
      }
      queue.push({
        ...common,
        ...(stages.length > 0 && { stage: stages.length }),
        kind: 'rest',
        label: 'Rest',
        dur: inRound ? (roundRests.get(roundKey(entry)) ?? resolve('restWork')) : resolve(set.type === 'warmup' ? 'restWarmup' : 'restWork'),
        // An interval's rest between rounds is fixed: it hands over to the next round. The rest
        // after its last round leads into the next lift, so it counts up as any other rest does.
        // A work/rest group's rounds (#2150) hand over the same way.
        ...(intervals === true &&
          set.type === 'work' &&
          (inRound ? workRest === true && roundFollows : following?.liftIndex === liftIndex) && {
            autoAdvance: true as const,
          }),
      });
    },
  );

  while (queue[queue.length - 1]?.kind === 'rest') queue.pop();

  // Annotate each phase with the next *set* after it, so a rest phase can say
  // what it is resting before. Walked backwards so this stays O(n).
  //
  // An activation is deliberately not a candidate, even though one can sit
  // between a rest and the set it names. "Up next" answers "which set am I
  // resting before" — the question a lifter decides whether to skip rest on — and
  // an activation is a transition on the way there, not the destination. The
  // consequence is that a rest preceding an activation still names the set beyond
  // it; that is the intended reading, not an oversight.
  let upcoming: TimerPhase['next'] = null;
  for (let i = queue.length - 1; i >= 0; i--) {
    const phase = queue[i];
    if (!phase) continue;
    phase.next = upcoming;
    if (phase.kind === 'set') {
      upcoming = {
        lift: phase.lift,
        ...(phase.name !== undefined && { name: phase.name }),
        setLabel: phase.set.setLabel,
        spec: phase.set.spec,
        setIndex: phase.setIndex,
        liftIndex: phase.liftIndex,
      };
    }
  }

  return queue;
}

/**
 * The set a lift list marks as current (#1921): the phase's own set, except during a set's rest,
 * when that set is done and the current one is the set the rest leads to. A rest-pause set's stage
 * rest keeps its set, which goes on after it (#1741). `null` with no phase, and after the last set.
 */
export function currentSetOf(
  phase: TimerPhase | null | undefined,
): { setIndex: number; liftIndex: number } | null {
  if (!phase) return null;
  if (phase.kind === 'rest' && phase.stageRest !== true) {
    return phase.next ? { setIndex: phase.next.setIndex, liftIndex: phase.next.liftIndex } : null;
  }
  return { setIndex: phase.setIndex, liftIndex: phase.liftIndex };
}

/**
 * Snapshots each lift's resolved classification, keyed by lift name.
 *
 * What a fresh run pins into {@link TimerRunState.classifications} so a later
 * queue rebuild — on either route, at any point in the run's lifetime — can
 * reapply the same answer via {@link applyClassifications} instead of
 * re-resolving it and risking a different result. See the field doc on
 * `TimerRunState.classifications` for why that risk is real.
 *
 * Every lift gets an entry, including one with no opinion — stored as `null`,
 * never `undefined`. `undefined` cannot round-trip through the `JSON.stringify`
 * this snapshot is about to be persisted through (see the field doc on
 * `TimerRunState.classifications`), so writing it here would pin an answer that
 * silently reverts to "unpinned" the moment a *different* route reads it back —
 * reopening the exact disagreement this function exists to prevent, for
 * whichever lift this route couldn't classify.
 *
 * Built on `Object.create(null)` rather than `{}`: a lift name is arbitrary
 * user input (a custom lift's own name), and a literal `"__proto__"` or
 * `"toString"` must land as its own entry rather than being read through, or
 * silently reassigning, `Object.prototype` — the same hazard `hasOwn`/`defineOwn`
 * guard against in `./settings`, sidestepped here at the root by giving the
 * accumulator no prototype to collide with. Deliberately a second mitigation for
 * the same hazard in the same package, not an oversight: `hasOwn`/`defineOwn`
 * protect a plain `{}`'s *writes*, but a caller that forgets the `hasOwn` half
 * and reads `classifications[key]` directly still walks the prototype chain on
 * an ordinary object. A null-prototype map protects reads the same way it
 * protects writes, without depending on every future caller remembering the
 * paired discipline — worth the inconsistency for a map two functions
 * (`applyClassifications` here and `normalizeClassifications` in `./settings`)
 * hand back and forth across a module boundary.
 */
export function snapshotClassifications(
  lifts: readonly TimerLiftPlan[],
): Record<string, LiftClassification | null> {
  const out: Record<string, LiftClassification | null> = Object.create(null);
  for (const lift of lifts) out[lift.lift] = lift.classification ?? null;
  return out;
}

/**
 * Overrides each lift's classification with the pinned value from a run's
 * snapshot, where one names that lift.
 *
 * A lift the snapshot has no entry for — one new to the plan since the run
 * started, or a `classifications` map normalized from a run persisted before
 * this field existed — keeps whatever classification this call already
 * resolved for it, exactly as every route did before this existed. Pinning is
 * additive, never a reason for a lift to lose an opinion it already has. A
 * lift the snapshot *does* name, but pinned to `null` ("no opinion"), is forced
 * to `undefined` — overriding this call's own resolution even when this call's
 * own fetch succeeded, which is the point: the pin, not whichever route reads
 * it, decides.
 *
 * Reads via a borrowed `hasOwnProperty`, not the `in` operator: both
 * {@link snapshotClassifications} and `normalizeClassifications` (`./settings`)
 * hand this a null-prototype map, so `in` would be equally safe against either
 * — but this function's own safety should not depend on every future caller
 * remembering that. `in` walks the prototype chain, so on an ordinary `{}`-based
 * map a lift literally named `"toString"` — absent from the map — would read as
 * present, sourcing its classification from `Object.prototype.toString`.
 */
export function applyClassifications(
  lifts: readonly TimerLiftPlan[],
  classifications: Record<string, LiftClassification | null>,
): TimerLiftPlan[] {
  return lifts.map((lift) =>
    Object.prototype.hasOwnProperty.call(classifications, lift.lift) ?
      { ...lift, classification: classifications[lift.lift] ?? undefined }
    : lift,
  );
}

/** A set's own `set` phase: not a rest-pause set's mini-set (#1741), which is part of its set. */
function isWholeSet(phase: TimerPhase): boolean {
  return phase.kind === 'set' && phase.stage === undefined;
}

/**
 * The flat index of the last set `phase` has finished, -1 before any. A set's own rest finishes it,
 * so the set reads as done while the rest counts down; a rest-pause set's stage rest doesn't, since
 * the set goes on after it (#1741), so the set stays not done through its mini-sets.
 */
export function doneThroughIndex(phase: TimerPhase | null | undefined): number {
  if (!phase) return -1;
  return phase.kind === 'rest' && phase.stageRest !== true ? phase.setIndex : phase.setIndex - 1;
}

/** Headline numbers for the "Timed plan: N sets · M:SS including rest" hint. */
export interface TimerQueueSummary {
  sets: number;
  totalSeconds: number;
}

export function queueSummary(queue: readonly TimerPhase[]): TimerQueueSummary {
  let sets = 0;
  let totalSeconds = 0;
  for (const phase of queue) {
    if (isWholeSet(phase)) sets++;
    totalSeconds += phase.dur;
  }
  return { sets, totalSeconds };
}

/** 1-based ordinal of the set the given queue index belongs to, and the total. */
export function setProgress(
  queue: readonly TimerPhase[],
  idx: number,
): { current: number; total: number } {
  let total = 0;
  for (const phase of queue) if (isWholeSet(phase)) total++;

  // Read the ordinal off the phase itself. Every phase carries the flat index of
  // the set it belongs to — a prep counts down to that set, a rest follows it —
  // so this is correct for all three kinds.
  //
  // Counting `set` phases in `0..idx` instead reports the *previous* set during
  // every prep but the first, because a prep precedes the set it belongs to and
  // so is not yet counted. A `Math.max(1, …)` floor hid that at index 0, which
  // was the only index covered by a test.
  const phase = idx >= 0 && idx < queue.length ? queue[idx] : undefined;
  const current = phase ? phase.setIndex + 1 : Math.min(1, total);

  return { current, total };
}

/**
 * The rest between an interval group's rounds (#2066): the interval, in the words the logger's card
 * uses, and that the next round starts by itself, now when the round's sets fill the interval.
 */
export function roundRestLabel(intervalSeconds: number, noRestLeft: boolean): string {
  return `Every ${intervalSeconds} seconds: next round starts ${noRestLeft ? 'now' : 'by itself'}`;
}
