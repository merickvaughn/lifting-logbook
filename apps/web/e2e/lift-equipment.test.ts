/** @jest-environment node */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LIFT_CATALOG, liftSpellings } from '@lifting-logbook/core';
import { EQUIPMENT_IMPLIES } from '@lifting-logbook/types/values';

// The Playwright mock (e2e/mock-api.mjs) plans standing swaps (#2288) from lift-equipment.json,
// since it can't import core: CI runs the web tests before any library is built. This keeps the
// copy equal to core's catalog, so the mock can't drift from what the API decides. After a
// catalog change, rewrite it: `UPDATE_LIFT_EQUIPMENT=1 npx jest e2e/lift-equipment` in apps/web.
const FILE = join(__dirname, 'lift-equipment.json');

const lifts = LIFT_CATALOG.map((l) => [l.id, { spellings: [...liftSpellings(l.id)].sort(), setups: l.equipment }] as const);

test('lift-equipment.json is core’s catalog: every lift’s spellings and setups, and what implies what', () => {
  if (process.env.UPDATE_LIFT_EQUIPMENT === '1') {
    // A rewrite checks nothing, so it must never stand in for the check in CI.
    if (process.env.CI) throw new Error('UPDATE_LIFT_EQUIPMENT is for rewriting the file locally, not in CI');
    // One lift a line, so a catalog change reads as a small diff.
    const rows = lifts.map(([id, entry]) => `    ${JSON.stringify(id)}: ${JSON.stringify(entry)}`);
    writeFileSync(FILE, `{\n  "implies": ${JSON.stringify(EQUIPMENT_IMPLIES)},\n  "lifts": {\n${rows.join(',\n')}\n  }\n}\n`);
    return;
  }
  expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual({ implies: EQUIPMENT_IMPLIES, lifts: Object.fromEntries(lifts) });
});
