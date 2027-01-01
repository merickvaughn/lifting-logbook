// Rules for correcting and deleting a weigh-in, shared by the web's History and the app's (#3284).

import { displayWeight, formatWeight } from '@lifting-logbook/core';
import type { BodyWeightResponse, WeightUnit } from '@lifting-logbook/types';

/** The least the weight axis spans, so a small change looks small (#2864). */
export const MIN_WEIGHT_SPAN: Record<WeightUnit, number> = { lbs: 10, kg: 5 };

/**
 * The weight chart's spoken label: its dates and range, then how many weigh-ins and the latest, so
 * a screen reader hears where it ends without moving on to the readout (#3366). The web's and the
 * app's charts both use it.
 */
export function weightChartLabel(
  points: readonly { date: string; value: number }[],
  chart: { min: number; max: number; flat: boolean; first: string; last: string },
  unit: WeightUnit,
): string {
  const { min, max, flat, first, last } = chart;
  const range = flat ? `steady at ${min} ${unit}` : `between ${min} and ${max} ${unit}`;
  const latest = points[points.length - 1];
  const count = `${points.length} weigh-in${points.length === 1 ? '' : 's'}`;
  return `Body weight from ${first} to ${last}, ${range}: ${count}${latest ? `, the latest ${latest.value} ${unit}` : ''}`;
}

/** What saving a typed weight should do. */
export type WeighInSave =
  | { kind: 'invalid'; message: string }
  /** The weight it was filled with: saving that rounded value would replace one stored in the other unit. */
  | { kind: 'unchanged' }
  | { kind: 'save'; value: number };

/** Checks a typed weight; `filled` is what an edit started with, none when adding. */
export function weighInSave(raw: string, filled?: string): WeighInSave {
  const value = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(value) || value <= 0) return { kind: 'invalid', message: 'Enter a weight above 0.' };
  if (filled !== undefined && value === Number(filled)) return { kind: 'unchanged' };
  return { kind: 'save', value };
}

/**
 * What a save says, named with the weight and what it replaced, so saving the same date again says
 * something new (#2872).
 */
export function weighInSavedMessage(entries: readonly BodyWeightResponse[], date: string, value: number, unit: WeightUnit): string {
  const before = entries.find((e) => e.date === date);
  const replacing = !before
    ? ''
    : displayWeight(before.weight, before.unit, unit) === value
      ? ', the weight it already had'
      : `, replacing ${formatWeight(before.weight, before.unit, unit)}`;
  return `Saved ${value} ${unit} for ${date}${replacing}.`;
}

/**
 * A rejected request (400 or 422) whose body gives the API's own reason, such as a weight out of
 * range or a bad date, shows that reason; anything else, including an expired session or a rate
 * limit, gets `fallback`. It reads the shape of api-client's `ApiClientError` (`status`, `body`,
 * `message`), which this package can't import; the mobile History test "shows the API's reason
 * when a save is refused" sends a real 422 through api-client, so a change to that shape fails it.
 */
export function bodyWeightError(err: unknown, fallback: string): string {
  if (typeof err !== 'object' || err === null) return fallback;
  const { status, body, message } = err as { status?: unknown; body?: { message?: unknown } | null; message?: unknown };
  const rejected = status === 400 || status === 422;
  return rejected && body?.message !== undefined && typeof message === 'string' ? message : fallback;
}
