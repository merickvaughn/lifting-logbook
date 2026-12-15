// Worker database names must differ between checkouts as well as between workers (#1671):
// worktrees sharing the docker-compose.test.yml Postgres would otherwise force-drop each
// other's databases in jest.global-setup.js.
import { createWorkerDatabases, workerDatabaseName, workerDatabaseUrl } from './jest.worker-db';

const mockQueries: string[] = [];
jest.mock('pg', () => ({
  Client: jest.fn().mockImplementation(() => ({
    connect: async () => undefined,
    query: async (sql: string) => {
      mockQueries.push(sql);
    },
    end: async () => undefined,
  })),
}));

const WORKERS = [1, 2, 3, 4];
const names = (root: string) => WORKERS.map((id) => workerDatabaseName('lifting_test', id, root));

describe('workerDatabaseName (#1671)', () => {
  const rootA = '/repos/lifting-logbook/apps/api';
  const rootB = '/repos/lifting-logbook/.claude/worktrees/other/apps/api';

  it('gives two checkouts disjoint names', () => {
    const b = new Set(names(rootB));
    expect(names(rootA).filter((n) => b.has(n))).toEqual([]);
  });

  it('gives one checkout the same names every time', () => {
    expect(names(rootA)).toEqual(names(rootA));
  });

  it('gives each worker in a checkout its own name', () => {
    expect(new Set(names(rootA)).size).toBe(WORKERS.length);
  });

  it('keeps the name a valid Postgres identifier (at most 63 bytes)', () => {
    expect(workerDatabaseName('lifting_test', 1, rootA)).toMatch(/^lifting_test_[0-9a-f]{8}_w1$/);
  });

  it('points a URL at the name derived from this checkout', () => {
    const url = workerDatabaseUrl('postgresql://u:p@localhost:5433/lifting_test', 2);
    expect(new URL(url).pathname).toBe(`/${workerDatabaseName('lifting_test', 2, __dirname)}`);
  });
});

describe('createWorkerDatabases (#2115)', () => {
  // A forced-RLS database left by a run that died before teardown is dropped here, in setup,
  // which Jest doesn't time, so the suite's beforeAll never pays DROP DATABASE's checkpoint.
  it("drops a leftover forced-RLS database and role before replacing each worker's database", async () => {
    mockQueries.length = 0;
    await createWorkerDatabases('postgresql://lifting:lifting@localhost:5433/lifting_test', 2);
    expect(mockQueries).toEqual(
      [1, 2].flatMap((id) => {
        const name = workerDatabaseName('lifting_test', id);
        return [
          `DROP DATABASE IF EXISTS "${name}_forced_rls" WITH (FORCE)`,
          `DROP ROLE IF EXISTS "${name}_forced_rls_migrator"`,
          `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`,
          `CREATE DATABASE "${name}" TEMPLATE "lifting_test"`,
        ];
      }),
    );
  });
});
