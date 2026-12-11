import { LiftingProgramSpec } from '../models/LiftingProgramSpec';
import { complexLift } from '../services/maxes/complexMax';
import { KnownProgram, knownProgramFromSpec, liftKey, matchProgramForLifts } from './programMatching';

// Canonical program-length registry + read-time block expansion (issue #680).
export * from './programLengths';
// Matching lift history to a program (import macrocycle proposal, decision 9).
export { knownProgramFromSpec, liftKey, matchProgramForLifts } from './programMatching';
export type { KnownProgram, ProgramMatch, SetOrder } from './programMatching';

/**
 * Built-in program specs, keyed by program ID. Single source of truth for
 * built-in spec data: the in-memory spec adapter
 * (apps/api/src/adapters/in-memory/lifting-program-spec.adapter.ts) seeds itself
 * from every entry here, so a preset added here is automatically served by
 * getProgramSpec — no separate seed wiring step is required (issue #739).
 *
 * ADD AN ENTRY HERE when a new program is made available in onboarding.
 * Also update PROGRAM_DEFAULTS in apps/api/src/programs/macrocycle-generation.service.ts —
 * that registry is separate, and a missing entry there degrades macrocycle generation
 * for the new program. That coupling is enforced by the guard test
 * apps/api/src/programs/program-defaults.registry-sync.spec.ts (issue #747).
 *
 * Every row without its own progression is tagged `amrap_gated` below, so a lifter's own lift
 * values or default never change how a built-in program progresses (#1210, ADR-043).
 *
 * A row of 8 or more reps without its own `loadPct` gets one below ({@link highRepLoadPct}), so no
 * built-in row asks for more reps than its weight allows (#1843).
 */
const PRESET_ROWS: Record<string, LiftingProgramSpec[]> = {
  // inferProgramFromLiftRecords picks the smallest program containing a history's lifts, so
  // this order matters only to break a tie between equally small programs.
  leangains: [
    // Day A — offset 0 (Mon: Chest / Back)
    { week: 1, offset: 0, lift: 'Bench Press',       order: 1, sets: 3, reps: 6,  amrap: true,  increment: 5,   warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound' },
    { week: 1, offset: 0, lift: 'Weighted Pull-ups', order: 2, sets: 3, reps: 6,  amrap: true,  increment: 2.5, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound' },
    { week: 1, offset: 0, lift: 'Incline DB Press',  order: 3, sets: 3, reps: 8,  amrap: false, increment: 5,   warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0,   activation: 'compound' },
    { week: 1, offset: 0, lift: 'Cable Row',         order: 4, sets: 3, reps: 10, amrap: false, increment: 5,   warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0,   activation: 'compound' },
    // Day B — offset 2 (Wed: Legs)
    { week: 1, offset: 2, lift: 'Squat',             order: 1, sets: 3, reps: 6,  amrap: true,  increment: 10,  warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound' },
    { week: 1, offset: 2, lift: 'Romanian Deadlift', order: 2, sets: 3, reps: 8,  amrap: false, increment: 10,  warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0,   activation: 'compound' },
    { week: 1, offset: 2, lift: 'Leg Curl',          order: 3, sets: 3, reps: 10, amrap: false, increment: 5,   warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0,   activation: 'isolation' },
    { week: 1, offset: 2, lift: 'Calf Raises',       order: 4, sets: 4, reps: 12, amrap: false, increment: 5,   warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0,   activation: 'isolation' },
    // Day C — offset 4 (Fri: Shoulders / Arms)
    { week: 1, offset: 4, lift: 'Overhead Press',    order: 1, sets: 3, reps: 6,  amrap: true,  increment: 5,   warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound' },
    { week: 1, offset: 4, lift: 'Deadlift',          order: 2, sets: 1, reps: 5,  amrap: false, increment: 10,  warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0,   activation: 'compound' },
    { week: 1, offset: 4, lift: 'Lateral Raises',    order: 3, sets: 4, reps: 12, amrap: false, increment: 5,   warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0,   activation: 'isolation' },
    { week: 1, offset: 4, lift: 'Dips',              order: 4, sets: 3, reps: 8,  amrap: false, increment: 5,   warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0,   activation: 'compound' },
  ],
  rpt: [
    // Day A — offset 0 (Mon: Chest / Back / Shoulders)
    { week: 1, offset: 0, lift: 'Bench Press',      order: 1, sets: 3, reps: 6, amrap: true,  increment: 5,   warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound' },
    { week: 1, offset: 0, lift: 'Barbell Row',       order: 2, sets: 3, reps: 6, amrap: true,  increment: 5,   warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound' },
    { week: 1, offset: 0, lift: 'Overhead Press',    order: 3, sets: 3, reps: 6, amrap: true,  increment: 5,   warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound' },
    // Day B — offset 2 (Wed: Legs)
    { week: 1, offset: 2, lift: 'Squat',             order: 1, sets: 3, reps: 6, amrap: true,  increment: 10,  warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound' },
    { week: 1, offset: 2, lift: 'Romanian Deadlift', order: 2, sets: 3, reps: 6, amrap: true,  increment: 10,  warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound' },
    { week: 1, offset: 2, lift: 'Calf Raises',       order: 3, sets: 4, reps: 12, amrap: false, increment: 5,  warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0,   activation: 'isolation' },
    // Day C — offset 4 (Fri: Back / Arms)
    { week: 1, offset: 4, lift: 'Deadlift',          order: 1, sets: 3, reps: 6, amrap: true,  increment: 10,  warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound' },
    { week: 1, offset: 4, lift: 'Weighted Pull-ups', order: 2, sets: 3, reps: 6, amrap: true,  increment: 2.5, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound' },
    { week: 1, offset: 4, lift: 'Dips',              order: 3, sets: 3, reps: 6, amrap: true,  increment: 5,   warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound' },
  ],
  '5-3-1': [
    // Each row climbs to its top set, the last, which is AMRAP (#1819).
    // Week 1: 3×5 (65/75/85% TM)
    { week: 1, offset: 0, lift: 'Squat',         increment: 5,  order: 1, sets: 3, reps: 5, amrap: true, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound', ascending: true },
    { week: 1, offset: 0, lift: 'Bench Press',    increment: 5,  order: 2, sets: 3, reps: 5, amrap: true, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound', ascending: true },
    { week: 1, offset: 3, lift: 'Deadlift',       increment: 10, order: 1, sets: 3, reps: 5, amrap: true, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound', ascending: true },
    { week: 1, offset: 3, lift: 'Overhead Press', increment: 5,  order: 2, sets: 3, reps: 5, amrap: true, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound', ascending: true },
    // Week 2: 3×3 (70/80/90% TM)
    { week: 2, offset: 0, lift: 'Squat',         increment: 5,  order: 1, sets: 3, reps: 3, amrap: true, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound', ascending: true },
    { week: 2, offset: 0, lift: 'Bench Press',    increment: 5,  order: 2, sets: 3, reps: 3, amrap: true, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound', ascending: true },
    { week: 2, offset: 3, lift: 'Deadlift',       increment: 10, order: 1, sets: 3, reps: 3, amrap: true, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound', ascending: true },
    { week: 2, offset: 3, lift: 'Overhead Press', increment: 5,  order: 2, sets: 3, reps: 3, amrap: true, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound', ascending: true },
    // Week 3: 5/3/1 (75/85/95% TM, last set AMRAP), 5, 3 and 1+ reps (#1819)
    { week: 3, offset: 0, lift: 'Squat',         increment: 5,  order: 1, sets: 3, reps: 1, amrap: true, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound', ascending: true, setReps: [5, 3, 1] },
    { week: 3, offset: 0, lift: 'Bench Press',    increment: 5,  order: 2, sets: 3, reps: 1, amrap: true, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound', ascending: true, setReps: [5, 3, 1] },
    { week: 3, offset: 3, lift: 'Deadlift',       increment: 10, order: 1, sets: 3, reps: 1, amrap: true, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound', ascending: true, setReps: [5, 3, 1] },
    { week: 3, offset: 3, lift: 'Overhead Press', increment: 5,  order: 2, sets: 3, reps: 1, amrap: true, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.1, activation: 'compound', ascending: true, setReps: [5, 3, 1] },
  ],
  // 10×10, the Experience Life version of German Volume Training (Nicole Radziszewski, after
  // Charles Poliquin): https://experiencelife.lifetime.life/article/10-sets-10-reps/ (#1825). Every
  // set of a lift uses one weight. The article starts it at a 12-rep max on the lower days and a
  // 20-rep max on the upper days; from a training max of 90% of a one-rep max that is 75% below
  // and two thirds above (60% of a one-rep max, Poliquin's figure for a 20-rep max; Brzycki puts
  // 60% nearer 15 reps) (#1841). Each upper day is one
  // superset (group A). When every set reaches its reps, the lift's weight gains 5 lb. Its 90 s
  // rest and slow lowering aren't planned (#1822).
  'gvt-10x10': [
    // Monday (lower): straight sets.
    { week: 1, offset: 0, lift: 'Squat',                  order: 1, sets: 10, reps: 6,  amrap: false, increment: 5, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0, activation: 'compound', progression: 'linear', loadPct: 0.75 },
    { week: 1, offset: 0, lift: 'Dumbbell Lunge',         order: 2, sets: 10, reps: 6,  amrap: false, increment: 5, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0, activation: 'compound', progression: 'linear', loadPct: 0.75 },
    // Tuesday (upper): a superset.
    { week: 1, offset: 1, lift: 'Incline Dumbbell Press', order: 1, sets: 10, reps: 10, amrap: false, increment: 5, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0, activation: 'compound', progression: 'linear', loadPct: 2 / 3, group: 'A' },
    { week: 1, offset: 1, lift: 'Dumbbell Row',           order: 2, sets: 10, reps: 10, amrap: false, increment: 5, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0, activation: 'compound', progression: 'linear', loadPct: 2 / 3, group: 'A' },
    // Thursday (lower): straight sets.
    { week: 1, offset: 3, lift: 'Front Squat',            order: 1, sets: 10, reps: 6,  amrap: false, increment: 5, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0, activation: 'compound', progression: 'linear', loadPct: 0.75 },
    { week: 1, offset: 3, lift: 'Romanian Deadlift',      order: 2, sets: 10, reps: 6,  amrap: false, increment: 5, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0, activation: 'compound', progression: 'linear', loadPct: 0.75 },
    // Saturday (upper): a superset. The article's close-grip, palms-up pulldown is Lat Pulldown,
    // which doesn't record the grip.
    { week: 1, offset: 5, lift: 'Lat Pulldown',           order: 1, sets: 10, reps: 10, amrap: false, increment: 5, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0, activation: 'compound', progression: 'linear', loadPct: 2 / 3, group: 'A' },
    { week: 1, offset: 5, lift: 'Dumbbell Bench Press',   order: 2, sets: 10, reps: 10, amrap: false, increment: 5, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0, activation: 'compound', progression: 'linear', loadPct: 2 / 3, group: 'A' },
  ],
  '531-bbb': bbbRows(),
  'javorek-complexes': javorekRows(),
};

/**
 * 5/3/1 Boring But Big, from Jim Wendler's own page (example 1):
 * https://www.jimwendler.com/blogs/jimwendler-com/101077382-boring-but-big (#1825). Four days a
 * week: the day's main lift on the 5/3/1 wave, then 5×10 of the same lift at 50% of its training
 * max, then lat work (press and bench days) or abs (deadlift and squat days), 5 sets each.
 *
 * - The main sets plan 85/75/65%, 90/80/70% and 95/85/75% of the max, then a 60/50/40% deload:
 *   `loadPct` is the top set and `wtDecrementPct` steps 10 points of the max. They climb to the top
 *   set, the last (`ascending`), and the 5/3/1 week plans 5, 3 and 1+ reps (`setReps`, #1819).
 * - The max rises once per 4-week cycle, 5 lb for press and bench and 10 lb for deadlift and squat
 *   (`percent_wave`). The wave ends with the 5/3/1 week: the deload's rows hold the max.
 * - The 5×10 is the lift's second slot (`loadPct` 0.5, `holdsMax`), cut to 3×10 in the deload week,
 *   one of the two choices the page gives.
 * - The page names no lat or ab movement and no reps for abs: the preset plans Lat Pulldown and
 *   Cable Crunch, 5×10, from a max the lifter sets (`manual`), at the high-rep share of it
 *   ({@link highRepLoadPct}).
 */
function bbbRows(): LiftingProgramSpec[] {
  const days = [
    { offset: 0, lift: 'Overhead Press', increment: 5, assistance: 'Lat Pulldown' },
    { offset: 1, lift: 'Deadlift', increment: 10, assistance: 'Cable Crunch' },
    { offset: 3, lift: 'Bench Press', increment: 5, assistance: 'Lat Pulldown' },
    { offset: 4, lift: 'Squat', increment: 10, assistance: 'Cable Crunch' },
  ];
  // Each week's top set as a share of the max, and its reps.
  const weeks = [
    { week: 1, top: 0.85, reps: 5 },
    { week: 2, top: 0.9, reps: 3 },
    { week: 3, top: 0.95, reps: 1 },
    { week: 4, top: 0.6, reps: 5, deload: true },
  ];
  return weeks.flatMap(({ week, top, reps, deload }) => {
    const weekType = deload ? { weekType: 'deload' as const } : {};
    return days.flatMap(({ offset, lift, increment, assistance }) => [
      {
        week, offset, lift, increment, order: 1, sets: 3, reps, amrap: !deload,
        // Warm-ups are shares of the row's load (the max × loadPct), so 40/50/60% of the max is
        // each divided by `top`. The deload's own sets are those three, so it has none.
        warmUpPct: deload ? '' : [0.4, 0.5, 0.6].map((pct) => Number((pct / top).toFixed(4))).join(','),
        loadPct: top, wtDecrementPct: 0.1 / top, ascending: true,
        ...(week === 3 ? { setReps: [5, 3, 1] } : {}),
        activation: 'compound', progression: 'percent_wave' as const, ...weekType,
        // The deload holds the max, so the 5/3/1 week ends the wave and skipping a deload
        // doesn't cost the cycle's increase.
        ...(deload ? { holdsMax: true } : {}),
      },
      {
        week, offset, lift, increment, order: 2, sets: deload ? 3 : 5, reps: 10, amrap: false,
        warmUpPct: '', loadPct: 0.5, wtDecrementPct: 0, holdsMax: true,
        activation: 'compound', progression: 'percent_wave' as const, ...weekType,
      },
      {
        week, offset, lift: assistance, increment: 5, order: 3, sets: 5, reps: 10, amrap: false,
        warmUpPct: '', wtDecrementPct: 0,
        activation: assistance === 'Cable Crunch' ? 'isolation' : 'compound', progression: 'manual' as const, ...weekType,
      },
    ]);
  });
}

/**
 * Istvan Javorek's Barbell Complex 1 and 2 (https://istvanjavorek.com/page2.html), planned as the
 * built-in complexes of the same names (#1818):
 *
 * - Each round runs the five lifts back to back with one bar. The weight rises across rounds with
 *   the heaviest last (`ascending`, #1819), each round 10 points of the max below the next, and is
 *   loaded from the weakest lift's max, as Javorek loads a complex from its hardest lift.
 * - Javorek has a newcomer start at one round and build to two to four. The program starts at two
 *   and adds a round a week up to four.
 * - The page gives no schedule or load: Complex 1 (6 reps a lift) runs Monday and Friday with its
 *   top round at 60% of the weakest max, Complex 2 (3 reps) Wednesday at 70%.
 * - Complex sets move no max, so the program never changes one.
 */
function javorekRows(): LiftingProgramSpec[] {
  const days = [
    { offset: 0, complex: 'javorek-1', reps: 6, loadPct: 0.6 },
    { offset: 2, complex: 'javorek-2', reps: 3, loadPct: 0.7 },
    { offset: 4, complex: 'javorek-1', reps: 6, loadPct: 0.6 },
  ];
  return [2, 3, 4, 4].flatMap((rounds, i) =>
    days.map(({ offset, complex, reps, loadPct }) => ({
      week: i + 1, offset, lift: complexLift(complex), order: 1, sets: rounds, reps, amrap: false, increment: 5,
      warmUpPct: '', wtDecrementPct: 0.1, activation: 'compound', loadPct, ascending: true,
    })),
  );
}

/**
 * The share of the training max a built-in row of `reps` reps plans at when it states none (#1843);
 * undefined below 8 reps, where the row plans at the max. A training max is 90% of a one-rep max
 * (`trainingMaxFromOneRepMax`), more than can be lifted for 8 reps or more. These shares put the
 * sets at about 77%, 68% and 63% of a one-rep max, under the Brzycki estimate for the reps with
 * room for several sets and for rounding to the bar. They don't cover 15 reps or more: the
 * view-models test over every preset fails for a row that goes past its estimate.
 */
function highRepLoadPct(reps: number): number | undefined {
  if (reps >= 12) return 0.7;
  if (reps >= 10) return 0.75;
  if (reps >= 8) return 0.85;
  return undefined;
}

export const PRESET_BASE_SPECS: Record<string, LiftingProgramSpec[]> = Object.fromEntries(
  Object.entries(PRESET_ROWS).map(([id, rows]) => [
    id,
    rows.map((row) => {
      const loadPct = row.loadPct ?? highRepLoadPct(row.reps);
      return { progression: 'amrap_gated' as const, ...row, ...(loadPct !== undefined && { loadPct }) };
    }),
  ]),
);

function isLiftingProgramSpec(row: unknown): row is LiftingProgramSpec {
  if (!row || typeof row !== 'object') return false;
  const r = row as Record<string, unknown>;
  return (
    typeof r['week'] === 'number' &&
    typeof r['offset'] === 'number' &&
    typeof r['lift'] === 'string' &&
    (r['lift'] as string).length > 0 &&
    typeof r['increment'] === 'number' &&
    typeof r['order'] === 'number' &&
    typeof r['sets'] === 'number' &&
    typeof r['reps'] === 'number' &&
    (typeof r['amrap'] === 'string' || typeof r['amrap'] === 'boolean') &&
    typeof r['warmUpPct'] === 'string' &&
    typeof r['wtDecrementPct'] === 'number' &&
    typeof r['activation'] === 'string'
  );
}

export function parseProgramSpecFlexible(rows: unknown[]): LiftingProgramSpec[] | null {
  if (!rows.length) return null;
  const result: LiftingProgramSpec[] = [];
  for (const row of rows) {
    if (!isLiftingProgramSpec(row)) return null;
    result.push(row);
  }
  return result;
}

/** The built-in programs as {@link KnownProgram}s, in {@link PRESET_BASE_SPECS} order. */
export const BUILT_IN_KNOWN_PROGRAMS: readonly KnownProgram[] = Object.entries(
  PRESET_BASE_SPECS,
).map(([id, spec]) => knownProgramFromSpec(id, spec));

/**
 * Built-in programs an import never infers from its lifts. Matching counts every lift some
 * program plans as known, and needs one program holding all of a stretch's known lifts, so
 * these programs' lifts (Lat Pulldown, Dumbbell Row, Front Squat) would stop a 5/3/1 or RPT
 * history with those accessories matching the program it was run under (#1825). They are
 * still named by a `Program` column, and offered when the lifter assigns a stretch. #1842
 * tracks matching that lets them back in.
 */
const UNMATCHED_BUILT_INS: ReadonlySet<string> = new Set(['gvt-10x10', '531-bbb', 'javorek-complexes']);

/** The built-in programs an import's lifts can match: {@link BUILT_IN_KNOWN_PROGRAMS} without {@link UNMATCHED_BUILT_INS}. */
export const BUILT_IN_MATCHED_PROGRAMS: readonly KnownProgram[] = BUILT_IN_KNOWN_PROGRAMS.filter(
  (p) => !UNMATCHED_BUILT_INS.has(p.id),
);

const BUILT_IN_LIFTS: ReadonlySet<string> = new Set(BUILT_IN_MATCHED_PROGRAMS.flatMap((p) => [...p.lifts]));

/**
 * The built-in program a lift history belongs to: the smallest one containing every lift in
 * it that some matched built-in program has ({@link BUILT_IN_MATCHED_PROGRAMS},
 * {@link matchProgramForLifts}). A lift in none of them
 * (an accessory) is left out, as import segmentation does. `null` when no built-in program
 * contains the rest, or there are none.
 */
export function inferProgramFromLiftRecords(liftHistory: string[]): string | null {
  const known = liftHistory.filter((lift) => BUILT_IN_LIFTS.has(liftKey(lift)));
  const match = matchProgramForLifts(known, BUILT_IN_MATCHED_PROGRAMS);
  return match ? match.program.id : null;
}
