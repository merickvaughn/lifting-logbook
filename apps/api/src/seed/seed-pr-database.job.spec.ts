import { databaseName, runSeedJob, type SeedJobLogEntry } from './seed-pr-database.job';
import { buildSeedPlan } from './seed-plan';

const USER = 'user_seed_job_spec';
const PR_URL = 'postgresql://migrator:pw@10.0.0.3:5432/lifting_logbook_pr?sslmode=disable';
const SHARED_URL = 'postgresql://migrator:pw@10.0.0.3:5432/lifting_logbook?sslmode=disable';

function run(overrides: Partial<Parameters<typeof runSeedJob>[0]> = {}) {
  const written: ReturnType<typeof buildSeedPlan>[] = [];
  const logs: SeedJobLogEntry[] = [];
  const result = runSeedJob({
    userId: USER,
    databaseUrl: PR_URL,
    now: new Date('2026-12-28T12:00:00.000Z'),
    write: async (plan) => {
      written.push(plan);
    },
    log: (entry) => logs.push(entry),
    ...overrides,
  });
  return { result, written, logs };
}

describe('databaseName', () => {
  it('reads the name after the last slash, without the query string', () => {
    expect(databaseName(PR_URL)).toBe('lifting_logbook_pr');
    expect(databaseName('postgresql://h/lifting_logbook')).toBe('lifting_logbook');
    expect(databaseName('')).toBe('');
  });
});

describe('runSeedJob (#3215)', () => {
  it("writes the seed plan for the given user into the PR database", async () => {
    const { result, written, logs } = run();
    expect(await result).toBe(0);
    expect(written).toHaveLength(1);
    const [plan] = written;
    if (!plan) throw new Error('no plan written');
    const rows = [plan.userSettings, plan.dashboard, ...plan.macrocycles, ...plan.trainingMaxes, ...plan.liftRecords];
    for (const row of rows) expect(row.userId).toBe(USER);
    expect(plan.macrocycles.filter((m) => m.status === 'in-progress')).toHaveLength(1);
    expect(logs).toEqual([expect.objectContaining({ severity: 'INFO', database: 'lifting_logbook_pr' })]);
  });

  it('refuses the shared staging database and writes nothing', async () => {
    const { result, written, logs } = run({ databaseUrl: SHARED_URL });
    expect(await result).toBe(1);
    expect(written).toHaveLength(0);
    expect(logs[0]).toMatchObject({ severity: 'ERROR', database: 'lifting_logbook' });
  });

  it('does nothing, successfully, when no user id is set', async () => {
    const { result, written, logs } = run({ userId: '' });
    expect(await result).toBe(0);
    expect(written).toHaveLength(0);
    expect(logs[0]).toMatchObject({ severity: 'WARNING' });
  });

  it('fails when the write fails', async () => {
    const { result, logs } = run({
      write: async () => {
        throw new Error('connection refused');
      },
    });
    expect(await result).toBe(1);
    expect(logs[0]).toMatchObject({ severity: 'ERROR', error: 'connection refused' });
  });
});
