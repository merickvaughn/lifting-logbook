import type { LiftModificationResponse } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_INCREMENT } from '@lifting-logbook/types/values';
import {
  liftIdFor,
  movesLiftMax,
  proposeComplexMaxReset,
  proposeMaxReset,
  withOccurrence,
  withPlannedWeight,
} from '@lifting-logbook/core';
import { isHeld, liveSets, type DayState } from './dayEdits';
import { answeredSet, modificationIds, setKey } from './sets';
import type { ComplexSlot, LiftData, LoggedComplexSet, MaxResetRow } from './types';

// What Finish workout asks before the logger leaves: training-max resets (#1580, #1594), then the
// training maxes a logged lift is missing (#1246).

/** What Finish workout's max resets read. */
export interface FinishState extends DayState {
  lifts: readonly LiftData[];
  complexes: readonly ComplexSlot[];
  /** Each complex slot's sets logged on this visit, by its ordinal; a slot absent here reads its own. */
  complexLogged: ReadonlyMap<number, readonly LoggedComplexSet[]>;
  modificationsByLift: ReadonlyMap<string, readonly LiftModificationResponse[] | null>;
  bodyWeight: number | null;
  /** The workout had a set left to log when the visit opened. */
  openedLoggable: boolean;
}

/**
 * The training-max resets Finish workout offers (#1580): one per lift whose working sets changed
 * today, with the ids of the logged sets its answer holds. Only a lift the page gave a
 * `resetBasis` is read (it leaves out the lifts whose max this can't speak for), and only its
 * sets that move its own max, as `updateMaxes` reads them. A lift already answered for offers
 * nothing: its planned sets hold the max, or this device saved every set it reads, at the weight
 * and reps it reads, as answered (an added lift's sets are held as logged, so they can't say so,
 * #1608).
 *
 * A planned set is compared with the weight it was offered at, stored with it (#1609). One logged
 * before that was stored is compared with today's plan on a visit that opened loggable, and read
 * as planned on a visit that opened fully logged, whose plan is rebuilt from today's max.
 *
 * A bodyweight lift is read in total load, so it needs the day's body weight. A swapped-in lift
 * reads only the sets stored under it: one logged under the slot's earlier lift moves that
 * lift's max (#1608).
 *
 * After the lifts, one per complex whose own max its rounds today speak for (#1594), from the
 * slots the page gave a `resetBasis`: a complex planned twice is asked about once, from the first
 * slot whose rounds propose a max. Its answer holds one set of the heaviest round. Complex sets
 * move no max either way, so that held set only marks the complex answered for.
 */
export function maxResetRows(state: FinishState): MaxResetRow[] {
  // A complex set stores no weight it was offered at, so a visit to a fully logged workout, whose
  // plan is rebuilt from today's max, can't tell a changed round: only its lifts are read (#1609).
  if (!state.openedLoggable) return liftResetRows(state);
  return [...liftResetRows(state), ...complexResetRows(state)];
}

function complexResetRows({ complexes, complexLogged }: FinishState): MaxResetRow[] {
  const setsOf = (slot: ComplexSlot) => complexLogged.get(slot.ordinal) ?? slot.logged;
  const asked = new Set(
    complexes.flatMap((slot) => (slot.resetBasis && setsOf(slot).some((s) => s.holdsMax) ? [slot.resetBasis.complexId] : [])),
  );
  const rows: MaxResetRow[] = [];
  for (const slot of complexes) {
    const basis = slot.resetBasis;
    if (!basis || asked.has(basis.complexId)) continue;
    const sets = setsOf(slot);
    const proposal = proposeComplexMaxReset({ ...basis, logged: sets.map((s) => s.weight) });
    const marker = proposal && sets.find((s) => s.weight === proposal.topWeight);
    if (!proposal || !marker) continue;
    asked.add(basis.complexId);
    rows.push({
      ...proposal,
      lift: slot.complex.name,
      complexId: basis.complexId,
      recordIds: [marker.id],
      readSets: [],
    });
  }
  return rows;
}

function liftResetRows(state: FinishState): MaxResetRow[] {
  const { lifts, loggedSets, dayEdits, modificationsByLift, bodyWeight, openedLoggable } = state;
  const answered = new Set(dayEdits.answered);
  return lifts.flatMap((lift) => {
    const basis = lift.resetBasis;
    if (lift.focus || !basis) return [];
    if (lift.isBodyweightComponent && bodyWeight === null) return [];
    const planned = new Set(basis.planned.map((p) => p.setNum));
    const modes = new Map((modificationsByLift.get(lift.lift) ?? []).map((m) => [m.id, m.maxMode]));
    const counted = liveSets(lift, state).flatMap((ws) => {
      const record = loggedSets.get(setKey(lift, ws.setNum));
      const moves =
        record &&
        record.storedLift === undefined &&
        movesLiftMax({ modifications: modificationIds(record), ...withOccurrence(lift.occurrence) }, modes);
      return record && moves ? [{ setNum: ws.setNum, record }] : [];
    });
    if (!lift.added && counted.some(({ setNum, record }) => planned.has(setNum) && record.holdsMax)) return [];
    if (counted.length > 0 && counted.every(({ record }) => answered.has(answeredSet(record)))) return [];
    const proposal = proposeMaxReset({
      ...basis,
      lift: lift.lift,
      added: lift.added === true,
      ...(lift.isBodyweightComponent && bodyWeight !== null && { bodyWeight }),
      logged: counted.map(({ setNum, record }) => {
        const plannedWeight =
          record.plannedWeight ?? (!openedLoggable && planned.has(setNum) ? record.weight : undefined);
        return {
          setNum,
          weight: record.weight,
          reps: record.reps,
          ...withPlannedWeight(plannedWeight),
          // The style and stages a stage rule of `all` reads on the plan's last set (#1740).
          ...(record.setStyle !== undefined && { setStyle: record.setStyle }),
          ...(record.stages !== undefined && { stages: record.stages }),
        };
      }),
    });
    // Sets already held, added past the plan or on an added lift, need no second write.
    const recordIds = counted.filter(({ setNum }) => !isHeld(lift, setNum, dayEdits)).map(({ record }) => record.id);
    // An answer that holds no set leaves nothing on the server to say it was given, so this device
    // saves the sets it read instead (#1608).
    const readSets = recordIds.length === 0 ? counted.map(({ record }) => answeredSet(record)) : [];
    return proposal ? [{ ...proposal, recordIds, readSets }] : [];
  });
}

/**
 * Why Finish workout asks about training maxes (#1580, #1594), as the reset question's intro says
 * it on the web and the phone alike.
 */
export function maxResetIntro(rows: readonly Pick<MaxResetRow, 'complexId'>[]): string {
  const what = rows.some((r) => r.complexId !== undefined) ? 'these lifts and complexes' : 'these lifts';
  return `You changed ${what} today. Choose whether each one’s training max follows what you lifted. Either way, today’s sets won’t move the max again at the end of the macrocycle.`;
}

/**
 * How long Finish workout waits for the missing-max read before moving on without it (#1246), on
 * the web and the phone: shorter than the client's own timeout, as the lifter is waiting on a
 * disabled button.
 */
export const MISSING_MAX_READ_TIMEOUT_MS = 5_000;

/**
 * The lifts Finish workout asks to set up a training max for, once each (#1246): those this workout
 * logged a set of that plan from one. A focus lift and a `manual` one don't.
 */
export function missingMaxCandidates(
  lifts: readonly LiftData[],
  loggedSets: ReadonlyMap<string, unknown>,
): string[] {
  return [
    ...new Set(
      lifts
        .filter((l) => !l.focus && l.progressionRule?.type !== 'manual')
        .filter((l) => l.workingSets.some((ws) => loggedSets.has(setKey(l, ws.setNum))))
        .map((l) => l.lift),
    ),
  ];
}

/**
 * The step of a missing-max row's weight input: the lift's own increment, as its plan uses. Only
 * the progression's, which steps a training max; a drop in the logger's set form steps by the row's
 * first (`LiftView`), as planned drops do, so the two don't share one fallback.
 */
export function missingMaxStep(lifts: readonly LiftData[], liftId: string): number {
  return lifts.find((l) => liftIdFor(l.lift) === liftId)?.progressionRule?.increment ?? DEFAULT_WEIGHT_INCREMENT;
}
