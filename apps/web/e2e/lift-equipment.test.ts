/** @jest-environment node */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LIFT_CATALOG, liftSpellings } from '@lifting-logbook/core';
import { EQUIPMENT_IMPLIES } from '@lifting-logbook/types/values';

// The Playwright mock (e2e/mock-api.mjs) plans standing swaps (#2288) from lift-equipment.json,
// since it can't import core: CI runs the web tests before any library is built. This keeps the
// copy equal to core's catalog, so the mock can't drift from what the API decides.
test('lift-equipment.json is core’s catalog: every lift’s spellings and setups, and what implies what', () => {
  const table = JSON.parse(readFileSync(join(__dirname, 'lift-equipment.json'), 'utf8'));
  expect(table).toEqual({
    implies: EQUIPMENT_IMPLIES,
    lifts: Object.fromEntries(
      LIFT_CATALOG.map((l) => [l.id, { spellings: [...liftSpellings(l.id)].sort(), setups: l.equipment }]),
    ),
  });
});
