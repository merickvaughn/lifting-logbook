import {
  foreignFailedMigrations,
  localMigrationNames,
  rollBackForeignFailedMigrations,
} from './roll-back-foreign-failed-migrations';

type Row = Parameters<typeof foreignFailedMigrations>[0][number];

const DONE = new Date('2026-11-28T00:00:00Z');

function row(migration_name: string, over: Partial<Row> = {}): Row {
  return { migration_name, finished_at: null, rolled_back_at: null, ...over };
}

describe('foreignFailedMigrations (#1522)', () => {
  const local = new Set(['20261128000000_barbell_complex']);

  it("returns a failed row this build doesn't have", () => {
    expect(foreignFailedMigrations([row('20261128000001_other_branch')], local)).toEqual([
      '20261128000001_other_branch',
    ]);
  });

  it('leaves a failed row this build has, so its own branch still fails with P3009', () => {
    expect(foreignFailedMigrations([row('20261128000000_barbell_complex')], local)).toEqual([]);
  });

  it('ignores rows that finished or were already rolled back, and lists each name once', () => {
    const rows = [
      row('a_applied', { finished_at: DONE }),
      row('b_resolved', { rolled_back_at: DONE }),
      row('c_failed'),
      row('c_failed'),
    ];
    expect(foreignFailedMigrations(rows, local)).toEqual(['c_failed']);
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
  // Answers the queries in order: the table check, the migrate-lock check, then the failed rows.
  function fakePrisma(...answers: unknown[]) {
    return { $queryRaw: jest.fn(async () => answers.shift()) };
  }
  const quiet = () => undefined;

  it('resolves each foreign failed migration and returns their names', async () => {
    const resolve = jest.fn();
    const names = await rollBackForeignFailedMigrations({
      prisma: fakePrisma(
        [{ present: true }],
        [{ running: false }],
        [row('20261128000001_other_branch'), row('20261128000000_barbell_complex')],
      ),
      resolve,
      localNames: new Set(['20261128000000_barbell_complex']),
      log: quiet,
    });
    expect(names).toEqual(['20261128000001_other_branch']);
    expect(resolve.mock.calls).toEqual([['20261128000001_other_branch']]);
  });

  it('touches nothing while another session holds the migrate lock', async () => {
    const resolve = jest.fn();
    const prisma = fakePrisma([{ present: true }], [{ running: true }]);
    await expect(
      rollBackForeignFailedMigrations({ prisma, resolve, localNames: new Set(), log: quiet }),
    ).resolves.toEqual([]);
    expect(resolve).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('does nothing on a database Prisma has never migrated', async () => {
    const resolve = jest.fn();
    const prisma = fakePrisma([{ present: false }]);
    await expect(
      rollBackForeignFailedMigrations({ prisma, resolve, localNames: new Set(), log: quiet }),
    ).resolves.toEqual([]);
    expect(resolve).not.toHaveBeenCalled();
  });
});
