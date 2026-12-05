// TEMPORARY measurement probe for #1655: calibrates the growth tests on the CI runner.
// Removed again before merge.
import { appendFileSync } from 'fs';
import { LiftHistoryRow, segmentLiftHistory } from './segmentLiftHistory';

const OUT = process.env.PROBE_OUT ?? 'C:/Users/brown/AppData/Local/Temp/claude/s/512898745232/scratchpad/probe.jsonl';
const WRITE_FILE = process.platform === 'win32';
const LABEL = process.env.PROBE_LABEL ?? (!WRITE_FILE ? 'linear-ci' : 'linear');
const TRIALS = Number(process.env.PROBE_TRIALS ?? (!WRITE_FILE ? 5 : 6));

const day = (n: number): Date => new Date(Date.UTC(2026, 0, 5 + n));
const RPT_DAYS = [
  ['Bench Press', 'Barbell Row', 'Overhead Press'],
  ['Squat', 'Romanian Deadlift', 'Calf Raises'],
  ['Deadlift', 'Weighted Pull-ups', 'Dips'],
];
interface Row extends LiftHistoryRow {
  id: string;
}
type Extra = Partial<Pick<Row, 'program' | 'macrocycleNum' | 'workoutNum' | 'setNum' | 'weight'>>;
function session(dayNum: number, lifts: readonly string[], extra: Extra = {}): Row[] {
  return lifts.map((lift) => ({ id: `${dayNum}:${lift}`, date: day(dayNum), lift, ...extra }));
}
function run(
  days: readonly (readonly string[])[],
  start: number,
  count: number,
  { spacing = 2, extra = () => ({}) }: { spacing?: number; extra?: (i: number) => Extra } = {},
): Row[] {
  return Array.from({ length: count }, (_, i) => session(start + i * spacing, days[i % days.length] ?? [], extra(i))).flat();
}
const WEIGHTS = { descending: [100, 90, 80], ascending: [80, 90, 100], straight: [50, 50, 50] } as const;
const STRAIGHT_LIFTS = new Set(['Calf Raises']);
function withSets(rows: readonly Row[], order: 'ascending' | 'descending'): Row[] {
  return rows.flatMap((row) =>
    (STRAIGHT_LIFTS.has(row.lift) ? WEIGHTS.straight : WEIGHTS[order]).map((weight, i) => ({
      ...row,
      id: `${row.id}:${i + 1}`,
      setNum: i + 1,
      weight,
    })),
  );
}
const lastDay = (rows: readonly Row[]): number =>
  rows.reduce(
    (last, r) => (r.date ? Math.max(last, Math.round((r.date.getTime() - day(0).getTime()) / 86_400_000)) : last),
    -Infinity,
  );
const segment = (rows: Row[]) => segmentLiftHistory(rows, { importDate: day(lastDay(rows) + 2), sourceProgram: 'rpt' });

const cases: [string, number, (n: number) => Row[]][] = [
  ['noProgram', 20_000, (n) => Array.from({ length: n }, (_, i): Row => ({ id: `${i}`, date: day(i), lift: 'Zercher Squat' }))],
  [
    'longStretch',
    16_000,
    (n) => withSets(run(RPT_DAYS, 0, n, { spacing: 1, extra: () => ({ program: 'GZCLP' }) }), 'descending'),
  ],
  [
    'blockLabels',
    12_000,
    (n) => run(RPT_DAYS, 0, n, { spacing: 1, extra: (i) => ({ program: `Block ${i + 1}`, macrocycleNum: i + 1 }) }),
  ],
];

describe('probe', () => {
  it.each(cases)('%s', (name, large, rowsFor) => {
    const sizes = [large / 16, large / 8, large];
    const timed = (rows: Row[]) => {
      const started = performance.now();
      segment(rows);
      return performance.now() - started;
    };
    for (let t = 0; t < TRIALS; t++) {
      // Fresh inputs each trial, as each test builds its own.
      const inputs = sizes.map((n) => rowsFor(n));
      const samples: number[][] = sizes.map(() => []);
      for (let r = 0; r < 6; r++) inputs.forEach((rows, k) => samples[k]?.push(timed(rows)));
      const line = JSON.stringify({ label: LABEL, name, sizes, samples });
      if (WRITE_FILE) appendFileSync(OUT, line + '\n');
      if (process.env.PROBE_LOG || !WRITE_FILE) process.stdout.write('PROBE ' + line + '\n');
    }
  }, 600_000);
});
