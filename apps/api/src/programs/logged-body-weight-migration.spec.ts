import { readFileSync } from 'fs';
import { join } from 'path';
import { builtInLiftFor, isCanonicalAlias, LIFT_CATALOG, liftSpellings } from '@lifting-logbook/core';

// 20261205120000_lift_record_logged_body_weight names lifts in SQL, where the catalog can't reach
// (#1613): the built-in bodyweight lifts' reserved spellings, their other spellings, a focus pool's
// bodyweight spellings, and the reserved names a custom lift can't take over. It listed what the
// catalog had when it was written. An applied migration never changes, while the catalog grows, so
// this checks only that each name it lists is still what its list says: a typo or a misfiled name
// fails it.
const MIGRATION_SQL = join(
  __dirname,
  '../../prisma/migrations/20261205120000_lift_record_logged_body_weight/migration.sql',
);

/** The quoted names in each of the backfill's lift lists matching `pattern`, in file order. */
function lists(pattern: RegExp): string[][] {
  const sql = readFileSync(MIGRATION_SQL, 'utf8');
  return [...sql.matchAll(pattern)].map((m) => [...(m[1] ?? '').matchAll(/'([^']*)'/g)].map((n) => n[1] ?? ''));
}

/** `lookupLift`'s reserved names: a slot-map name, or a catalog id one maps to, that is a built-in. */
const reserved = (name: string) => isCanonicalAlias(name) && builtInLiftFor(name) !== undefined;

describe('20261205120000_lift_record_logged_body_weight (#1613)', () => {
  const bodyweight = new Set(
    LIFT_CATALOG.filter((lift) => lift.isBodyweightComponent).flatMap((lift) => liftSpellings(lift.id)),
  );
  const setLists = lists(/lr\."lift" IN \(([^)]*)\)/g);
  const poolLists = lists(/entry ->> 'lift' IN \(([^)]*)\)/g);
  const notInLists = lists(/lr\."lift" NOT IN \(([^)]*)\)/g);

  it('finds each list', () => {
    expect([setLists.length, poolLists.length, notInLists.length]).toEqual([2, 1, 1]);
    for (const listed of [...setLists, ...poolLists, ...notInLists]) expect(listed.length).toBeGreaterThan(0);
  });

  it('lists the reserved bodyweight spellings, then the others', () => {
    const [reservedSpellings = [], otherSpellings = []] = setLists;
    expect(reservedSpellings.filter((name) => !bodyweight.has(name) || !reserved(name))).toEqual([]);
    expect(otherSpellings.filter((name) => !bodyweight.has(name) || reserved(name))).toEqual([]);
  });

  it('lists only bodyweight spellings for a focus pool', () => {
    expect((poolLists[0] ?? []).filter((name) => !bodyweight.has(name))).toEqual([]);
  });

  it('keeps a custom lift off reserved names only', () => {
    expect((notInLists[0] ?? []).filter((name) => !reserved(name))).toEqual([]);
  });
});
