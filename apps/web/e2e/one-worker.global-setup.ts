import type { FullConfig } from '@playwright/test';

// Every spec here shares one mock API, and each test sets the mock's state with /__reset. A second
// worker's reset lands in the middle of the first worker's test and replaces the state it set up,
// so the test fails on data it never asked for (#2607, #2602). playwright.config.ts runs one
// worker; this stops a `--workers` flag from overriding that.
export default function requireOneWorker(config: FullConfig) {
  if (config.workers > 1) {
    throw new Error(
      `No test ran: this suite runs on one worker, not ${config.workers}. All its specs share one ` +
        "mock API, and one worker's /__reset would replace the state another worker's test had set " +
        'up (#2607). Run it again without --workers, or with --workers=1; to finish sooner, run ' +
        'fewer specs.',
    );
  }
}
