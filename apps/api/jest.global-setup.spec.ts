// The migrate-deploy retry in jest.global-setup.js (#2531): a lone P1001 from a container that has
// just started is tried again; anything else fails at once with the migration message.
// The module's export is a bare `module.exports = async function`, so it is required, not imported.
const { runMigrateDeploy } = require('./jest.global-setup') as {
  runMigrateDeploy: (
    run: () => void,
    options?: { attempts?: number; delayMs?: number; sleep?: (ms: number) => Promise<void> },
  ) => Promise<void>;
};

// What execSync throws with piped stdio: Prisma's text is on stderr, not in the message.
function execError(stderr: string): Error {
  return Object.assign(new Error('Command failed: npx prisma migrate deploy --schema=schema.prisma'), {
    stdout: 'Datasource "db": PostgreSQL database "lifting_test", schema "public" at "localhost:32771"\n',
    stderr,
  });
}

const P1001 = execError("Error: P1001: Can't reach database server at `localhost:32771`\n");
const P3018 = execError('Error: P3018\n\nA migration failed to apply. New migrations cannot be applied.\n');

describe('runMigrateDeploy (#2531)', () => {
  let sleeps: number[];
  const sleep = async (ms: number) => {
    sleeps.push(ms);
  };

  beforeEach(() => {
    sleeps = [];
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('tries again after a P1001 and succeeds when a later attempt passes', async () => {
    const run = jest
      .fn()
      .mockImplementationOnce(() => {
        throw P1001;
      })
      .mockImplementationOnce(() => undefined);

    await expect(runMigrateDeploy(run, { attempts: 3, delayMs: 5000, sleep })).resolves.toBeUndefined();

    expect(run).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([5000]);
  });

  it('stops after the last P1001 and says the database could not be reached, not the migrations', async () => {
    const run = jest.fn(() => {
      throw P1001;
    });

    const failure = runMigrateDeploy(run, { attempts: 3, delayMs: 5000, sleep });

    await expect(failure).rejects.toThrow(/Could not reach the started Testcontainers Postgres/);
    await expect(failure).rejects.toThrow(/P1001 \(can't reach database server\) on all 3 attempts/);
    await expect(failure).rejects.toThrow(/The migrations never ran, so they are not the cause/);
    await expect(failure).rejects.not.toThrow(/failure is in the migration step itself/);
    expect(run).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([5000, 5000]);
  });

  it('fails at once on any other migration error, with the migration message', async () => {
    const run = jest.fn(() => {
      throw P3018;
    });

    const failure = runMigrateDeploy(run, { attempts: 3, delayMs: 5000, sleep });

    await expect(failure).rejects.toThrow(/`prisma migrate deploy` failed against the started Testcontainers Postgres/);
    expect(run).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);
  });

  it('does not retry a failure that names P1001 alongside another error code', async () => {
    const run = jest.fn(() => {
      throw execError("Error: P1001: Can't reach database server\nError: P3009: failed migrations found\n");
    });

    await expect(runMigrateDeploy(run, { attempts: 3, delayMs: 5000, sleep })).rejects.toThrow(
      /`prisma migrate deploy` failed/,
    );
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does not retry a timeout, which carries no Prisma code', async () => {
    const run = jest.fn(() => {
      throw Object.assign(new Error('spawnSync npx ETIMEDOUT'), { code: 'ETIMEDOUT' });
    });

    await expect(runMigrateDeploy(run, { attempts: 3, delayMs: 5000, sleep })).rejects.toThrow(
      /`prisma migrate deploy` failed/,
    );
    expect(run).toHaveBeenCalledTimes(1);
  });
});
