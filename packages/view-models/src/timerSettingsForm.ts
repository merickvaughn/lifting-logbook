// The timer settings panel's editing rules (#3374): what each row shows, what a change writes and
// what the Saved message says, shared by the web's Timer settings tab and the phone's (ADR-050
// decision 6). Each app draws its own controls; these decide what they hold.
import {
  STANDARD_DURATIONS,
  TIMER_FIELD_COPY,
  formatDuration,
  hasTimedSets,
  liftLabel,
  resolveDurationEntry,
  timerOverrideKey,
} from '@lifting-logbook/core';
import type {
  TimerAlertMode,
  TimerDurationField,
  TimerDurationSource,
  TimerLiftPlan,
  TimerPresetDurations,
  TimerSettings,
} from '@lifting-logbook/core';

import type { RunningPhaseChange } from './timerControls';

export const TIMER_ALERT_MODES: readonly TimerAlertMode[] = ['Both', 'Beep', 'Vibrate', 'Silent'];

/** `behavior.countUp`, said as what happens when a rest runs out (#2497). */
export const REST_END_LABEL = 'When a rest ends';
export const REST_END_NEXT = 'Start the next set';
export const REST_END_COUNT = 'Keep counting';
export const REST_END_OPTIONS = [
  ['next', REST_END_NEXT],
  ['count', REST_END_COUNT],
] as const;

/** The context rows' two fields: neither context sets the others. */
export const TIMER_CONTEXT_FIELDS = ['workSet', 'restWork'] as const satisfies readonly TimerDurationField[];

/** A changed setting, as the Saved message names it: "Alert: Beep" (#2188). */
export function changedSetting(name: string, value: string): string {
  return `${name}: ${value}`;
}

/**
 * What a saved change did to the phase in progress: "Rest in progress now ends in 2:52", or, cut
 * below the time already spent, "Rest in progress is now over by 0:14".
 */
export function runningPhaseMessage({ label, remaining }: RunningPhaseChange): string {
  return remaining > 0 ?
      `${label} in progress now ends in ${formatDuration(remaining)}`
    : `${label} in progress is now over by ${formatDuration(remaining)}`;
}

/** The Saved message for one change: what changed, and what it did to the running phase (#2633). */
export function savedSettingMessage(what: string, running: RunningPhaseChange | undefined): string {
  return running ? `${what}, saved. ${runningPhaseMessage(running)}` : `${what}, saved`;
}

/** What When a rest ends says under it, when this workout's Auto next set differs from the saved choice (#2886). */
export function restEndHint(settings: TimerSettings, workoutAutoNextSet: boolean): string {
  const here =
    workoutAutoNextSet === !settings.behavior.countUp ? ''
    : `. This workout: ${workoutAutoNextSet ? REST_END_NEXT : REST_END_COUNT}, from Auto next set on the timer bar`;
  return `When a rest reaches 0:00${here}`;
}

/** Structural clone: every value in the settings tree is a plain number, string or boolean. */
export function cloneTimerSettings(settings: TimerSettings): TimerSettings {
  return {
    preset: settings.preset,
    presets: Object.fromEntries(
      Object.entries(settings.presets).map(([name, durations]) => [name, { ...durations }]),
    ),
    overrides: Object.fromEntries(
      Object.entries(settings.overrides).map(([lift, fields]) => [lift, { ...fields }]),
    ),
    // Enumerated, not spread, because the edits below mutate the nested duration objects of the
    // clone: a spread would alias them back to the caller's settings. Completeness of the
    // *required* fields is enforced by the `TimerSettings` return type, not by the enumeration;
    // an optional field added to TimerContext later would be dropped here silently.
    context: {
      deloadOn: settings.context.deloadOn,
      deload: { ...settings.context.deload },
      accessoryOn: settings.context.accessoryOn,
      accessory: { ...settings.context.accessory },
    },
    // `sounds` holds an object per phase kind, cloned for the same reason as `context`.
    behavior: {
      ...settings.behavior,
      sounds: {
        prep: { ...settings.behavior.sounds.prep },
        set: { ...settings.behavior.sounds.set },
        rest: { ...settings.behavior.sounds.rest },
        activation: { ...settings.behavior.sounds.activation },
        liftChange: { ...settings.behavior.sounds.liftChange },
      },
    },
    reminders: { ...settings.reminders },
  };
}

/** The active preset switched to `name`. */
export function withPreset(settings: TimerSettings, name: string): TimerSettings {
  return { ...cloneTimerSettings(settings), preset: name };
}

/** One of the active preset's durations changed. */
export function withPresetField(settings: TimerSettings, field: TimerDurationField, value: number): TimerSettings {
  const next = cloneTimerSettings(settings);
  const preset = next.presets[next.preset];
  if (preset) preset[field] = value;
  return next;
}

/** One of the deload or accessory defaults changed. */
export function withContextField(
  settings: TimerSettings,
  context: 'deload' | 'accessory',
  field: TimerDurationField,
  value: number,
): TimerSettings {
  const next = cloneTimerSettings(settings);
  next.context[context][field] = value;
  return next;
}

/** The deload or accessory switch turned on or off. */
export function withContextOn(settings: TimerSettings, context: 'deload' | 'accessory', on: boolean): TimerSettings {
  const next = cloneTimerSettings(settings);
  if (context === 'deload') next.context.deloadOn = on;
  else next.context.accessoryOn = on;
  return next;
}

/** Some behaviour settings changed. */
export function withBehavior(settings: TimerSettings, patch: Partial<TimerSettings['behavior']>): TimerSettings {
  const next = cloneTimerSettings(settings);
  Object.assign(next.behavior, patch);
  return next;
}

// A row can cover one lift stored two ways (#1837), so both writers take every spelling and look
// each key up in `next`: spellings that share a key resolve to the one already written.

/** A lift's overrides set, under every spelling its row covers. */
export function withOverrides(
  settings: TimerSettings,
  stored: readonly string[],
  durations: Partial<TimerPresetDurations>,
): TimerSettings {
  const next = cloneTimerSettings(settings);
  for (const lift of stored) next.overrides[timerOverrideKey(next, lift)] = { ...durations };
  return next;
}

/** A lift's overrides cleared, under every spelling its row covers. */
export function withoutOverrides(settings: TimerSettings, stored: readonly string[]): TimerSettings {
  const next = cloneTimerSettings(settings);
  for (const lift of stored) delete next.overrides[timerOverrideKey(next, lift)];
  return next;
}

/**
 * What a duration row says it is following, given the rung that actually supplied it.
 *
 * `standard` is defense-in-depth for a `TimerSettings` that did not come through
 * `normalizeTimerSettings`: normalization re-points a stale `preset` at a live key and rebuilds
 * every preset field by field, so the preset rung always hits for settings loaded from storage.
 */
export function timerSourceLabel(source: TimerDurationSource, presetName: string): string {
  switch (source) {
    case 'override':
      return 'Overridden';
    case 'deload':
      return 'Deload';
    case 'accessory':
      return 'Accessory';
    case 'preset':
      return presetName;
    case 'standard':
      return 'Standard';
    default: {
      const unhandled: never = source;
      return unhandled;
    }
  }
}

/**
 * What a context row shows for a field that context does not set: the rung the resolver actually
 * falls through to, the active preset and then Standard. A persisted context section can carry a
 * subset of fields, and showing Standard's 1:00 while the timer runs "Light day"'s 0:45 would make
 * the row disagree with the countdown, and write the wrong baseline back on the next edit.
 */
export function timerContextValue(settings: TimerSettings, context: 'deload' | 'accessory', field: TimerDurationField): number {
  return settings.context[context][field] ?? settings.presets[settings.preset]?.[field] ?? STANDARD_DURATIONS[field];
}

/** One duration inside a lift's override row. */
export interface TimerOverrideField {
  field: TimerDurationField;
  label: string;
  /** "Overridden", or "From <rung>". */
  hint: string;
  step: number;
  value: number;
}

/** One lift's row under Per-lift overrides. */
export interface TimerOverrideRow {
  /** The name shown, which one row holds however many spellings the plan has of it. */
  name: string;
  /** Every spelling of the lift the row writes to. */
  stored: string[];
  /** Its overrides, the first spelling winning where two differ. */
  overrides: Partial<TimerPresetDurations>;
  count: number;
  /** "2 overrides", or "No overrides · rest from Light day". */
  state: string;
  fields: TimerOverrideField[];
  /** In a superset or circuit, whose round rests for the longest rest among its lifts (#1886). */
  grouped: boolean;
}

/** What a grouped lift's override row says under its fields (#1886). */
export function groupedOverrideNote(name: string): string {
  return (
    `${name} is in a superset or circuit: its round rests for the longest “Between working ` +
    `sets” rest among the round’s lifts, so shortening this one alone may change nothing.`
  );
}

/**
 * The Per-lift overrides rows: one per name shown (#1837), over the lifts an override can control.
 * A lift with no planned sets (no training max yet) has nothing to override, and a focus lift runs
 * on its focus block's own timer, which outranks any override (#1060).
 *
 * `lifts` must be the timer's `effectiveLifts`, with a live run's pinned classifications applied,
 * so a row's "From" hints agree with the dial about the same lift (#966).
 */
export function timerOverrideRows(settings: TimerSettings, lifts: readonly TimerLiftPlan[]): TimerOverrideRow[] {
  // Lifts timed in a superset or circuit (#1886): a group label two or more of the plan's lifts share.
  const groupSizes = new Map<string, number>();
  for (const lift of lifts) if (lift.group) groupSizes.set(lift.group, (groupSizes.get(lift.group) ?? 0) + 1);
  const isGrouped = (lift: TimerLiftPlan) => lift.group !== undefined && (groupSizes.get(lift.group) ?? 0) > 1;

  const byName = new Map<string, [TimerLiftPlan, ...TimerLiftPlan[]]>();
  for (const lift of lifts) {
    if (!hasTimedSets(lift) || lift.durations !== undefined) continue;
    const name = liftLabel(lift);
    const row = byName.get(name);
    if (row) row.push(lift);
    else byName.set(name, [lift]);
  }

  return [...byName].map(([name, slots]) => {
    const [lift] = slots;
    const stored = slots.map((slot) => slot.lift);
    const overrides = stored.reduceRight<Partial<TimerPresetDurations>>(
      (all, spelling) => ({ ...all, ...settings.overrides[timerOverrideKey(settings, spelling)] }),
      {},
    );
    const count = Object.keys(overrides).length;
    const hasWarmups = slots.some((slot) => slot.sets.some((s) => s.type === 'warmup'));
    // Activation only where the program actually names a movement: a row for a lift with none
    // would control nothing (#959).
    const fieldNames: TimerDurationField[] = [
      ...(slots.some((slot) => slot.activation) ? (['activation'] as const) : []),
      'liftChange',
      ...(hasWarmups ?
        (['warmupSet', 'workSet', 'restWarmup', 'restWork', 'prep'] as const)
      : (['workSet', 'restWork', 'prep'] as const)),
    ];
    // What this lift's rest follows with no overrides of its own: one field, read off the rung
    // that actually resolves `restWork`, since neither context sets the warm-up, prep or
    // activation fields. It leads with "No overrides" so it reads as a status (#2497).
    const restFollows = timerSourceLabel(
      resolveDurationEntry(settings, lift.lift, 'restWork', lift.classification).source,
      settings.preset,
    );
    const fields = fieldNames.map((field): TimerOverrideField => {
      const copy = TIMER_FIELD_COPY[field];
      const entry = resolveDurationEntry(settings, lift.lift, field, lift.classification);
      const override = overrides[field];
      return {
        field,
        label: copy.label,
        hint: override !== undefined ? 'Overridden' : `From ${timerSourceLabel(entry.source, settings.preset)}`,
        step: copy.step,
        value: override ?? entry.seconds,
      };
    });
    return {
      name,
      stored,
      overrides,
      count,
      state: count > 0 ? `${count} override${count > 1 ? 's' : ''}` : `No overrides · rest from ${restFollows}`,
      fields,
      grouped: slots.some(isGrouped),
    };
  });
}

/** The panel's notes and hints, in both apps' words. */
export const TIMER_SETTINGS_COPY = {
  restNote:
    'Deload weeks and accessory lifts set their own working-set and rest times, under Deload ' +
    'defaults and Accessory lifts below. A change here doesn’t reach them while those switches ' +
    'are on; with a switch off, its lifts use the times here.',
  betweenLiftsHint: 'Time to move to the next lift in a round',
  betweenLiftsNote:
    'At 0:00 the next lift’s setup starts straight away. After a round’s last lift, the round ' +
    'rests once, for the longest “Between working sets” rest among its lifts: the one under Rest ' +
    'above, or a lift’s own override below.',
  activationNote:
    'The movement itself comes from the program — a lift only gets an activation phase when its ' +
    'program spec names one. A duration of 0:00, here or as a per-lift override below, skips the ' +
    'phase — mid-session, the timer moves straight on to the next one.',
  liftChangeWaitsLabel: 'Wait for me after the lift change',
  liftChangeWaitsHint:
    'At 0:00 keep counting until you tap, instead of going on to the set. Turning it off while one is waiting goes on at once.',
  liftChangeNote:
    'Time to load the bar before each lift’s first set, after its activation. A duration of 0:00 ' +
    'turns it off.',
  overridesNote:
    'An override wins over everything else, for that lift only. Anything left alone follows the ' +
    'deload and accessory rules below, then the preset above.',
  deloadLabel: 'Deload week',
  deloadHint: 'Turn on for a deload week. While on, every lift uses the times below; while off, they aren’t used',
  accessoryLabel: 'Shorter durations for accessories',
  accessoryHint: 'Working set and rest, for lifts the catalog classes as accessories',
  alertHint: 'Fires at the end of every phase',
  awakeLabel: 'Keep screen awake',
  awakeHint: 'While a timer is running',
  skipWarmupsLabel: 'Skip warm-up timers',
  skipWarmupsHint: 'Warm-ups run untimed — no setup, set, or rest countdown',
} as const;
