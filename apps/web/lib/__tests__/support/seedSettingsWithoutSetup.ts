import { defaultTimerSettings, TIMER_STORAGE_KEY } from '@lifting-logbook/core';
import type { TimerSettings } from '@lifting-logbook/core';

/**
 * The shipped settings with the lift-change setup time (#3064) off in every preset.
 *
 * For suites that pin the queue's exact shape for some other behaviour; the setup phase has its own
 * tests in `packages/core/tests/core/timer/setup.test.ts`.
 */
export function settingsWithoutSetup(): TimerSettings {
  const settings = defaultTimerSettings();
  for (const preset of Object.values(settings.presets)) preset.setup = 0;
  return settings;
}

/** Stores {@link settingsWithoutSetup} as this browser's saved timer settings. */
export function seedSettingsWithoutSetup(): void {
  window.localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify({ settings: settingsWithoutSetup() }));
}
