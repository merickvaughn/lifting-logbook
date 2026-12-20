/**
 * The strength qualities a lift can train (#2306), in the order the app lists them. They are a
 * tag on a lift, not a muscle: weekly set counts and overlap checks don't read them. What each
 * one means, with its source, is in docs/glossary.md.
 */
export const STRENGTH_QUALITIES = [
  'Maximal strength',
  'Power',
  'Isometric strength',
  'Eccentric strength',
  'Strength endurance',
  'Grip',
  'Unilateral and stability',
  'Rotational',
] as const;

export type StrengthQuality = (typeof STRENGTH_QUALITIES)[number];
