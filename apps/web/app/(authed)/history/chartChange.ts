/**
 * The change from a chart's first reading to its last, in words, so charts drawn to different
 * scales can be compared by their numbers rather than their slopes (#2996).
 */

/** One line's readings, oldest first, and the name it goes by when a chart has more than one. */
export interface ChangeSeries {
  name?: string;
  points: readonly { date: string; value: number }[];
}

// A true minus sign, which screen readers say as "minus" and which lines up with "+".
const MINUS = '\u{2212}';

function signed(n: number, text: string): string {
  return n > 0 ? `+${text}` : n < 0 ? `${MINUS}${text}` : text;
}

/**
 * "−1 in (−2.4%)", "+0.6 lbs (+0.3%)" or "no change". A body-fat reading is itself a percentage,
 * so its change is in percentage points, and the relative change follows it as for any unit.
 */
export function changeText(first: number, last: number, unit: string): string {
  // Readings carry at most two decimals; rounding drops float noise like 0.8000000000000114.
  const diff = Math.round((last - first) * 100) / 100;
  if (diff === 0) return 'no change';
  const amount = signed(diff, `${Math.abs(diff)} ${unit === '%' ? 'percentage points' : unit}`);
  if (first === 0) return amount;
  const pct = Math.round((Math.abs(diff) / Math.abs(first)) * 1000) / 10;
  return `${amount} (${pct === 0 ? '<0.1%' : signed(diff, `${pct}%`)})`;
}

/**
 * "Change since 2026-11-01: −1 in (−2.4%)". With sides: "Change since 2026-11-01: Left +0.6 in
 * (+4.1%), Right +0.3 in (+2.1%)", each side naming its own first date when the sides start on
 * different dates. A side with one reading says so. Undefined when no line has two readings.
 */
export function changeLine(series: readonly ChangeSeries[], unit: string): string | undefined {
  const lines = series.flatMap((s) => {
    const first = s.points[0];
    const last = s.points[s.points.length - 1];
    return first && last ? [{ name: s.name, first, last, count: s.points.length }] : [];
  });
  if (!lines.some((l) => l.count > 1)) return undefined;
  const firstDates = new Set(lines.map((l) => l.first.date));
  const shared = firstDates.size === 1 ? lines[0]?.first.date : undefined;
  // How long the change took, so charts over different periods aren't compared as equals.
  const end = lines.map((l) => l.last.date).sort().at(-1);
  const over = shared && end ? `over ${periodText(shared, end)}, ` : '';
  const parts = lines.map((l) => {
    const what = l.count > 1 ? changeText(l.first.value, l.last.value, unit) : 'one reading';
    const since = shared || l.count === 1 ? '' : ` since ${l.first.date}`;
    return `${l.name ? `${l.name} ` : ''}${what}${since}`;
  });
  return shared ? `Change ${over}since ${shared}: ${parts.join(', ')}` : `Change: ${parts.join(', ')}`;
}

/** "5 days", "6 weeks", "3 months": the time between two dates, in the unit a lifter counts in. */
export function periodText(from: string, to: string): string {
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  const [n, unit] = days < 14 ? [days, 'day'] : days < 63 ? [Math.round(days / 7), 'week'] : [Math.round(days / 30.44), 'month'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}
