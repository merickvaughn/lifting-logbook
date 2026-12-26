import { defaultTimerSettings, TIMER_STORAGE_KEY } from '@lifting-logbook/core';
import type { TimerSettings } from '@lifting-logbook/core';

/**
 * The shipped settings with the lift-change setup time (#3064) off in every preset.
 *
 * For suites that pin the queue's exact shape for some other behaviour; the setup phase has its own
 * tests in `packages/core/tests/core/timer/setup.test.ts`.
 *
 * A copy lives in `packages/core/tests/support/timerFixtures.ts`, since web tests can't import
 * core's test support; change both together.
 */
export function settingsWithoutLiftChange(): TimerSettings {
  const settings = defaultTimerSettings();
  for (const preset of Object.values(settings.presets)) preset.liftChange = 0;
  return settings;
}

/** Stores {@link settingsWithoutLiftChange} as this browser's saved timer settings. */
export function seedSettingsWithoutLiftChange(): void {
  window.localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify({ settings: settingsWithoutLiftChange() }));
}
