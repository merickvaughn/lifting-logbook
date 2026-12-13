// Fakes only the clock for a test, leaving every timer real (#2140).

type FakeableAPI = NonNullable<
  Extract<Parameters<typeof jest.useFakeTimers>[0], { doNotFake?: unknown }>['doNotFake']
>[number];

// Every API Jest can fake except `Date`. A record rather than a list, so a Jest upgrade that adds
// or removes a fakeable API fails the type check here instead of silently faking it.
const KEEP_REAL: Record<Exclude<FakeableAPI, 'Date'>, true> = {
  hrtime: true,
  nextTick: true,
  performance: true,
  queueMicrotask: true,
  requestAnimationFrame: true,
  cancelAnimationFrame: true,
  requestIdleCallback: true,
  cancelIdleCallback: true,
  setImmediate: true,
  clearImmediate: true,
  setInterval: true,
  clearInterval: true,
  setTimeout: true,
  clearTimeout: true,
};

/**
 * Runs `fn` with `Date` reading `now` and every timer real, then restores real timers, even if
 * `fn` throws. Inside `fn`, `jest.setSystemTime` moves the clock.
 */
export async function withFakeDate<T>(now: Date | number, fn: () => T | Promise<T>): Promise<T> {
  jest.useFakeTimers({ now, doNotFake: Object.keys(KEEP_REAL) as Exclude<FakeableAPI, 'Date'>[] });
  try {
    return await fn();
  } finally {
    jest.useRealTimers();
  }
}
