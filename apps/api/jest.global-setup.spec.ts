// The migrate-deploy retry in jest.global-setup.js (#2531): a lone P1001 from a container that has
// just started is tried again; anything else fails at once with the migration message. And the
// message when the container doesn't start: a failed image pull is told apart from a Docker that
// doesn't answer (#2571). And a container that vanishes mid-start is started again (#2680).
// The module's export is a bare `module.exports = async function`, so it is required, not imported.
const globalSetup = require('./jest.global-setup') as ((globalConfig: { maxWorkers: number }) => Promise<void>) & {
  runMigrateDeploy: (
    run: () => void,
    options?: { attempts?: number; delayMs?: number; sleep?: (ms: number) => Promise<void> },
  ) => Promise<void>;
  startContainer: <T>(
    start: () => Promise<T>,
    options?: { attempts?: number; delayMs?: number; sleep?: (ms: number) => Promise<void> },
  ) => Promise<T>;
  containerStartFailedMessage: (err: unknown, attempts?: number) => string;
};
const { runMigrateDeploy, startContainer, containerStartFailedMessage } = globalSetup;

// The container whose start() each test below stubs (#2571). globalSetup requires the module only
// on its Testcontainers path, so this mock touches nothing else in the file.
const mockStart = jest.fn();
jest.mock('@testcontainers/postgresql', () => ({
  PostgreSqlContainer: jest.fn().mockImplementation(() => {
    const builder = {
      withDatabase: () => builder,
      withUsername: () => builder,
      withPassword: () => builder,
      start: mockStart,
    };
    return builder;
  }),
}));

describe('globalSetup when the container does not start (#2571)', () => {
  let skipDbE2e: string | undefined;

  beforeEach(() => {
    // An empty DATABASE_URL (jest.env.setup.js blanks it) and no skip flag take the Testcontainers path.
    skipDbE2e = process.env.LIFTING_SKIP_DB_E2E;
    process.env.LIFTING_SKIP_DB_E2E = '';
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    mockStart.mockReset();
  });
  afterEach(() => {
    process.env.LIFTING_SKIP_DB_E2E = skipDbE2e ?? '';
    jest.restoreAllMocks();
  });

  it('says an image could not be pulled when Docker has no such image', async () => {
    // The error CI's Lint & Test job got on 2026-12-20, when Docker Hub didn't deliver Ryuk.
    mockStart.mockRejectedValue(new Error('(HTTP code 404) no such container - No such image: testcontainers/ryuk:0.14.0'));

    const failure = globalSetup({ maxWorkers: 1 });

    await expect(failure).rejects.toThrow(/an image it needs could not be pulled/);
    await expect(failure).rejects.toThrow(/Docker is running/);
    await expect(failure).rejects.toThrow(/pull-testcontainers-images\.js/);
    await expect(failure).rejects.toThrow(/Underlying error: .*No such image: testcontainers\/ryuk:0\.14\.0/);
    await expect(failure).rejects.not.toThrow(/Docker appears unreachable/);
  });

  it('says an image could not be pulled when Docker Hub rate-limits the pull', async () => {
    mockStart.mockRejectedValue(new Error('toomanyrequests: You have reached your pull rate limit.'));

    await expect(globalSetup({ maxWorkers: 1 })).rejects.toThrow(/an image it needs could not be pulled/);
  });

  it('still says Docker appears unreachable when the daemon does not answer', async () => {
    mockStart.mockRejectedValue(new Error('connect ENOENT //./pipe/docker_engine'));

    const failure = globalSetup({ maxWorkers: 1 });

    await expect(failure).rejects.toThrow(/Docker appears unreachable/);
    await expect(failure).rejects.not.toThrow(/could not be pulled/);
  });
});

// The error a local full run got on 2026-12-21 when another run removed the container mid-start.
const VANISHED = new Error(
  '(HTTP code 404) no such container - No such container: 7962e6a8d5a8f0c1b2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5',
);

describe('startContainer (#2680)', () => {
  let sleeps: number[];
  const sleep = async (ms: number) => {
    sleeps.push(ms);
  };

  beforeEach(() => {
    sleeps = [];
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('tries again with a new container after one vanishes mid-start, and returns the started one', async () => {
    const started = { getConnectionUri: () => 'postgresql://x' };
    const start = jest.fn().mockRejectedValueOnce(VANISHED).mockResolvedValueOnce(started);

    await expect(startContainer(start, { attempts: 3, delayMs: 5000, sleep })).resolves.toBe(started);
    expect(start).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([5000]);
  });

  it('stops after the last attempt and says the container vanished, not that Docker is unreachable', async () => {
    const start = jest.fn().mockRejectedValue(VANISHED);

    const failure = startContainer(start, { attempts: 3, delayMs: 5000, sleep });

    await expect(failure).rejects.toThrow(/gone before it finished starting, on all 3 attempts/);
    await expect(failure).rejects.toThrow(/Underlying error: .*No such container: 7962e6a8d5a8/);
    await expect(failure).rejects.not.toThrow(/Docker appears unreachable/);
    expect(start).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([5000, 5000]);
  });

  it('does not retry an unreachable daemon', async () => {
    const start = jest.fn().mockRejectedValue(new Error('connect ENOENT //./pipe/docker_engine'));

    await expect(startContainer(start, { attempts: 3, delayMs: 5000, sleep })).rejects.toThrow(
      /Docker appears unreachable/,
    );
    expect(start).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);
  });

  it('does not retry a missing image, which Docker also reports as 404 no such container', async () => {
    const start = jest
      .fn()
      .mockRejectedValue(new Error('(HTTP code 404) no such container - No such image: testcontainers/ryuk:0.14.0'));

    await expect(startContainer(start, { attempts: 3, delayMs: 5000, sleep })).rejects.toThrow(
      /an image it needs could not be pulled/,
    );
    expect(start).toHaveBeenCalledTimes(1);
  });
});

describe('containerStartFailedMessage (#2680)', () => {
  it('says the container vanished for a 404 no such container, not that Docker is unreachable', () => {
    const message = containerStartFailedMessage(VANISHED);

    expect(message).toMatch(/the container Docker created was gone before it finished starting/);
    expect(message).toMatch(/Docker is running/);
    expect(message).not.toMatch(/Docker appears unreachable/);
  });
});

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
