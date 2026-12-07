import type { ComplexInterval } from "@lifting-logbook/types";

/** How a program row names a barbell complex instead of a lift (#1495): `complex:<id>`. */
export const COMPLEX_LIFT_PREFIX = "complex:";

/** The `lift` a program row stores to plan the complex with this id. */
export function complexLift(id: string): string {
  return `${COMPLEX_LIFT_PREFIX}${id}`;
}

/** The complex id a row's `lift` names, or `undefined` for an ordinary lift. */
export function complexIdOf(lift: string): string | undefined {
  return lift.startsWith(COMPLEX_LIFT_PREFIX) ? lift.slice(COMPLEX_LIFT_PREFIX.length) : undefined;
}

/** The highest `occurrence` and `setNum` a logged set can have: the create endpoint's bounds. */
export const MAX_SET_OCCURRENCE = 20;
export const MAX_SET_NUM = 50;

/**
 * The highest occurrence a workout gives a lift of its own (#1637). Occurrences identify a slot
 * and are never reused while a stored row names them, so a workout changed often enough could
 * otherwise climb into the top of the range, which complex slots take (`complexSetKey`). Saving an
 * override that needs a higher one is refused: the lower half is the lifts', the upper half the
 * complexes', and no day plans a lift ten times or ten complexes.
 */
export const MAX_LIFT_OCCURRENCE = MAX_SET_OCCURRENCE / 2;

/**
 * Where a logged complex set is stored (#1496): the `occurrence` and `setNum` of one component's
 * set in one round, for the workout's `slot`-th complex slot (from 0) with `components` lifts.
 *
 * The natural key holds the lift, occurrence and set number but not the complex, so a complex set
 * must not take a number the lift's own sets use. Each complex slot takes an occurrence from the
 * top of the range, `MAX_SET_OCCURRENCE - slot`, above any occurrence a lift's own slot is given
 * (`MAX_LIFT_OCCURRENCE`), and numbers its sets `(round - 1) * components + component + 1`, so a
 * lift that is in the complex twice still gets a set of its own each round. `undefined` once that
 * passes `MAX_SET_NUM`, or for a slot whose occurrence would reach the lifts' half (#1637).
 */
export function complexSetKey(
  slot: number,
  round: number,
  component: number,
  components: number,
): { occurrence: number; setNum: number } | undefined {
  const occurrence = MAX_SET_OCCURRENCE - slot;
  const setNum = (round - 1) * components + component + 1;
  if (occurrence <= MAX_LIFT_OCCURRENCE || round < 1 || setNum > MAX_SET_NUM) return undefined;
  return { occurrence, setNum };
}

/**
 * The most rounds a complex of `components` lifts can log (#1556): each round takes a set number
 * per lift, so `complexSetKey` runs out after this many.
 */
export function maxComplexRounds(components: number): number {
  return Math.floor(MAX_SET_NUM / components);
}

/**
 * A complex's interval timing from the three values it is stored or written as (#1556): the
 * database's columns, or a `complexes.csv` row's cells (#1558). Timing needs all three, so any one
 * missing is a complex without timing.
 */
export function complexIntervalOf(columns: {
  workSeconds: number | null;
  restSeconds: number | null;
  rounds: number | null;
}): ComplexInterval | null {
  const { workSeconds, restSeconds, rounds } = columns;
  return workSeconds !== null && restSeconds !== null && rounds !== null ? { workSeconds, restSeconds, rounds } : null;
}

/**
 * The max a complex plans from, or the components that have none. `limitingLift` is the
 * component the weight comes from.
 */
export type ComplexMax = { weight: number; limitingLift: string } | { missing: string[] };

/**
 * A complex's weight is limited by its weakest lift, so it plans from its lowest component max
 * (#1495). It has no max of its own. A component with no max leaves the complex unplanned:
 * planning from the others would overload the lift that has none. Each such lift is listed once,
 * in the complex's order. On a tie, the first component in order is named as limiting.
 */
export function complexMax(
  components: readonly { lift: string }[],
  maxFor: (lift: string) => number | undefined,
): ComplexMax {
  const missing: string[] = [];
  let lowest: { weight: number; limitingLift: string } | undefined;
  for (const { lift } of components) {
    const weight = maxFor(lift);
    if (weight === undefined || !(weight > 0)) {
      if (!missing.includes(lift)) missing.push(lift);
    } else if (lowest === undefined || weight < lowest.weight) {
      lowest = { weight, limitingLift: lift };
    }
  }
  if (missing.length > 0 || lowest === undefined) return { missing };
  return lowest;
}
