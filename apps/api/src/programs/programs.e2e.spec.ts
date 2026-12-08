// The programs HTTP contract (src/testing/programs-contract.ts) against the in-memory
// repositories. programs.db.e2e.spec.ts runs the same contract against Postgres (#1668).
import 'reflect-metadata';
import type { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { createTestApp } from '../testing/create-test-app';
import { describeProgramsContract } from '../testing/programs-contract';

describeProgramsContract({
  name: 'in-memory adapters',
  // InMemoryRepositoryFactory seeds the fixtures for the dev user, whose id is its token.
  seededUser: 'dev-token',
  user: (name) => name,
  createApp: () => createTestApp(),
  close: async (app) => {
    await app?.close();
  },
  repositories: (app, userId) =>
    app.get<IRepositoryFactory>(REPOSITORY_FACTORY).forUser({ id: userId, email: '', provider: 'dev' }),
});
