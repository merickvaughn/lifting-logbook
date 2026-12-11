// The workout journey (src/testing/workout-journey-contract.ts) against the in-memory
// repositories. workout-journey.db.e2e.spec.ts runs the same journey against Postgres (#2119).
import 'reflect-metadata';
import { createTestApp } from '../testing/create-test-app';
import { describeWorkoutJourney } from '../testing/workout-journey-contract';

describeWorkoutJourney({
  name: 'in-memory adapters',
  user: 'workout-journey-lifter',
  createApp: () => createTestApp(),
  close: async (app) => {
    await app?.close();
  },
});
