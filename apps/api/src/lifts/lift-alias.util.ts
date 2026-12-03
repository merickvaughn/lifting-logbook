import { BadRequestException } from '@nestjs/common';
import { CUSTOM_LIFT_MAX_NAME_LENGTH, buildImportSlotMap, complexIdOf, lookupLift } from '@lifting-logbook/core';
import { CustomLift } from '@lifting-logbook/types';

/** Most aliases one import may remember: one per distinct lift name, far more than a sheet has. */
export const MAX_REMEMBERED_LIFTS = 500;

/**
 * The aliases an import commit's `rememberLifts` field asks to save (#1574), each a sheet's spelling
 * and the lift id it means.
 *
 * A spelling that already names a lift is left out rather than refused: a catalog name, catalog
 * alias, slot-map name, custom lift or `complex:` row resolves without an alias, and one saved under
 * it would shadow the catalog for this lifter. Leaving it out keeps a Remember tick from failing the
 * whole commit. An aliased spelling that resolves only through an alias may be pointed elsewhere.
 *
 * A lift that isn't one is a 400: the wizard only sends lifts it resolved. That includes a custom
 * lift deleted since, so an alias never starts out pointing at nothing.
 */
export function liftAliasesToSave(
  requested: Record<string, string>,
  customLifts: readonly CustomLift[],
): { name: string; liftId: string }[] {
  const resolves = buildImportSlotMap(customLifts);
  const aliases = new Map<string, string>();
  for (const [spelling, lift] of Object.entries(requested)) {
    const name = spelling.trim();
    if (name === '' || name.length > CUSTOM_LIFT_MAX_NAME_LENGTH) {
      throw new BadRequestException(`A remembered lift name must be 1 to ${CUSTOM_LIFT_MAX_NAME_LENGTH} characters`);
    }
    const { builtIn, custom } = lookupLift(lift, customLifts);
    const liftId = custom?.id ?? builtIn?.id;
    if (liftId === undefined) throw new BadRequestException(`'${lift}' is not a lift`);
    if (Object.prototype.hasOwnProperty.call(resolves, name) || complexIdOf(name) !== undefined) continue;
    aliases.set(name, liftId);
  }
  return [...aliases].map(([name, liftId]) => ({ name, liftId }));
}

/** Parses the commit's `rememberLifts` field: a JSON object of sheet spelling to lift. */
export function parseRememberLifts(field: string | undefined): Record<string, string> {
  if (field === undefined) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(field);
  } catch {
    throw new BadRequestException('Invalid JSON in form field: rememberLifts');
  }
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    !Object.values(parsed).every((lift) => typeof lift === 'string')
  ) {
    throw new BadRequestException('`rememberLifts` must be a JSON object of lift name to lift');
  }
  if (Object.keys(parsed).length > MAX_REMEMBERED_LIFTS) {
    throw new BadRequestException(`\`rememberLifts\` may name at most ${MAX_REMEMBERED_LIFTS} lifts`);
  }
  return parsed as Record<string, string>;
}
