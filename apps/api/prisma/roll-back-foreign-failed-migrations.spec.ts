import {
  MIN_AGE_MS,
  foreignFailedMigrations,
  localMigrationNames,
  rollBackForeignFailedMigrations,
  type MigrationRow,
} from './roll-back-foreign-failed-migrations';

const NOW = new Date('2026-11-29T12:00:00Z');
const OLD = new Date(NOW.getTime() - MIN_AGE_MS - 1);
const RECENT = new Date(NOW.getTime() - MIN_AGE_MS + 60_000);

function row(migration_name: string, over: Partial<MigrationRow> = {}): MigrationRow {
  return { migration_name, started_at: OLD, finished_at: null, rolled_back_at: null, ...over };
}

describe('foreignFailedMigrations (#1522)', () => {
  const local = new Set(['20261128000000_barbell_complex']);

  it("rolls back an old failed row this build doesn't have", () => {
    expect(foreignFailedMigrations([row('20261128000001_other_branch')], local, NOW)).toEqual({
      rollBack: ['20261128000001_other_branch'],
      tooRecent: [],
    });
  });

  it('leaves a failed row this build has, so its own branch still fails with P3009', () => {
    expect(foreignFailedMigrations([row('20261128000000_barbell_complex')], local, NOW)).toEqual({
      rollBack: [],
      tooRecent: [],
    });
  });

  it("leaves a row whose migrate job may still be running", () => {
    expect(foreignFailedMigrations([row('x_other', { started_at: RECENT })], local, NOW)).toEqual({
      rollBack: [],
      tooRecent: ['x_other'],
    });
  });

  it('treats a name with any recent failed row as recent', () => {
    const rows = [row('x_other'), row('x_other', { started_at: RECENT })];
    expect(foreignFailedMigrations(rows, local, NOW)).toEqual({ rollBack: [], tooRecent: ['x_other'] });
  });

  it('ignores rows that finished or were already rolled back, and lists each name once', () => {
    const rows = [
      row('a_applied', { finished_at: OLD }),
      row('b_resolved', { rolled_back_at: OLD }),
      row('c_failed'),
      row('c_failed'),
    ];
    expect(foreignFailedMigrations(rows, local, NOW)).toEqual({ rollBack: ['c_failed'], tooRecent: [] });
  });
});

describe('localMigrationNames (#1522)', () => {
  it('reads the migration directories, not migration_lock.toml', () => {
    const names = localMigrationNames();
    expect(names.has('20261128000000_barbell_complex')).toBe(true);
    expect(names.has('migration_lock.toml')).toBe(false);
  });
});

describe('rollBackForeignFailedMigrations (#1522)', () => {
  // Answers the two queries in order: the table check, then the failed rows.
  function fakePrisma(present: boolean, rows: MigrationRow[]) {
    const answers: unknown[] = [[{ present }], rows];
    return { $queryRaw: jest.fn(async () => answers.shift()) } as never;
  }

  it('resolves each foreign failed migration and returns their names', async () => {
    const resolve = jest.fn();
    const names = await rollBackForeignFailedMigrations({
      prisma: fakePrisma(true, [row('20261128000001_other_branch'), row('20261128000000_barbell_complex')]),
      resolve,
      localNames: new Set(['20261128000000_barbell_complex']),
      now: NOW,
      log: () => undefined,
    });
    expect(names).toEqual(['20261128000001_other_branch']);
    expect(resolve.mock.calls).toEqual([['20261128000001_other_branch']]);
  });

  it('does nothing on a database Prisma has never migrated', async () => {
    const resolve = jest.fn();
    const prisma = fakePrisma(false, []);
    await expect(
      rollBackForeignFailedMigrations({ prisma, resolve, localNames: new Set(), now: NOW, log: () => undefined }),
    ).resolves.toEqual([]);
    expect(resolve).not.toHaveBeenCalled();
  });
});
