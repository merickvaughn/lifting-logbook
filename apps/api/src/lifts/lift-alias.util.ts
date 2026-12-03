import { BadRequestException } from '@nestjs/common';
import {
  CUSTOM_LIFT_MAX_NAME_LENGTH,
  buildImportSlotMap,
  complexIdOf,
  liftAliasTargets,
  lookupLift,
} from '@lifting-logbook/core';
import { CustomLift } from '@lifting-logbook/types';

/** Most aliases one import may remember: one per distinct lift name, far more than a sheet has. */
const MAX_REMEMBERED_LIFTS = 500;

/**
 * The aliases an import commit's `rememberLifts` field asks to save (#1574), each a sheet's spelling
 * and the id of the lift it means.
 *
 * Nothing here refuses, so a Remember tick, which the wizard sets by default, can't fail an import.
 * An entry is left out when:
 * - its spelling is empty, longer than a lift name may be, or already names a lift (a catalog name
 *   or alias, a slot-map name, a custom lift or a `complex:` row): an alias under such a name would
 *   shadow the catalog for this lifter;
 * - its lift isn't one, such as a custom lift deleted since Preview. The commit's own row check
 *   reports that row, and the alias is never saved pointing at nothing.
 *
 * The id saved is one that resolves (liftAliasTargets) to what the lift as chosen stores, so a
 * second import of the file stores the same lift: the lift's id where that resolves to it, else the
 * name as chosen, as for a per-entry alias such as `Weighted Pull-ups` (kept as written, #947) or
 * `Back Squat` (stored as written, while its id `back-squat` is stored as itself).
 */
export function liftAliasesToSave(
  requested: Record<string, string>,
  customLifts: readonly CustomLift[],
): { name: string; liftId: string }[] {
  const stores = buildImportSlotMap(customLifts);
  const targets = liftAliasTargets(customLifts);
  const aliases = new Map<string, string>();
  for (const [spelling, lift] of Object.entries(requested)) {
    const name = spelling.trim();
    if (name === '' || name.length > CUSTOM_LIFT_MAX_NAME_LENGTH) continue;
    if (Object.prototype.hasOwnProperty.call(stores, name) || complexIdOf(name) !== undefined) continue;
    const stored = Object.prototype.hasOwnProperty.call(stores, lift) ? stores[lift] : undefined;
    if (stored === undefined) continue;
    const { builtIn, custom } = lookupLift(lift, customLifts);
    // The id first, so a catalog rename doesn't strand the alias; the lift as chosen where import
    // stores that name rather than its id's value.
    const liftId = [custom?.id, builtIn?.id, lift].find((id) => id !== undefined && targets[id] === stored);
    if (liftId !== undefined) aliases.set(name, liftId);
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
