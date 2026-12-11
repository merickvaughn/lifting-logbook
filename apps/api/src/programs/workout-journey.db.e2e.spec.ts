// The workout journey (src/testing/workout-journey-contract.ts) against Postgres (#2119).
// workout-journey.e2e.spec.ts runs the same journey against the in-memory repositories.
//
// Postgres comes from jest.global-setup.js, which exposes LIFTING_TC_DATABASE_URL (the
// restricted lifting_app role) and LIFTING_TC_OWNER_DATABASE_URL (the owner). Every request
// runs as lifting_app, so row-level security is on the path the journey takes; the owner only
// removes the journey's rows before and after.
import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { createTestApp } from '../testing/create-test-app';
import { deleteUserRows } from '../testing/db-cleanup';
import { describeWorkoutJourney } from '../testing/workout-journey-contract';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
// Skip only when globalSetup provisioned no database (Docker unavailable outside CI).
const describeOrSkip = APP_ROLE_URL && OWNER_DATABASE_URL ? describe : describe.skip;

// See #567: full-suite Windows runs can push a hook that starts the app past Jest's 5 s default.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;
/** The journey's users. Other db e2e specs use other `db-e2e-` prefixes. */
const PREFIX = 'db-e2e-workout-journey-';

describeOrSkip('Postgres backend', () => {
  let owner: PrismaClient | undefined;

  describeWorkoutJourney({
    name: 'PrismaRepositoryFactory',
    user: `${PREFIX}lifter`,
    hookTimeoutMs: DB_E2E_HOOK_TIMEOUT_MS,
    createApp: async () => {
      if (!APP_ROLE_URL || !OWNER_DATABASE_URL) throw new Error('describeOrSkip runs this only with both database URLs set');
      // Allowed by jest.env.setup.js Proxy because value === LIFTING_TC_DATABASE_URL.
      process.env.DATABASE_URL = APP_ROLE_URL;
      owner = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL } } });
      await deleteUserRows(owner, PREFIX);
      // DATABASE_URL is set, so RepositoryFactoryModule selects PrismaRepositoryFactory.
      return createTestApp();
    },
    close: async (app) => {
      await app?.close();
      if (owner) {
        try {
          await deleteUserRows(owner, PREFIX);
        } finally {
          await owner.$disconnect();
        }
      }
    },
  });
});
