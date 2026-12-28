import { defaultTimerSettings as shippedTimerSettings } from '@src/core';
import type { TimerPresetDurations, TimerRunState, TimerSettings } from '@src/core';

/**
 * Shared fixtures for the core timer suites (#1006), so a new field on the persisted run or a
 * preset is added in one place. `packages/view-models/src/timerRunFixture.test-support.ts` keeps a
 * copy of {@link makeRun} for the view-models and web suites, which can't import core's tests; change
 * both together.
 */

/**
 * `list[index]`, or a thrown error naming the index. `noUncheckedIndexedAccess` widens every
 * `arr[i]` to `| undefined`; this narrows it once, rather than with non-null assertions the
 * suppression policy would require justifying.
 */
export function pick<T>(list: readonly T[], index: number): T {
  const value = list[index];
  if (value === undefined) throw new Error(`expected an element at index ${index}, but length is ${list.length}`);
  return value;
}

/** A persisted run on Bench Press's second set; `overrides` replaces any field. */
export function makeRun(overrides: Partial<TimerRunState> = {}): TimerRunState {
  return {
    idx: 2,
    on: { liftIndex: 0, setOrdinal: 1, kind: 'set', lift: 'Bench Press' },
    startedAt: 1_700_000_000_000,
    pausedMs: 0,
    pausedAt: null,
    bonus: 0,
    workout: { program: '531', macrocycleNum: 1, workoutNum: 3 },
    classifications: {},
    ...overrides,
  };
}

/** `settings` with the active preset's durations patched. */
export function withPreset(settings: TimerSettings, patch: Partial<TimerPresetDurations>): TimerSettings {
  const preset = settings.presets[settings.preset];
  if (!preset) throw new Error(`no preset named ${settings.preset}`);
  return {
    ...settings,
    presets: { ...settings.presets, [settings.preset]: { ...preset, ...patch } },
  };
}

/**
 * The shipped settings with the lift-change setup time (#3064) off in every preset, for suites that
 * pin a queue's exact shape for some other behaviour. The setup phase has its own tests.
 *
 * A copy lives in `apps/web/lib/__tests__/support/seedSettingsWithoutLiftChange.ts`, since web tests
 * can't import core's test support; change both together.
 */
export function settingsWithoutLiftChange(): TimerSettings {
  const settings = shippedTimerSettings();
  for (const preset of Object.values(settings.presets)) preset.liftChange = 0;
  return settings;
}
