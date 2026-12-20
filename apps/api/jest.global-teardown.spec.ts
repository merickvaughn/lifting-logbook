// On a server Jest didn't start (DATABASE_URL passthrough, e.g. the docker-compose.test.yml
// Postgres several worktrees share), teardown drops this checkout's worker databases and no
// other's (#1671). CI's DB job runs on Testcontainers, so this is the branch's only coverage.
import { workerDatabaseName } from './jest.worker-db';

const mockQueries: string[] = [];
const mockConnections: string[] = [];
let mockFailConnect = false;
jest.mock('pg', () => ({
  Client: jest.fn().mockImplementation(({ connectionString }: { connectionString: string }) => ({
    connect: async () => {
      if (mockFailConnect) throw new Error('connection refused');
      mockConnections.push(connectionString);
    },
    query: async (sql: string) => {
      mockQueries.push(sql);
    },
    end: async () => undefined,
  })),
}));

// The module's export is a bare `module.exports = async function`, so it is required, not imported.
const globalTeardown: (config: { maxWorkers: number }) => Promise<void> = require('./jest.global-teardown');

const OWNER_URL = 'postgresql://lifting:lifting@localhost:5433/lifting_test';
const globals = globalThis as { __LL_PG_CONTAINER__?: { stop: () => Promise<void> } };

describe('globalTeardown (#1671)', () => {
  beforeEach(() => {
    mockQueries.length = 0;
    mockConnections.length = 0;
    mockFailConnect = false;
    process.env.LIFTING_TC_OWNER_DATABASE_URL = OWNER_URL;
  });
  afterEach(() => {
    delete process.env.LIFTING_TC_OWNER_DATABASE_URL;
    delete globals.__LL_PG_CONTAINER__;
    jest.restoreAllMocks();
  });

  it("drops only this checkout's worker databases, and the forced-RLS suite's, on a server it didn't start", async () => {
    await globalTeardown({ maxWorkers: 3 });
    expect(mockConnections).toEqual(['postgresql://lifting:lifting@localhost:5433/postgres']);
    expect(mockQueries).toEqual(
      [1, 2, 3].flatMap((id) => {
        const name = workerDatabaseName('lifting_test', id);
        return [
          `DROP DATABASE IF EXISTS "${name}_forced_rls" WITH (FORCE)`,
          `DROP ROLE IF EXISTS "${name}_forced_rls_migrator"`,
          `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`,
        ];
      }),
    );
  });

  it('stops a Testcontainers Postgres and drops nothing', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const stop = jest.fn().mockResolvedValue(undefined);
    globals.__LL_PG_CONTAINER__ = { stop };
    await globalTeardown({ maxWorkers: 3 });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(mockQueries).toEqual([]);
  });

  it("warns rather than failing the run when the container can't be stopped (#1726)", async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    globals.__LL_PG_CONTAINER__ = { stop: jest.fn().mockRejectedValue(new Error('(HTTP code 500) server error')) };
    await expect(globalTeardown({ maxWorkers: 3 })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      '[jest.global-teardown] Could not stop the Postgres testcontainer: (HTTP code 500) server error',
    );
  });

  it('warns rather than failing the run when the server is unreachable', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockFailConnect = true;
    await expect(globalTeardown({ maxWorkers: 3 })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Could not drop the per-worker databases'));
  });
});
