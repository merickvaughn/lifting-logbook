import { TIMER_PHASE_KINDS } from './types';
import type { TimerPhase, TimerPhaseKey, TimerPhaseKind } from './types';

/**
 * Ordering and re-anchoring over {@link TimerPhaseKey}.
 *
 * `liftIndex` is positional on purpose: one workout can hold the same lift
 * twice (the program editor keys an instance by position, never by name), and
 * a name-based key resolves both occurrences to the first (issue #971). The
 * activation phase precedes every set of its lift, so it carries
 * `setOrdinal: -1` — which is also what makes {@link comparePhaseKeys} put it
 * first, matching the order `buildTimerQueue` emits.
 */

/** Order of a set's phases as the queue emits them. */
const KIND_RANK: Record<TimerPhaseKind, number> = {
  activation: 0,
  // A lift change (#3064) follows its activation and leads into its first set's prep.
  liftChange: 1,
  prep: 2,
  set: 3,
  rest: 4,
};

export function phaseKey(phase: TimerPhase): TimerPhaseKey {
  return {
    liftIndex: phase.liftIndex,
    setOrdinal: phase.setOrdinal,
    ...(phase.stage !== undefined && { stage: phase.stage }),
    ...(phase.lead !== undefined && { lead: phase.lead, round: phase.round ?? 0 }),
    kind: phase.kind,
    lift: phase.lift,
  };
}

export function sameTimerPhaseKey(a: TimerPhaseKey, b: TimerPhaseKey): boolean {
  return samePhase(a, b) && a.lift === b.lift;
}

type Position = Pick<TimerPhaseKey, 'liftIndex' | 'setOrdinal' | 'stage' | 'kind' | 'lead' | 'round'>;

/** The same phase of the same set, wherever its group (#1744) orders it; the name plays no part. */
function samePhase(a: Position, b: Position): boolean {
  return (
    a.liftIndex === b.liftIndex &&
    a.setOrdinal === b.setOrdinal &&
    (a.stage ?? 0) === (b.stage ?? 0) &&
    a.kind === b.kind
  );
}

/** Positional order of a phase relative to a key; the name plays no part. */
function comparePosition(a: Position, b: Position): number {
  return (
    (a.lead ?? a.liftIndex) - (b.lead ?? b.liftIndex) ||
    (a.round ?? 0) - (b.round ?? 0) ||
    a.liftIndex - b.liftIndex ||
    a.setOrdinal - b.setOrdinal ||
    (a.stage ?? 0) - (b.stage ?? 0) ||
    KIND_RANK[a.kind] - KIND_RANK[b.kind]
  );
}

/**
 * The total order {@link buildTimerQueue} emits phases in: by lift occurrence,
 * then by set, then by a rest-pause set's stage (#1741; none first), then
 * activation < liftChange < prep < set < rest. Because the activation's
 * ordinal is `-1`, it sorts before the lift's first set with no special case.
 * `lift` is not part of the order — see {@link TimerPhaseKey.lift}.
 *
 * A grouped lift's phases (#1744) are ordered first by their group's first lift (`lead`) and round,
 * as the queue interleaves them, then as above; a lift in no group orders at its own position,
 * round 0, so the order is unchanged for a plan with no groups.
 */
export function comparePhaseKeys(a: TimerPhaseKey, b: TimerPhaseKey): number {
  return comparePosition(a, b);
}

/**
 * Where a run anchored on `key` belongs in a (possibly rebuilt) queue.
 *
 * Exact match first — the phase is still there, perhaps at a new index, and the
 * run's clock carries on. Otherwise the phase was removed by the rebuild (its
 * duration went to zero, its warm-up was skipped away) and the run should
 * *advance* to the nearest surviving phase after it in emission order, not end
 * (issue #972). `index` is `-1` only when nothing survives after the key — the
 * one case where ending the session is right — or when the plan itself has
 * been reordered under the run (the key's lift position now holds a different
 * lift), where every position is suspect and ending is the safe answer. That
 * check covers the whole lift, not only the key's exact phase: a reorder that
 * puts a shorter lift at the key's position leaves no phase at its set ordinal,
 * and advancing from there would land on another lift's set (issue #1060, where
 * focus lifts made the plan reorderable mid-session).
 *
 * The queue is emitted in key order, so the first phase comparing greater is
 * the nearest survivor; no sort is needed. Phases are compared field by field
 * rather than through {@link phaseKey}, so a scan allocates nothing.
 */
export function reanchorIndex(
  queue: readonly TimerPhase[],
  key: TimerPhaseKey,
): { index: number; exact: boolean } {
  if (queue.some((phase) => phase.liftIndex === key.liftIndex && phase.lift !== key.lift)) {
    return { index: -1, exact: false };
  }
  // The same set's phase, even where a group now orders it elsewhere (#1744).
  const positional = queue.findIndex((phase) => samePhase(phase, key));
  if (positional !== -1) return { index: positional, exact: true };
  const next = queue.findIndex((phase) => comparePosition(phase, inQueueOrder(queue, key)) > 0);
  return { index: next, exact: false };
}

/**
 * The key's place as the queue orders it (#1744). A key saved before its lift was grouped carries no
 * `lead`/`round`, and one saved in a group carries them where an ungrouped queue has none; either
 * way the forward search would order it by the wrong scheme and land on another lift's phase. The
 * set itself is still there, so take `lead`/`round` from the queue's own phase for the same
 * `(liftIndex, setOrdinal, stage)`, or drop them where that phase has none.
 */
function inQueueOrder(queue: readonly TimerPhase[], key: TimerPhaseKey): Position {
  const sameSet = queue.find(
    (phase) =>
      phase.liftIndex === key.liftIndex &&
      phase.setOrdinal === key.setOrdinal &&
      (phase.stage ?? 0) === (key.stage ?? 0),
  );
  if (!sameSet) return key;
  const { lead, round } = sameSet;
  return {
    liftIndex: key.liftIndex,
    setOrdinal: key.setOrdinal,
    kind: key.kind,
    ...(key.stage !== undefined && { stage: key.stage }),
    ...(lead !== undefined && { lead, round: round ?? 0 }),
  };
}

function isWhole(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isKind(value: unknown): value is TimerPhaseKind {
  return typeof value === 'string' && (TIMER_PHASE_KINDS as readonly string[]).includes(value);
}

/**
 * Runtime guard for a key read back from storage — a persisted run's anchor
 * drives array indexing the moment it is restored, so an unvalidated shape
 * would surface as a crash or a frozen dial rather than as a type error.
 * `setOrdinal` may be `-1` (an activation) but nothing below that, and a
 * `stage`, when present, is a whole number from 1 (#1741).
 */
export function isTimerPhaseKey(raw: unknown): raw is TimerPhaseKey {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return false;
  const value = raw as Record<string, unknown>;
  return (
    typeof value.liftIndex === 'number' &&
    Number.isInteger(value.liftIndex) &&
    value.liftIndex >= 0 &&
    typeof value.setOrdinal === 'number' &&
    Number.isInteger(value.setOrdinal) &&
    value.setOrdinal >= -1 &&
    (value.stage === undefined ||
      (typeof value.stage === 'number' && Number.isInteger(value.stage) && value.stage >= 1)) &&
    // A grouped lift's place (#1744): both or neither, whole numbers from 0.
    ((value.lead === undefined && value.round === undefined) ||
      (isWhole(value.lead) && isWhole(value.round))) &&
    isKind(value.kind) &&
    typeof value.lift === 'string'
  );
}
