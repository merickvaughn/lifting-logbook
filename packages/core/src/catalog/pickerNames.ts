import { LIFT_NAMES } from '@lifting-logbook/types/values';
import { liftIdFor } from './liftIdentity';
import { LIFT_CATALOG } from './lifts';

/**
 * The built-in lifts a lift picker offers, one name per catalog lift (#2117): the preset names
 * the picker has always offered (`LIFT_NAMES`: "Squat", "Dips"), then every catalog lift none of
 * them names, by its catalog name. Keeping the preset names keeps the names the in-cycle pickers
 * write into 5/3/1 and RPT programs; adding the rest means no catalog lift is missing from a
 * picker. `GET /programs/:program/lifts` serves it with the lifter's custom lifts.
 */
export const PICKER_LIFT_NAMES: readonly string[] = Object.freeze(
  (() => {
    const named = new Set<string>(LIFT_NAMES.map(liftIdFor));
    return [...LIFT_NAMES, ...LIFT_CATALOG.filter((lift) => !named.has(lift.id)).map((lift) => lift.name as string)];
  })(),
);
