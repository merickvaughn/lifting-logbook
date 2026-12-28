'use client';
import { useEffect, useId, useState } from 'react';
import {
  MAX_TIMER_COUNTDOWN_SECONDS,
  MAX_TIMER_DURATION_SECONDS,
  STANDARD_DURATIONS,
  TIMER_FIELD_COPY,
  TIMER_PHASE_KINDS,
  TIMER_SOUNDS,
  LIFT_CHANGE_NAME,
  TIMER_SOUND_LABELS,
  formatDuration,
  hasTimedSets,
  parseDuration,
  liftLabel,
  resolveDurationEntry,
  timerOverrideKey,
} from '@lifting-logbook/core';
import type {
  TimerAlertMode,
  TimerAudioSession,
  TimerDurationField,
  TimerDurationSource,
  TimerLiftPlan,
  TimerPhaseKind,
  TimerPhaseSound,
  TimerPresetDurations,
  TimerSettings,
  TimerSound,
  TimerSpeech,
} from '@lifting-logbook/core';
import { Field } from '@/components/form/Field';
import { Seg } from '@/components/form/Seg';
import { Select } from '@/components/form/Select';
import { Stepper } from '@/components/form/Stepper';
import { playSound, supportsAudioSession } from '@/lib/timerAlerts';
import { onVoicesChanged, speak, supportsSpeech } from '@/lib/timerSpeech';
import type { RunningPhaseChange } from '@lifting-logbook/view-models/timer';
import type { TimerNotificationControls, TimerNotificationPermission } from '@/lib/useTimerNotification';
import { rovingKeyDown } from '@/lib/rovingKeys';
import styles from './WorkoutTimerSheet.module.css';

interface Props {
  settings: TimerSettings;
  /** Saves the settings; returns what that did to the phase running now, if anything (#2633). */
  onChange: (next: TimerSettings) => RunningPhaseChange | undefined;
  /**
   * Readonly: the caller passes `useWorkoutTimer`'s `effectiveLifts`, which has
   * a live run's pinned classification applied — see `TimerRunState.classifications`
   * in @lifting-logbook/core. Never the route's raw `lifts` prop; this panel's
   * "Rest follows …" label and per-field hints resolve from `lift.classification`
   * (below), and reading the unpinned version here could disagree with the
   * queue/dial about the same lift during a live run (issue #966).
   */
  lifts: readonly TimerLiftPlan[];
  /** The name of the open override row. The caller holds it: this panel unmounts with its tab (#1839). */
  openLift: string | null;
  onOpenLift: (name: string | null) => void;
  /**
   * Whether this workout's rests start the next set (#2886): the timer bar's Auto next set, which
   * can differ from the saved choice. When it does, When a rest ends says so.
   */
  workoutAutoNextSet: boolean;
  /** The phone notification's permission, and asking it when the lifter turns it on (#3081). */
  notification: TimerNotificationControls;
}

/**
 * What the phone notification does, and what the browser stops it doing, in plain words (#3081):
 * it shows an end time, not a countdown; a page the phone has frozen can't change or sound it; and
 * a swiped-away one comes back only at the next phase.
 */
function notificationHint(permission: TimerNotificationPermission): string {
  if (permission === 'unsupported') return "This browser can't show the timer's notification.";
  const what =
    'While a timer runs, your phone shows the phase, when it ends and the set, with Pause and Skip. ' +
    'It shows the end time, not a countdown. The timer keeps time with the screen off, but if the ' +
    'phone freezes this page (screen off for a while, or the tab closed), the notification can’t ' +
    'change or sound until you open the page again. Swiped away, it’s back at the next phase.';
  if (permission === 'denied') {
    return (
      'Blocked: notifications are off for this site. To allow them in Chrome on Android, tap the icon ' +
      'left of the address, then Permissions, then Notifications. ' +
      what
    );
  }
  return (permission === 'default' ? 'Your browser asks to allow it when you next press Start. ' : '') + what;
}

const ALERT_MODES: TimerAlertMode[] = ['Both', 'Beep', 'Vibrate', 'Silent'];

/** A changed setting, as the Saved message names it: "Alert: Beep" (#2188). */
const changed = (name: string, value: string) => `${name}: ${value}`;

/** `behavior.countUp`, said as what happens when a rest runs out (#2497). */
const REST_END_LABEL = 'When a rest ends';
const REST_END_NEXT = 'Start the next set';
const REST_END_COUNT = 'Keep counting';
const REST_END_OPTIONS = [
  ['next', REST_END_NEXT],
  ['count', REST_END_COUNT],
] as const;

/** Structural clone — every value in the settings tree is a plain number, string or boolean. */
function clone(settings: TimerSettings): TimerSettings {
  return {
    preset: settings.preset,
    presets: Object.fromEntries(
      Object.entries(settings.presets).map(([name, durations]) => [name, { ...durations }]),
    ),
    overrides: Object.fromEntries(
      Object.entries(settings.overrides).map(([lift, fields]) => [lift, { ...fields }]),
    ),
    // Enumerated, not spread, because `setDeloadField`/`setAccessoryField` mutate
    // the nested duration objects in place: a spread would alias them back to the
    // caller's settings and edit state the panel does not own. Completeness of the
    // *required* fields is enforced by the `TimerSettings` return type, not by the
    // enumeration — but an optional field added to TimerContext later would be
    // dropped here silently, which the type cannot catch.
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
  };
}

/**
 * What a duration row says it is following, given the rung that actually supplied
 * it.
 *
 * `standard` is defense-in-depth for a `TimerSettings` that did not come through
 * `normalizeTimerSettings` — no app path reaches it, because normalization
 * re-points a stale `preset` at a live key and rebuilds every preset field-by-field,
 * so the preset rung always hits for settings loaded from storage.
 *
 * The `default` branch is unreachable today and exists for its error message: a
 * sixth `TimerDurationSource` would otherwise surface as TS2366 ("function lacks
 * ending return statement"), which reads as a missing `return` rather than a
 * missing case.
 */
function sourceLabel(source: TimerDurationSource, presetName: string): string {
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

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

function DurationStepper({
  name,
  value,
  step,
  onChange,
}: {
  /** Accessible name — already disambiguated by {@link DurationRow}. */
  name: string;
  value: number;
  step: number;
  onChange: (next: number) => void;
}) {
  const id = useId();
  // Local draft so a half-typed "1:" doesn't get parsed to nonsense on every
  // keystroke; committed on blur or Enter.
  const [draft, setDraft] = useState<string | null>(null);

  function commit(text: string) {
    // Left as it was, so there's nothing to save: tabbing past would otherwise set an override.
    if (draft === null) return;
    const parsed = parseDuration(text);
    // Unparseable input keeps the previous value rather than silently zeroing it.
    // Clamped at both ends: an hour is already far beyond any real rest, and an
    // unbounded value persists a phase that never ends. The same ceiling is
    // enforced again at the normalization boundary (packages/core's toDuration),
    // via the shared MAX_TIMER_DURATION_SECONDS constant — this clamp is a UX
    // nicety (immediate feedback while typing), not the only bound.
    if (parsed !== null) onChange(Math.min(MAX_TIMER_DURATION_SECONDS, Math.max(0, parsed)));
    setDraft(null);
  }

  return (
    <div className={styles.stepper}>
      <button
        type="button"
        className={`${styles.stepBtn} focus-ring`}
        aria-label={`Decrease ${name}`}
        onClick={() => onChange(Math.max(0, value - step))}
      >
        −
      </button>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        className={styles.durationValue}
        aria-label={name}
        aria-describedby={`${id}-format`}
        value={draft ?? formatDuration(value)}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      {/* The row's hint gives the format to the group; this gives it to the field itself, which a
          screen reader may reach without the group (#2030). */}
      <span id={`${id}-format`} className={styles.srOnly}>
        Minutes and seconds, as m:ss
      </span>
      <button
        type="button"
        className={`${styles.stepBtn} focus-ring`}
        aria-label={`Increase ${name}`}
        onClick={() => onChange(Math.min(MAX_TIMER_DURATION_SECONDS, value + step))}
      >
        +
      </button>
    </div>
  );
}

function DurationRow({
  label,
  hint,
  context,
  value,
  step,
  onChange,
}: {
  label: string;
  hint: string;
  /**
   * Disambiguator folded into the accessible name.
   *
   * "Working set" appears four times on this page — under the preset, under the
   * deload defaults, under the accessory defaults, and again inside every
   * per-lift override panel. The visible hint separates them for a sighted user;
   * without this, all four would carry the identical accessible name and be
   * indistinguishable to a screen reader.
   */
  context?: string;
  value: number;
  step: number;
  /** `what` names the change for the Saved message. */
  onChange: (next: number, what: string) => void;
}) {
  const name = context ? `${label} (${context})` : label;
  return (
    // The format is in the hint, which describes the field to a screen reader too (#2030).
    <Field label={label} hint={`${hint.replace(/\.$/, '')}. Minutes and seconds, as m:ss`}>
      <DurationStepper
        name={name}
        value={value}
        step={step}
        onChange={(next) => onChange(next, changed(name, formatDuration(next)))}
      />
    </Field>
  );
}

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
  unavailable = false,
  unavailableLabel = 'Unavailable',
}: {
  label: string;
  hint: string;
  checked: boolean;
  /** `what` names the change for the Saved message. */
  onChange: (next: boolean, what: string) => void;
  /** This device can't do it: the switch reads off and can't be pressed; the setting is kept. */
  unavailable?: boolean;
  /** The word beside the switch when unavailable: why it can't be pressed. */
  unavailableLabel?: string | undefined;
}) {
  const on = checked && !unavailable;
  return (
    <Field label={label} hint={hint}>
      {/* The state in words beside the switch; the switch itself already says it to a screen
          reader through aria-checked (#2030). */}
      <span className={styles.switchRow}>
        <span className={styles.switchState} aria-hidden="true">
          {unavailable ? unavailableLabel : on ? 'On' : 'Off'}
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          disabled={unavailable}
          aria-label={label}
          className={`${styles.switch} ${on ? styles.switchOn : ''} focus-ring`}
          onClick={() => onChange(!checked, changed(label, checked ? 'off' : 'on'))}
        />
      </span>
    </Field>
  );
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

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

export default function TimerSettingsPanel({
  settings,
  onChange: onSettingsChange,
  lifts,
  openLift,
  onOpenLift,
  workoutAutoNextSet,
  notification,
}: Props) {
  const restEndsHere =
    workoutAutoNextSet === !settings.behavior.countUp ? ''
    : `. This workout: ${workoutAutoNextSet ? REST_END_NEXT : REST_END_COUNT}, from Auto next set on the timer bar`;
  // Every change saves at once; a polite message says so (#2030), naming what changed (#2188). It
  // alternates a trailing full stop so each save is a new message for a screen reader, without
  // remounting the live region. A change that alters the running phase applies to it at once, so
  // the message says what is left of it (#2633).
  const [saved, setSaved] = useState({ count: 0, what: '' });
  function onChange(next: TimerSettings, what: string) {
    const running = onSettingsChange(next);
    const message = running ? `${what}, saved. ${runningPhaseMessage(running)}` : `${what}, saved`;
    setSaved(({ count }) => ({ count: count + 1, what: message }));
  }
  const activePreset: TimerPresetDurations | undefined = settings.presets[settings.preset];

  function setPresetField(field: TimerDurationField, value: number, what: string) {
    const next = clone(settings);
    const preset = next.presets[next.preset];
    if (preset) preset[field] = value;
    onChange(next, what);
  }

  // A row can cover one lift stored two ways (#1837), so both writers take every spelling and
  // look each key up in `next`: spellings that share a key resolve to the one already written.
  function setOverrides(stored: readonly string[], durations: Partial<TimerPresetDurations>, what: string) {
    const next = clone(settings);
    for (const lift of stored) next.overrides[timerOverrideKey(next, lift)] = { ...durations };
    onChange(next, what);
  }

  function clearOverrides(stored: readonly string[], name: string) {
    const next = clone(settings);
    for (const lift of stored) delete next.overrides[timerOverrideKey(next, lift)];
    onChange(next, changed(`Overrides for ${name}`, 'cleared'));
  }

  // Lifts timed in a superset or circuit (#1886): a group label two or more of the plan's lifts share.
  const groupSizes = new Map<string, number>();
  for (const lift of lifts) if (lift.group) groupSizes.set(lift.group, (groupSizes.get(lift.group) ?? 0) + 1);
  const isGrouped = (lift: TimerLiftPlan) => lift.group !== undefined && (groupSizes.get(lift.group) ?? 0) > 1;

  // One override row per name shown (#1837), over the lifts an override can control:
  // - one with no planned sets (no training max yet) has nothing to override; the plan keeps
  //   such entries only to hold each lift's position (see `toTimerLiftPlans`);
  // - a focus lift runs on its focus block's own timer, which outranks any override (#1060).
  const overrideRows = new Map<string, [TimerLiftPlan, ...TimerLiftPlan[]]>();
  for (const lift of lifts) {
    if (!hasTimedSets(lift) || lift.durations !== undefined) continue;
    const name = liftLabel(lift);
    const row = overrideRows.get(name);
    if (row) row.push(lift);
    else overrideRows.set(name, [lift]);
  }

  function setDeloadField(field: TimerDurationField, value: number, what: string) {
    const next = clone(settings);
    next.context.deload[field] = value;
    onChange(next, what);
  }

  function setAccessoryField(field: TimerDurationField, value: number, what: string) {
    const next = clone(settings);
    next.context.accessory[field] = value;
    onChange(next, what);
  }

  /**
   * What a context row shows for a field that context does not set.
   *
   * Must be the rung the resolver actually falls through to — the active preset,
   * then Standard — not `STANDARD_DURATIONS` alone. A persisted context section
   * can carry a subset of fields (`normalizeTimerSettings` only replaces one that
   * narrowed to *nothing*), and showing Standard's 1:00 while the timer runs
   * "Light day"'s 0:45 makes the row disagree with the countdown — and writes the
   * wrong baseline back the moment a stepper is clicked.
   */
  function contextFallback(field: TimerDurationField): number {
    return activePreset?.[field] ?? STANDARD_DURATIONS[field];
  }

  function durationRow(field: TimerDurationField) {
    const copy = TIMER_FIELD_COPY[field];
    return (
      <DurationRow
        key={field}
        label={copy.label}
        hint={copy.hint}
        step={copy.step}
        value={activePreset?.[field] ?? 0}
        onChange={(value, what) => setPresetField(field, value, what)}
      />
    );
  }

  return (
    <div className={styles.settingsPanel}>
      <h1 className={styles.settingsTitle}>Timer settings</h1>
      {/* The preset's rows below change every lift, so say so up front, with a way to the one-lift
          rows far down the page (#1882). */}
      <p className={`${styles.sessionMeta} ${styles.settingsIntro}`}>
        Durations below apply to every lift in every workout. To change one lift, use{' '}
        <a href="#per-lift-overrides">Per-lift overrides</a>. Changes save as you make them.
      </p>
      <p aria-live="polite" className={styles.srOnly}>
        {saved.count === 0 ? '' : `${saved.what}${saved.count % 2 === 0 ? '.' : ''}`}
      </p>

      <h2 className={styles.sectionTitle}>Preset</h2>
      <div className={styles.presetRow} role="radiogroup" aria-label="Duration preset" onKeyDown={(e) => rovingKeyDown(e, 'radio')}>
        {Object.keys(settings.presets).map((name, index) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={settings.preset === name}
            tabIndex={settings.preset === name || (index === 0 && !activePreset) ? 0 : -1}
            className={`${styles.preset} ${settings.preset === name ? styles.presetActive : ''} focus-ring`}
            onClick={() => onChange({ ...clone(settings), preset: name }, changed('Preset', name))}
          >
            {name}
          </button>
        ))}
      </div>

      <h2 className={styles.sectionTitle}>Set durations</h2>
      <div className={styles.card}>
        {durationRow('warmupSet')}
        {durationRow('workSet')}
      </div>

      <h2 className={styles.sectionTitle}>Rest</h2>
      <div className={styles.card}>
        {durationRow('restWarmup')}
        {durationRow('restWork')}
        {/* Said as the two choices, by what happens at 0:00: "Count up past zero" read backwards
            to lifters, and sat far down the page among other switches (#2497). */}
        <Field label={REST_END_LABEL} hint={`When a rest reaches 0:00${restEndsHere}`}>
          <Seg
            label={REST_END_LABEL}
            options={REST_END_OPTIONS}
            value={settings.behavior.countUp ? 'count' : 'next'}
            onChange={(value) => {
              const next = clone(settings);
              next.behavior.countUp = value === 'count';
              onChange(next, changed(REST_END_LABEL, value === 'count' ? REST_END_COUNT : REST_END_NEXT));
            }}
          />
        </Field>
      </div>
      <p className={styles.footNote}>
        Deload weeks and accessory lifts set their own working-set and rest times, under Deload
        defaults and Accessory lifts below. A change here doesn’t reach them while those switches
        are on; with a switch off, its lifts use the times here.
      </p>

      <h2 className={styles.sectionTitle}>Supersets and circuits</h2>
      <div className={styles.card}>
        <DurationRow
          label="Between lifts"
          hint="Time to move to the next lift in a round"
          step={5}
          value={settings.behavior.groupGap}
          onChange={(value, what) => {
            const next = clone(settings);
            next.behavior.groupGap = value;
            onChange(next, what);
          }}
        />
      </div>
      <p className={styles.footNote}>
        At 0:00 the next lift’s setup starts straight away. After a round’s last lift, the round
        rests once, for the longest “Between working sets” rest among its lifts: the one under Rest
        above, or a lift’s own override below.
      </p>

      <h2 className={styles.sectionTitle}>Before every set</h2>
      <div className={styles.card}>{durationRow('prep')}</div>

      <h2 className={styles.sectionTitle}>Activation</h2>
      <div className={styles.card}>{durationRow('activation')}</div>
      <p className={styles.footNote}>
        The movement itself comes from the program — a lift only gets an activation phase when its
        program spec names one. A duration of 0:00, here or as a per-lift override below, skips the
        phase — mid-session, the timer moves straight on to the next one.
      </p>

      <h2 className={styles.sectionTitle}>{LIFT_CHANGE_NAME}</h2>
      <div className={styles.card}>
        {durationRow('liftChange')}
        <ToggleRow
          label="Wait for me after the lift change"
          hint="At 0:00 keep counting until you tap, instead of going on to the set. Turning it off while one is waiting goes on at once."
          checked={settings.behavior.liftChangeWaits}
          onChange={(value, what) => {
            const next = clone(settings);
            next.behavior.liftChangeWaits = value;
            onChange(next, what);
          }}
        />
      </div>
      <p className={styles.footNote}>
        Time to load the bar before each lift’s first set, after its activation. A duration of 0:00
        turns it off.
      </p>

      <h2 id="per-lift-overrides" className={`${styles.sectionTitle} ${styles.linkTarget}`}>
        Per-lift overrides
      </h2>
      <ul className={styles.overrideList}>
        {[...overrideRows].map(([name, slots]) => {
            const [lift] = slots;
            const stored = slots.map((slot) => slot.lift);
            // The first spelling wins where two hold different values; any edit writes this to all.
            const overrides = stored.reduceRight<Partial<TimerPresetDurations>>(
              (all, spelling) => ({ ...all, ...settings.overrides[timerOverrideKey(settings, spelling)] }),
              {},
            );
            const count = Object.keys(overrides).length;
            const isOpen = openLift === name;
            const panelId = `override-${encodeURIComponent(name)}`;
            const hasWarmups = slots.some((slot) => slot.sets.some((s) => s.type === 'warmup'));
            // Activation only where the program actually names a movement — a row
            // for a lift with none would control nothing, which is the defect that
            // kept this field out of #959 in the first place.
            const fields: TimerDurationField[] = [
              ...(slots.some((slot) => slot.activation) ? (['activation'] as const) : []),
              'liftChange',
              ...(hasWarmups ?
                (['warmupSet', 'workSet', 'restWarmup', 'restWork', 'prep'] as const)
              : (['workSet', 'restWork', 'prep'] as const)),
            ];
            // What this lift's REST follows when it has no overrides of its own —
            // one field, not the whole lift. Read off the rung that actually
            // resolves `restWork` rather than assuming the preset, which stopped
            // being true once the deload and accessory contexts existed.
            //
            // Deliberately a one-field summary: neither context sets `warmupSet`,
            // `restWarmup`, `prep` or `activation`, so a label claiming to describe
            // the whole lift would be wrong for every duration but this one and
            // `workSet` — four of the six rows a lift with an activation shows, and
            // three of five without one. The copy says "Rest
            // follows …" so the collapsed row does not overstate its scope; the
            // per-field `From <rung>` hints inside give the exact answer. It leads with
            // "No overrides" so it reads as a status, not a choice the lifter made (#2497).
            const restFollows = sourceLabel(
              resolveDurationEntry(settings, lift.lift, 'restWork', lift.classification).source,
              settings.preset,
            );

            return (
              <li key={name} className={styles.overrideItem}>
                <button
                  type="button"
                  className={`${styles.overrideHead} focus-ring`}
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => onOpenLift(isOpen ? null : name)}
                >
                  <span
                    className={`${styles.overrideIcon} ${isOpen ? styles.overrideIconOpen : ''}`}
                    aria-hidden="true"
                  >
                    ›
                  </span>
                  <span className={styles.overrideName}>{name}</span>
                  <span
                    className={`${styles.overrideState} ${count > 0 ? styles.overrideStateSet : ''}`}
                  >
                    {count > 0 ?
                      `${count} override${count > 1 ? 's' : ''}`
                    : `No overrides · rest from ${restFollows}`}
                  </span>
                </button>

                <div id={panelId} className={styles.overrideBody} hidden={!isOpen}>
                  {fields.map((field) => {
                    const copy = TIMER_FIELD_COPY[field];
                    const entry = resolveDurationEntry(
                      settings,
                      lift.lift,
                      field,
                      lift.classification,
                    );
                    const override = overrides[field];
                    return (
                      <DurationRow
                        key={field}
                        label={copy.label}
                        hint={
                          override !== undefined ?
                            'Overridden'
                          : `From ${sourceLabel(entry.source, settings.preset)}`
                        }
                        context={name}
                        step={copy.step}
                        value={override ?? entry.seconds}
                        onChange={(value, what) => setOverrides(stored, { ...overrides, [field]: value }, what)}
                      />
                    );
                  })}
                  {slots.some(isGrouped) && (
                    // Said where the rest is set, since shortening it alone may change nothing (#1886).
                    <p className={styles.footNote}>
                      {name} is in a superset or circuit: its round rests for the longest “Between working
                      sets” rest among the round’s lifts, so shortening this one alone may change nothing.
                    </p>
                  )}
                  {count > 0 && (
                    <button
                      type="button"
                      className={`${styles.clearBtn} focus-ring`}
                      onClick={() => clearOverrides(stored, name)}
                    >
                      Clear overrides for {name}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
      </ul>
      <p className={styles.footNote}>
        An override wins over everything else, for that lift only. Anything left alone follows the
        deload and accessory rules below, then the preset above.
      </p>

      <h2 className={styles.sectionTitle}>Deload defaults</h2>
      <div className={styles.card}>
        <ToggleRow
          label="Deload week"
          hint="Turn on for a deload week. While on, every lift uses the times below; while off, they aren’t used"
          checked={settings.context.deloadOn}
          onChange={(value, what) => {
            const next = clone(settings);
            next.context.deloadOn = value;
            onChange(next, what);
          }}
        />
        {/*
          The fallback is contextFallback, not TIMER_FIELD_COPY[field].step —
          `step` is the stepper *increment* (5s), so a persisted blob whose
          deload section narrowed to only `restWork` used to render "Working set"
          as 0:05 and write that back on the next edit.
        */}
        <DurationRow
          label="Working set"
          hint="Deload"
          context="Deload"
          step={TIMER_FIELD_COPY.workSet.step}
          value={settings.context.deload.workSet ?? contextFallback('workSet')}
          onChange={(value, what) => setDeloadField('workSet', value, what)}
        />
        <DurationRow
          label="Between working sets"
          hint="Deload"
          context="Deload"
          step={TIMER_FIELD_COPY.restWork.step}
          value={settings.context.deload.restWork ?? contextFallback('restWork')}
          onChange={(value, what) => setDeloadField('restWork', value, what)}
        />
      </div>

      <h2 className={styles.sectionTitle}>Accessory lifts</h2>
      <div className={styles.card}>
        {/*
          "durations", not "rest": the shipped accessory defaults shorten the
          working-set countdown (60s -> 45s) as well as rest, so a label promising
          only shorter rest would understate what the switch does — and it is on
          by default, so every existing user gets both.
        */}
        <ToggleRow
          label="Shorter durations for accessories"
          hint="Working set and rest, for lifts the catalog classes as accessories"
          checked={settings.context.accessoryOn}
          onChange={(value, what) => {
            const next = clone(settings);
            next.context.accessoryOn = value;
            onChange(next, what);
          }}
        />
        <DurationRow
          label="Working set"
          hint="Accessory"
          context="Accessory"
          step={TIMER_FIELD_COPY.workSet.step}
          value={settings.context.accessory.workSet ?? contextFallback('workSet')}
          onChange={(value, what) => setAccessoryField('workSet', value, what)}
        />
        <DurationRow
          label="Between working sets"
          hint="Accessory"
          context="Accessory"
          step={TIMER_FIELD_COPY.restWork.step}
          value={settings.context.accessory.restWork ?? contextFallback('restWork')}
          onChange={(value, what) => setAccessoryField('restWork', value, what)}
        />
      </div>

      <h2 className={styles.sectionTitle}>Alerts &amp; behavior</h2>
      <div className={styles.card}>
        <Field label="Alert" hint="Fires at the end of every phase">
          <Seg
            label="Alert"
            options={ALERT_MODES.map((mode) => [mode, mode] as const)}
            value={settings.behavior.alert}
            onChange={(value) => {
              const next = clone(settings);
              next.behavior.alert = value;
              onChange(next, changed('Alert', value));
            }}
          />
        </Field>
        <ToggleRow
          label="Keep screen awake"
          hint="While a timer is running"
          checked={settings.behavior.awake}
          onChange={(value, what) => {
            const next = clone(settings);
            next.behavior.awake = value;
            onChange(next, what);
          }}
        />
        <ToggleRow
          label="Notification"
          hint={notificationHint(notification.permission)}
          checked={settings.behavior.notify}
          // Blocked, the switch can't do anything until the browser allows it, so it reads so.
          unavailable={['unsupported', 'denied'].includes(notification.permission)}
          unavailableLabel={notification.permission === 'denied' ? 'Blocked' : undefined}
          onChange={(value, what) => {
            const next = clone(settings);
            next.behavior.notify = value;
            onChange(next, what);
            // Turning it on is a tap, so the browser may ask here too.
            if (value) notification.askPermission();
          }}
        />
        <ToggleRow
          label="Skip warm-up timers"
          hint="Warm-ups run untimed — no setup, set, or rest countdown"
          checked={settings.behavior.skipWarmups}
          onChange={(value, what) => {
            const next = clone(settings);
            next.behavior.skipWarmups = value;
            onChange(next, what);
          }}
        />
      </div>

      <SoundSettings settings={settings} onChange={onChange} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sounds (#1584)
// ---------------------------------------------------------------------------

/** Each phase kind's heading and what it covers, in `TIMER_PHASE_KINDS` order. */
const PHASE_SOUND_COPY = {
  prep: { title: 'Prepare', hint: 'The setup countdown before a set' },
  set: { title: 'Set', hint: 'Warm-up and working sets, and a complex’s work' },
  rest: { title: 'Rest', hint: 'Between sets, and between a complex’s rounds' },
  activation: { title: 'Activation', hint: 'Before a lift with an activation movement' },
  liftChange: { title: LIFT_CHANGE_NAME, hint: 'Before each lift’s first set, to load the bar' },
} satisfies Record<TimerPhaseKind, { title: string; hint: string }>;

const SOUND_OPTIONS = TIMER_SOUNDS.map((sound) => [sound, TIMER_SOUND_LABELS[sound]] as const);

const AUDIO_SESSION_OPTIONS = [
  ['mix', 'Mix with music'],
  ['duck', 'Lower the music'],
  ['through', 'Play through silent mode (pauses music)'],
] as const satisfies readonly (readonly [TimerAudioSession, string])[];

const AUDIO_SESSION_LABELS = Object.fromEntries(AUDIO_SESSION_OPTIONS) as Record<TimerAudioSession, string>;

const countdownText = (seconds: number) => (seconds === 0 ? 'Off' : `${seconds} s`);

/** What the timer says as a phase starts (#2712), as the "What to say" choice names it. */
const SPEECH_OPTIONS = [
  ['name', 'Phase name'],
  ['full', 'Phase and what’s next'],
] as const satisfies readonly (readonly [TimerSpeech, string])[];

const SPEECH_LABELS = Object.fromEntries(SPEECH_OPTIONS) as Record<TimerSpeech, string>;
/** What the voice's Preview says, in each choice's words. */
const VOICE_SAMPLE: Record<TimerSpeech, string> = {
  name: 'Get ready',
  full: 'Get ready: Squat, Set 1',
};

function SoundSettings({
  settings,
  onChange,
}: {
  settings: TimerSettings;
  onChange: (next: TimerSettings, what: string) => void;
}) {
  const behavior = settings.behavior;
  // Read after mount: the server render has no `navigator`, and hydration must match it.
  const [musicSetting, setMusicSetting] = useState(false);
  useEffect(() => setMusicSetting(supportsAudioSession()), []);
  // Read after mount too; until then the voice reads as available, as it is in most browsers.
  // Chrome loads its voices after the page, and a phone may have none installed (#2712).
  const [canSpeak, setCanSpeak] = useState(true);
  useEffect(() => {
    const read = () => setCanSpeak(supportsSpeech());
    read();
    return onVoicesChanged(read);
  }, []);

  /**
   * Previews play whatever the Alert setting says, since the lifter asked for the
   * sound. A preview is also a user gesture, so it unlocks audio on iOS.
   */
  function preview(sound: TimerSound) {
    playSound(sound, { ...behavior, alert: 'Beep' });
  }

  function setBehavior(patch: Partial<TimerSettings['behavior']>, what: string) {
    const next = clone(settings);
    Object.assign(next.behavior, patch);
    onChange(next, what);
  }

  function setPhaseSound(kind: TimerPhaseKind, patch: Partial<TimerPhaseSound>, what: string) {
    const next = clone(settings);
    next.behavior.sounds[kind] = { ...next.behavior.sounds[kind], ...patch };
    onChange(next, what);
  }

  return (
    <>
      <h2 className={styles.sectionTitle}>Sounds</h2>
      <div className={styles.card}>
        <Field label="Volume" hint="Every timer sound. The phone’s volume still applies.">
          <span className={styles.soundControl}>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              aria-label="Volume"
              aria-valuetext={`${behavior.volume}%`}
              className={`${styles.volume} focus-ring`}
              value={behavior.volume}
              onChange={(e) => setBehavior({ volume: Number(e.target.value) }, changed('Volume', `${e.target.value}%`))}
            />
            <span className={styles.volumeValue}>{behavior.volume}%</span>
            <button
              type="button"
              className={`${styles.microBtn} focus-ring`}
              aria-label="Preview volume"
              onClick={() => preview(behavior.sounds.rest.end)}
            >
              Preview
            </button>
          </span>
        </Field>
        {musicSetting && (
          <Field
            label="With music playing"
            hint="On iPhone, mixing or lowering the music needs the ringer on"
          >
            <Select
              label="With music playing"
              value={behavior.audioSession}
              options={AUDIO_SESSION_OPTIONS}
              onChange={(audioSession) =>
                setBehavior(
                  { audioSession },
                  changed('With music playing', AUDIO_SESSION_LABELS[audioSession]),
                )
              }
            />
          </Field>
        )}
      </div>

      {/* The phase said aloud (#2712). */}
      <section className={styles.card} aria-label="Voice">
        <h3 className={styles.soundTitle}>Voice</h3>
        <ToggleRow
          label="Say the phase aloud"
          hint={
            canSpeak ?
              'As each set, rest or countdown starts, at the volume above'
            : 'This browser has no voice to speak with, so the timer beeps instead'
          }
          checked={behavior.speak}
          unavailable={!canSpeak}
          onChange={(speak, what) => setBehavior({ speak }, what)}
        />
        {behavior.speak && canSpeak && (
          <>
            <Field label="What to say">
              <span className={styles.soundControl}>
                <Seg
                  label="What to say"
                  options={SPEECH_OPTIONS}
                  value={behavior.speech}
                  onChange={(speech) => setBehavior({ speech }, changed('What to say', SPEECH_LABELS[speech]))}
                />
                {/* Says a sample at the chosen volume; a tap here also lets Chrome speak later. */}
                <button
                  type="button"
                  className={`${styles.microBtn} focus-ring`}
                  aria-label="Preview voice"
                  onClick={() =>
                    speak(VOICE_SAMPLE[behavior.speech], { ...behavior, alert: 'Beep' })
                  }
                >
                  Preview
                </button>
              </span>
            </Field>
            <ToggleRow
              label="Keep the beep"
              hint="On, each phase’s end sound plays before the voice. Off, the voice replaces it; countdown ticks still play"
              checked={behavior.keepBeep}
              onChange={(keepBeep, what) => setBehavior({ keepBeep }, what)}
            />
          </>
        )}
      </section>

      {TIMER_PHASE_KINDS.map((kind) => {
        const copy = PHASE_SOUND_COPY[kind];
        const sound = behavior.sounds[kind];
        return (
          <section key={kind} className={styles.card} aria-label={`${copy.title} sounds`}>
            <h3 className={styles.soundTitle}>{copy.title}</h3>
            <p className={styles.settingHint}>{copy.hint}</p>
            <Field label="Countdown" hint="Ticks in the last seconds">
              <Stepper
                name={`${copy.title} countdown`}
                value={sound.countdown}
                max={MAX_TIMER_COUNTDOWN_SECONDS}
                format={countdownText}
                onChange={(countdown) =>
                  setPhaseSound(kind, { countdown }, changed(`${copy.title} countdown`, countdownText(countdown)))
                }
              />
            </Field>
            <Field label="Tick sound">
              <span className={styles.soundControl}>
                <Select
                  label={`${copy.title} tick sound`}
                  value={sound.tick}
                  options={SOUND_OPTIONS}
                  onChange={(tick) =>
                    setPhaseSound(kind, { tick }, changed(`${copy.title} tick sound`, TIMER_SOUND_LABELS[tick]))
                  }
                />
                <button
                  type="button"
                  className={`${styles.microBtn} focus-ring`}
                  aria-label={`Preview ${copy.title} tick sound`}
                  onClick={() => preview(sound.tick)}
                >
                  Preview
                </button>
              </span>
            </Field>
            <Field label="When it ends">
              <span className={styles.soundControl}>
                <Select
                  label={`${copy.title} end sound`}
                  value={sound.end}
                  options={SOUND_OPTIONS}
                  onChange={(end) =>
                    setPhaseSound(kind, { end }, changed(`${copy.title} end sound`, TIMER_SOUND_LABELS[end]))
                  }
                />
                <button
                  type="button"
                  className={`${styles.microBtn} focus-ring`}
                  aria-label={`Preview ${copy.title} end sound`}
                  onClick={() => preview(sound.end)}
                >
                  Preview
                </button>
              </span>
            </Field>
          </section>
        );
      })}
      <div className={styles.card}>
        <Field label="Workout done" hint="When the last set ends, in place of its own sound">
          <span className={styles.soundControl}>
            <Select
              label="Workout done sound"
              value={behavior.done}
              options={SOUND_OPTIONS}
              onChange={(done) => setBehavior({ done }, changed('Workout done sound', TIMER_SOUND_LABELS[done]))}
            />
            <button
              type="button"
              className={`${styles.microBtn} focus-ring`}
              aria-label="Preview Workout done sound"
              onClick={() => preview(behavior.done)}
            >
              Preview
            </button>
          </span>
        </Field>
      </div>
      <p className={styles.footNote}>
        The Alert setting above still decides whether sounds play at all. Sounds and the voice are
        saved to your account, so every device you sign in on uses them.
      </p>
    </>
  );
}
