// The layout of a chart of one value over time, shared by the web's and the app's charts (#3284).
// Each app draws it with its own primitives; this decides where things go.

const DAY_MS = 86_400_000;

/** The chart's size and margins, in the units it is drawn in. */
export type TimeChartBox = {
  width: number;
  height: number;
  /** Room on the left for a value label with its unit, "1000.5 lbs" (#2864). */
  padLeft: number;
  padX: number;
  padY: number;
};

/** One reading: an ISO date (YYYY-MM-DD) and its value, already in the unit shown. */
export type TimePoint = { date: string; value: number };

export type TimeChart = {
  /** The readings' x and y, in the order given. */
  xs: number[];
  ys: number[];
  min: number;
  max: number;
  /** Every reading at one value: the line is labelled once, at `flatY` (#2848). */
  flat: boolean;
  /** Where the highest and lowest value labels sit, level with their points but held apart. */
  highY: number;
  lowY: number;
  first: string;
  last: string;
  y: (value: number) => number;
};

/** The least gap between the highest and lowest labels, so they don't overlap. */
export const LABEL_GAP = 16;

/**
 * Where a chart of `points` (oldest first, at least one) draws them. The value axis spans at least
 * `minSpan`, centred on the readings, so a small change looks small (#2864). One date sits in the
 * middle of its axis.
 */
export function timeChart(points: readonly TimePoint[], box: TimeChartBox, minSpan: number): TimeChart {
  const { width, height, padLeft, padX, padY } = box;
  const days = points.map((p) => Date.parse(`${p.date}T00:00:00Z`) / DAY_MS);
  const values = points.map((p) => p.value);
  const [minDay, maxDay] = [Math.min(...days), Math.max(...days)];
  const [min, max] = [Math.min(...values), Math.max(...values)];
  const span = Math.max(max - min, minSpan);
  const top = (max + min) / 2 + span / 2;
  const x = (day: number) =>
    maxDay === minDay ? width / 2 : padLeft + ((day - minDay) / (maxDay - minDay)) * (width - padLeft - padX);
  const y = (value: number) => padY + ((top - value) / span) * (height - 2 * padY);
  const middle = (y(max) + y(min)) / 2;
  return {
    xs: days.map(x),
    ys: values.map(y),
    min,
    max,
    flat: max === min,
    highY: Math.min(y(max), middle - LABEL_GAP / 2),
    lowY: Math.max(y(min), middle + LABEL_GAP / 2),
    first: points[0]?.date ?? '',
    last: points[points.length - 1]?.date ?? '',
    y,
  };
}

/** The index of the x nearest `at`; the first of a tie. */
export function nearestIndex(xs: readonly number[], at: number): number {
  return xs.reduce((best, x, i) => (Math.abs(x - at) < Math.abs((xs[best] ?? x) - at) ? i : best), 0);
}

/** The picked date's index: `picked` when it is one of `dates`, else the newest (#2991). */
export function pickedIndex(dates: readonly string[], picked: string | undefined): number {
  const at = picked === undefined ? -1 : dates.indexOf(picked);
  return at >= 0 ? at : dates.length - 1;
}
