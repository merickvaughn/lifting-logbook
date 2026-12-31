import { defaultTimerSettings, STANDARD_DURATIONS } from '@lifting-logbook/core';
import type { TimerLiftPlan, TimerSettings } from '@lifting-logbook/core';
import {
  changedSetting,
  cloneTimerSettings,
  restEndHint,
  runningPhaseMessage,
  savedSettingMessage,
  timerContextValue,
  timerOverrideRows,
  timerSourceLabel,
  withBehavior,
  withContextField,
  withContextOn,
  withOverrides,
  withoutOverrides,
  withPreset,
  withPresetField,
} from './timerSettingsForm';

const work = (n: number) => ({ type: 'work' as const, setLabel: `Set ${n}`, spec: '5 × 200 lbs' });
const warmup = { type: 'warmup' as const, setLabel: 'Warm-up 1', spec: '5 × 95 lbs' };

const BENCH: TimerLiftPlan = { lift: 'Bench Press', sets: [warmup, work(1), work(2)] };
const CURL: TimerLiftPlan = { lift: 'Curl', sets: [work(1)], classification: 'accessory' };

describe('timer settings form (#3374)', () => {
  const base = defaultTimerSettings();

  it('clones without aliasing the nested objects an edit writes to', () => {
    const copy = cloneTimerSettings(base);
    expect(copy).toEqual(base);
    expect(copy.presets[base.preset]).not.toBe(base.presets[base.preset]);
    expect(copy.context.deload).not.toBe(base.context.deload);
    expect(copy.behavior.sounds.rest).not.toBe(base.behavior.sounds.rest);
  });

  it('edits the active preset, a context field, a switch and the behaviour, leaving the original alone', () => {
    const before = JSON.stringify(base);
    expect(withPresetField(base, 'restWork', 123).presets[base.preset]?.restWork).toBe(123);
    expect(withContextField(base, 'deload', 'workSet', 40).context.deload.workSet).toBe(40);
    expect(withContextOn(base, 'deload', true).context.deloadOn).toBe(true);
    expect(withContextOn(base, 'accessory', false).context.accessoryOn).toBe(false);
    expect(withBehavior(base, { alert: 'Silent' }).behavior.alert).toBe('Silent');
    const other = Object.keys(base.presets).find((name) => name !== base.preset) ?? base.preset;
    expect(withPreset(base, other).preset).toBe(other);
    expect(JSON.stringify(base)).toBe(before);
  });

  it('sets and clears a lift’s overrides', () => {
    const set = withOverrides(base, ['Bench Press'], { restWork: 200 });
    expect(Object.values(set.overrides)).toContainEqual({ restWork: 200 });
    expect(withoutOverrides(set, ['Bench Press']).overrides).toEqual(base.overrides);
  });

  it('builds a row per lift, saying what its rest follows, then its overrides', () => {
    const [bench, curl] = timerOverrideRows(base, [BENCH, CURL]);
    expect(bench?.name).toBe('Bench Press');
    expect(bench?.state).toBe(`No overrides · rest from ${base.preset}`);
    // Warm-ups bring their own two rows; no activation movement, no activation row.
    expect(bench?.fields.map((f) => f.field)).toEqual(['liftChange', 'warmupSet', 'workSet', 'restWarmup', 'restWork', 'prep']);
    expect(curl?.fields.map((f) => f.field)).toEqual(['liftChange', 'workSet', 'restWork', 'prep']);
    expect(curl?.state).toBe('No overrides · rest from Accessory');

    const overridden = withOverrides(base, ['Bench Press'], { restWork: 200, prep: 5 });
    const [row] = timerOverrideRows(overridden, [BENCH]);
    expect(row?.state).toBe('2 overrides');
    const rest = row?.fields.find((f) => f.field === 'restWork');
    expect(rest).toMatchObject({ value: 200, hint: 'Overridden', label: 'Between working sets' });
    expect(row?.fields.find((f) => f.field === 'workSet')?.hint).toBe(`From ${base.preset}`);
  });

  it('leaves out a lift with no timed sets and a focus lift on its own timer', () => {
    const none: TimerLiftPlan = { lift: 'Deadlift', sets: [] };
    const focus: TimerLiftPlan = { ...BENCH, lift: 'Squat', durations: { restWork: 90 } };
    expect(timerOverrideRows(base, [none, focus])).toEqual([]);
  });

  it('marks a lift in a superset or circuit, and not a lone one with a group label', () => {
    const a = { ...BENCH, group: 'A' };
    const b = { ...CURL, group: 'A' };
    expect(timerOverrideRows(base, [a, b]).map((r) => r.grouped)).toEqual([true, true]);
    expect(timerOverrideRows(base, [a]).map((r) => r.grouped)).toEqual([false]);
  });

  it('shows a context field it doesn’t set as the preset’s, then Standard’s', () => {
    const narrowed: TimerSettings = { ...base, context: { ...base.context, deload: {} } };
    expect(timerContextValue(narrowed, 'deload', 'workSet')).toBe(base.presets[base.preset]?.workSet);
    const noPreset: TimerSettings = { ...narrowed, preset: 'Gone' };
    expect(timerContextValue(noPreset, 'deload', 'workSet')).toBe(STANDARD_DURATIONS.workSet);
  });

  it('names each source rung', () => {
    expect(timerSourceLabel('override', 'Light')).toBe('Overridden');
    expect(timerSourceLabel('preset', 'Light')).toBe('Light');
    expect(timerSourceLabel('standard', 'Light')).toBe('Standard');
  });

  it('says what a save did, and to the running phase', () => {
    expect(changedSetting('Alert', 'Beep')).toBe('Alert: Beep');
    expect(savedSettingMessage('Alert: Beep', undefined)).toBe('Alert: Beep, saved');
    expect(savedSettingMessage('Rest: 3:00', { label: 'Rest', remaining: 172 })).toBe(
      'Rest: 3:00, saved. Rest in progress now ends in 2:52',
    );
    expect(runningPhaseMessage({ label: 'Rest', remaining: -14 })).toBe('Rest in progress is now over by 0:14');
  });

  it('says when this workout’s Auto next set differs from the saved choice', () => {
    expect(restEndHint(base, !base.behavior.countUp)).toBe('When a rest reaches 0:00');
    expect(restEndHint(withBehavior(base, { countUp: false }), false)).toBe(
      'When a rest reaches 0:00. This workout: Keep counting, from Auto next set on the timer bar',
    );
  });
});
