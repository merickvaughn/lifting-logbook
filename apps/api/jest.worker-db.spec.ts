// Worker database names must differ between checkouts as well as between workers (#1671):
// worktrees sharing the docker-compose.test.yml Postgres would otherwise force-drop each
// other's databases in jest.global-setup.js.
import { workerDatabaseName, workerDatabaseUrl } from './jest.worker-db';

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
