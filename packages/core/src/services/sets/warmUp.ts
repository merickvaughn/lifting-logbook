import type { WarmUpBasis } from '@lifting-logbook/types';
import { PROG_SPEC_WARMUP_PCTS, WARMUP_BASE_REPS } from '../../constants/config';

/**
 * A program row's warm-up (#2697, design on #2691): none, a named ramp, or a custom list of sets.
 * The row stores it as text in `warmUpPct` (the `Warm-Up %` column of a spec file), which this
 * module reads and writes:
 *
 * - blank or `None`: no warm-up;
 * - `Light`, `Medium` or `Heavy`: a named ramp ({@link WARM_UP_RAMPS});
 * - sets as `40x5, 50x4, 60x3`: each a percentage, then `x` and its reps (`%` and `×` are allowed);
 *   a set with no reps gets 5, 4, 3, ... by its place, as every warm-up did before;
 * - a number at most 1 with no `%` is a fraction (`.4,.6,.8`, the form stored before #2697, at
 *   reps 5, 4, 3, ...); any other number is a percentage.
 *
 * Each set's share is of the row's basis ({@link WarmUpBasis}): the top working set, or the max.
 */

/** A warm-up set: its share of the basis as a fraction (`0.4`), and its reps. */
export interface WarmUpSet {
  pct: number;
  reps: number;
}

/** The named ramps' keys, in the order a picker lists them. */
const WARM_UP_RAMP_NAMES = ['light', 'medium', 'heavy'] as const;
export type WarmUpRampName = (typeof WARM_UP_RAMP_NAMES)[number];

/** A row's warm-up, read. */
export type WarmUp =
  | { kind: 'none' }
  | { kind: 'ramp'; name: WarmUpRampName }
  | { kind: 'custom'; sets: WarmUpSet[] };

/** The named ramps (#2691 decision 1), fewer and heavier sets as the top set nears a max. */
const WARM_UP_RAMPS: Readonly<Record<WarmUpRampName, { label: string; sets: readonly WarmUpSet[] }>> = {
  light: { label: 'Light', sets: [{ pct: 0.5, reps: 5 }, { pct: 0.7, reps: 3 }] },
  medium: { label: 'Medium', sets: [{ pct: 0.4, reps: 5 }, { pct: 0.6, reps: 3 }, { pct: 0.8, reps: 2 }] },
  heavy: {
    label: 'Heavy',
    sets: [{ pct: 0.4, reps: 5 }, { pct: 0.55, reps: 3 }, { pct: 0.7, reps: 2 }, { pct: 0.85, reps: 1 }],
  },
};

/** The reps of a warm-up set that names none, by its place: 5, 4, 3, ..., at least 1. */
const positionalWarmUpReps = (index: number): number => Math.max(1, WARMUP_BASE_REPS - index);

/** The bounds a custom warm-up is held to: a share above 0 and at most 100%, whole reps 1 to 20, up to 8 sets. */
const WARM_UP_LIMITS = { MAX_SETS: 8, MAX_REPS: 20, MAX_PCT: 1 } as const;

const FORMAT_MESSAGE =
  'Warm-Up % must be None, Light, Medium, Heavy, or sets like 40x5, 50x4, 60x3 (a percentage, then x and the reps), or be blank';

/** What a warm-up's text reads as: a warm-up, or why it isn't one. */
export type WarmUpRead = { warmUp: WarmUp } | { problem: string };

/** One set's text: a number, an optional `%`, then optionally `x` (or `×`) and whole reps. */
const SET_TEXT = /^(\d+(?:\.\d+)?|\.\d+)\s*(%?)\s*(?:[x×]\s*(\d+))?$/i;

/**
 * Reads a warm-up's text (#2697), from a spec file, the editor or the API, and checks its bounds.
 * Blank is none.
 */
export function parseWarmUp(text: string | null | undefined): WarmUpRead {
  const raw = String(text ?? '').trim();
  if (raw === '' || raw.toLowerCase() === 'none') return { warmUp: { kind: 'none' } };
  const name = WARM_UP_RAMP_NAMES.find((n) => n === raw.toLowerCase());
  if (name) return { warmUp: { kind: 'ramp', name } };

  // An empty part, as a trailing comma leaves, is skipped, as the reading before #2697 skipped it.
  const parts = raw.split(',').map((p) => p.trim()).filter((p) => p !== '');
  if (parts.length === 0) return { warmUp: { kind: 'none' } };
  const sets: WarmUpSet[] = [];
  for (const [i, part] of parts.entries()) {
    const m = SET_TEXT.exec(part);
    if (!m) return { problem: FORMAT_MESSAGE };
    const [, number = '', percent, reps] = m;
    const value = Number(number);
    // A number above 1 and below 10 with no `%` is refused, not read: before #2697 it was a
    // fraction (1.05 planned 105%), now it would be a percentage, and no warm-up is either. Stored
    // text so refused keeps its old reading through readWarmUp.
    if (percent !== '%' && value > 1 && value < 10)
      return { problem: `Warm-Up % can't tell whether ${number} is a fraction or a percentage: write a percentage such as 40, or a fraction such as 0.4` };
    // A number at most 1 with no `%` is a fraction, as every warm-up stored before #2697 is;
    // anything else is a percentage, rounded so its text reads back as the same fraction.
    const fraction = percent !== '%' && value <= 1;
    sets.push({
      pct: fraction ? value : Number((value / 100).toFixed(6)),
      reps: reps === undefined ? positionalWarmUpReps(i) : Number(reps),
    });
  }
  const problem = warmUpSetsProblem(sets);
  return problem ? { problem } : { warmUp: { kind: 'custom', sets } };
}

/** Why a custom warm-up's sets are out of bounds ({@link WARM_UP_LIMITS}), or null. */
function warmUpSetsProblem(sets: readonly WarmUpSet[]): string | null {
  const { MAX_SETS, MAX_REPS, MAX_PCT } = WARM_UP_LIMITS;
  if (sets.length > MAX_SETS) return `A warm-up has at most ${MAX_SETS} sets`;
  if (sets.some((s) => !(s.pct > 0 && s.pct <= MAX_PCT)))
    return 'Each warm-up set is more than 0% and at most 100% of what warm-ups are of';
  if (sets.some((s) => !(Number.isInteger(s.reps) && s.reps >= 1 && s.reps <= MAX_REPS)))
    return `Each warm-up set has 1 to ${MAX_REPS} reps`;
  return null;
}

/**
 * A warm-up as the database and a spec file write it (#2697): blank for none, the ramp's label, or
 * the sets as `40x5, 50x4, 60x3`. {@link parseWarmUp} reads it back unchanged.
 */
export function formatWarmUp(warmUp: WarmUp): string {
  if (warmUp.kind === 'none') return '';
  if (warmUp.kind === 'ramp') return WARM_UP_RAMPS[warmUp.name].label;
  return warmUp.sets.map((s) => `${formatWarmUpPct(s.pct)}x${s.reps}`).join(', ');
}

/** A share as a percentage's number, `0.4706` as `47.06`. */
export function formatWarmUpPct(pct: number): string {
  return String(Number((pct * 100).toFixed(4)));
}

/** A warm-up's sets, in the order they're done. */
export function warmUpSets(warmUp: WarmUp): readonly WarmUpSet[] {
  if (warmUp.kind === 'none') return [];
  if (warmUp.kind === 'ramp') return WARM_UP_RAMPS[warmUp.name].sets;
  return warmUp.sets;
}

/**
 * A stored warm-up read back (#2697). Text {@link parseWarmUp} refuses, which no check stopped
 * before #2697, plans as it always did: each number that reads as one above 0 is a fraction, at
 * reps 5, 4, 3, ..., so no stored program changes its plan.
 */
export function readWarmUp(text: string | null | undefined): WarmUp {
  const read = parseWarmUp(text);
  if ('warmUp' in read) return read.warmUp;
  const sets = PROG_SPEC_WARMUP_PCTS(String(text ?? ''))
    .filter((p) => !isNaN(p) && p > 0)
    .map((pct, i) => ({ pct, reps: positionalWarmUpReps(i) }));
  return sets.length === 0 ? { kind: 'none' } : { kind: 'custom', sets };
}

/** A warm-up's name for a person: the ramp's label, `Custom`, or `None`. */
export function warmUpLabel(warmUp: WarmUp): string {
  if (warmUp.kind === 'none') return 'None';
  if (warmUp.kind === 'ramp') return WARM_UP_RAMPS[warmUp.name].label;
  return 'Custom';
}

/** The `Warm-Up Of` cell's words for each basis. */
const BASIS_TEXT: Readonly<Record<WarmUpBasis, string>> = { top_set: 'top set', training_max: 'training max' };

/** A basis as a spec file writes it: `top set` or `training max`. */
export function formatWarmUpBasis(basis: WarmUpBasis | null | undefined): string {
  return BASIS_TEXT[basis ?? 'top_set'];
}

/**
 * Reads a `Warm-Up Of` cell (#2697): `top set` or `training max` in any case and spacing (`TM` too),
 * or blank for the top set. Null for anything else.
 */
export function parseWarmUpBasis(text: string | null | undefined): WarmUpBasis | null {
  const raw = String(text ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  if (raw === '' || raw === 'top set') return 'top_set';
  if (raw === 'training max' || raw === 'tm') return 'training_max';
  return null;
}

/** The basis a row's warm-ups are of: its own, or the top set when unset. */
export const warmUpBasisOf = (row: { warmUpBasis?: WarmUpBasis | null }): WarmUpBasis =>
  row.warmUpBasis ?? 'top_set';
