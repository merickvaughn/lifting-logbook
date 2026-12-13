import { readFileSync } from 'fs';
import path from 'path';
import { LENGTH_UNIT_OPTIONS } from '@lifting-logbook/types/values';

// Needs no database: the settings DTO accepts LENGTH_UNIT_OPTIONS, so a unit it allows and the
// CHECK refuses would be a 500 on write (#1865), as body-measurement-migration.db.e2e.spec.ts
// checks for body_measurement.
describe('20261209100000_user_settings_length_unit CHECK constraint (#1865)', () => {
  it('allows exactly LENGTH_UNIT_OPTIONS', () => {
    const sql = readFileSync(
      path.join(__dirname, '../../prisma/migrations/20261209100000_user_settings_length_unit/migration.sql'),
      'utf8',
    );
    const match = /"user_settings_lengthUnit_check" CHECK \("lengthUnit" IN \(([^)]*)\)\)/.exec(sql);
    const listed = match?.[1]?.split(',').map((v) => v.trim().replace(/^'|'$/g, '')) ?? [];
    expect(listed.sort()).toEqual([...LENGTH_UNIT_OPTIONS].sort());
  });
});
