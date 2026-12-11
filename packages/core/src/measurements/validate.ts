// Validation of the values one `PUT /measurements/:date` records (#1865), against the catalog.
import type { BodyMeasurementValue } from '@lifting-logbook/types';
import { BODY_FAT_METHODS } from '@lifting-logbook/types/values';
import { isCalculatedBodyFatMethod } from './bodyFat';
import { convertWeight } from '../utils/weightUnit';
import {
  getMeasurementKind,
  MEASUREMENT_SIDES,
  UNITS_BY_VALUE_TYPE,
  type MeasurementKindDef,
  type MeasurementSide,
} from './catalog';

const CM_PER_IN = 2.54;

/** `value` in its kind's base unit (lb, in or %), where the catalog's bounds are. */
function inBaseUnit(value: number, unit: string): number {
  if (unit === 'kg') return convertWeight(value, 'kg', 'lbs');
  if (unit === 'cm') return value / CM_PER_IN;
  return value;
}

/** The kind whose values carry a method (#2071). */
export const BODY_FAT_KIND = 'body_fat';

function problemWith(def: MeasurementKindDef, { side = 'none', value, unit, method }: BodyMeasurementValue): string | null {
  if (!MEASUREMENT_SIDES.includes(side)) return `side must be one of ${MEASUREMENT_SIDES.join(', ')}`;
  if (method !== undefined) {
    if (def.id !== BODY_FAT_KIND) return `${def.label} has no method`;
    if (!BODY_FAT_METHODS.includes(method)) return `method must be one of ${BODY_FAT_METHODS.join(', ')}`;
    if (isCalculatedBodyFatMethod(method)) return `${method} is calculated from tape measurements, not recorded`;
  }
  if (side !== 'none' && !def.limb) return `${def.label} has no sides`;
  const units = UNITS_BY_VALUE_TYPE[def.valueType];
  if (!units.includes(unit)) return `${def.label} is recorded in ${units.join(' or ')}, not ${unit}`;
  if (typeof value !== 'number' || !Number.isFinite(value)) return `${def.label} must be a number`;
  const base = inBaseUnit(value, unit);
  if (base < def.bounds.min || base > def.bounds.max) return `${def.label} of ${value} ${unit} is outside its range`;
  return null;
}

/** A body-fat value's method, `not_recorded` when none was sent; undefined for every other kind. */
export function bodyFatMethodOf(value: Pick<BodyMeasurementValue, 'kind' | 'method'>): BodyMeasurementValue['method'] {
  if (value.kind !== BODY_FAT_KIND) return undefined;
  return value.method ?? 'not_recorded';
}

/**
 * The sides a value of `kind` on `side` replaces besides its own: a limb holds one form per date,
 * one `none` value or a `left` and a `right`. Empty for a kind that isn't a limb.
 */
export function replacedSides(kind: string, side: MeasurementSide): MeasurementSide[] {
  if (!getMeasurementKind(kind)?.limb) return [];
  return side === 'none' ? ['left', 'right'] : ['none'];
}

/**
 * The first reason the values can't be recorded together, or null when they can. Each value needs a
 * catalog kind, a side the kind allows, a unit that fits its value type, and a value inside the
 * kind's bounds. A kind and side (and, for body fat, method) may appear once, and a limb may not
 * carry `none` beside a side, since one date holds either one value for a limb or a left and a
 * right. Only body fat carries a method, and never a calculated one.
 */
export function findMeasurementProblem(values: readonly BodyMeasurementValue[]): string | null {
  if (values.length === 0) return 'values must not be empty';
  const seen = new Set<string>();
  const sidesByKind = new Map<string, Set<string>>();
  for (const [i, entry] of values.entries()) {
    const def = getMeasurementKind(entry.kind);
    if (!def) return `values[${i}].kind ${String(entry.kind)} is not a measurement`;
    const problem = problemWith(def, entry);
    if (problem) return `values[${i}]: ${problem}`;
    const side = entry.side ?? 'none';
    const key = `${def.id}:${side}:${bodyFatMethodOf(entry) ?? ''}`;
    if (seen.has(key)) return `values has ${def.label} (${side}) more than once`;
    seen.add(key);
    const sides = sidesByKind.get(def.id) ?? new Set<string>();
    sides.add(side);
    sidesByKind.set(def.id, sides);
    if (sides.has('none') && sides.size > 1) return `${def.label} can't be recorded both once and by side on one date`;
  }
  return null;
}
