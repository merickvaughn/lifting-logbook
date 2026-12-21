/** @jest-environment node */
import type { FullConfig } from '@playwright/test';
import requireOneWorker from './one-worker.global-setup';

const withWorkers = (workers: number) => ({ workers }) as FullConfig;

// The specs share one mock API, so a second worker's /__reset breaks the first worker's test
// (#2607, #2602).
test('lets a one-worker run start', () => {
  expect(() => requireOneWorker(withWorkers(1))).not.toThrow();
});

test('refuses more than one worker, saying why', () => {
  expect(() => requireOneWorker(withWorkers(2))).toThrow(/^No test ran: this suite runs on one worker, not 2\. All its specs share one mock API/);
});
