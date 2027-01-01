'use client';
import { useEffect, useId, useMemo, useState } from 'react';
import {
  MAX_TIMER_COUNTDOWN_SECONDS,
  MAX_TIMER_DURATION_SECONDS,
  TIMER_FIELD_COPY,
  TIMER_PHASE_KINDS,
  TIMER_SOUNDS,
  LIFT_CHANGE_NAME,
  TIMER_SOUND_LABELS,
  TIMER_SPEAK_LABEL,
  TIMER_VOICE_SAMPLE,
  formatDuration,
  parseDuration,
  shownTimerVoice,
  timerSpeechAudible,
} from '@lifting-logbook/core';
import type {
  TimerAudioSession,
  TimerDurationField,
  TimerLiftPlan,
  TimerPhaseKind,
  TimerPhaseSound,
  TimerSettings,
  TimerSound,
  TimerSpeech,
  TimerVoiceOption,
} from '@lifting-logbook/core';
import {
  REST_END_COUNT,
  REST_END_LABEL,
  REST_END_NEXT,
  REST_END_OPTIONS,
  TIMER_ALERT_MODES as ALERT_MODES,
  TIMER_SETTINGS_COPY as COPY,
  changedSetting as changed,
  cloneTimerSettings as clone,
  groupedOverrideNote,
  restEndHint,
  savedSettingMessage,
  timerContextValue,
  timerOverrideRows,
  withBehavior,
  withContextField,
  withContextOn,
  withOverrides,
  withoutOverrides,
  withPreset,
  withPresetField,
} from '@lifting-logbook/view-models/timer';
import { Field } from '@/components/form/Field';
import { Seg } from '@/components/form/Seg';
import { Select } from '@/components/form/Select';
import { Stepper } from '@/components/form/Stepper';
import { playSound, supportsAudioSession } from '@/lib/timerAlerts';
import { onVoicesChanged, speak, supportsSpeech, timerVoice, timerVoices } from '@/lib/timerSpeech';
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

// The editing rules (the clone, the override rows, what each row follows and the Saved message) are
// in view-models, shared with the phone's timer settings (#3374).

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
  // Every change saves at once; a polite message says so (#2030), naming what changed (#2188). It
  // alternates a trailing full stop so each save is a new message for a screen reader, without
  // remounting the live region. A change that alters the running phase applies to it at once, so
  // the message says what is left of it (#2633).
  const [saved, setSaved] = useState({ count: 0, what: '' });
  function onChange(next: TimerSettings, what: string) {
    const message = savedSettingMessage(what, onSettingsChange(next));
    setSaved(({ count }) => ({ count: count + 1, what: message }));
  }
  const activePreset = settings.presets[settings.preset];

  function setPresetField(field: TimerDurationField, value: number, what: string) {
    onChange(withPresetField(settings, field, value), what);
  }

  function clearOverrides(stored: readonly string[], name: string) {
    onChange(withoutOverrides(settings, stored), changed(`Overrides for ${name}`, 'cleared'));
  }

  // One override row per name shown (#1837), over the lifts an override can control.
  const overrideRows = timerOverrideRows(settings, lifts);

  function setDeloadField(field: TimerDurationField, value: number, what: string) {
    onChange(withContextField(settings, 'deload', field, value), what);
  }

  function setAccessoryField(field: TimerDurationField, value: number, what: string) {
    onChange(withContextField(settings, 'accessory', field, value), what);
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
            onClick={() => onChange(withPreset(settings, name), changed('Preset', name))}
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
        <Field label={REST_END_LABEL} hint={restEndHint(settings, workoutAutoNextSet)}>
          <Seg
            label={REST_END_LABEL}
            options={REST_END_OPTIONS}
            value={settings.behavior.countUp ? 'count' : 'next'}
            onChange={(value) => {
              onChange(withBehavior(settings, { countUp: value === 'count' }), changed(REST_END_LABEL, value === 'count' ? REST_END_COUNT : REST_END_NEXT));
            }}
          />
        </Field>
      </div>
      <p className={styles.footNote}>{COPY.restNote}</p>

      <h2 className={styles.sectionTitle}>Supersets and circuits</h2>
      <div className={styles.card}>
        <DurationRow
          label="Between lifts"
          hint={COPY.betweenLiftsHint}
          step={5}
          value={settings.behavior.groupGap}
          onChange={(value, what) => {
            onChange(withBehavior(settings, { groupGap: value }), what);
          }}
        />
      </div>
      <p className={styles.footNote}>{COPY.betweenLiftsNote}</p>

      <h2 className={styles.sectionTitle}>Before every set</h2>
      <div className={styles.card}>{durationRow('prep')}</div>

      <h2 className={styles.sectionTitle}>Activation</h2>
      <div className={styles.card}>{durationRow('activation')}</div>
      <p className={styles.footNote}>{COPY.activationNote}</p>

      <h2 className={styles.sectionTitle}>{LIFT_CHANGE_NAME}</h2>
      <div className={styles.card}>
        {durationRow('liftChange')}
        <ToggleRow
          label={COPY.liftChangeWaitsLabel}
          hint={COPY.liftChangeWaitsHint}
          checked={settings.behavior.liftChangeWaits}
          onChange={(value, what) => {
            onChange(withBehavior(settings, { liftChangeWaits: value }), what);
          }}
        />
      </div>
      <p className={styles.footNote}>{COPY.liftChangeNote}</p>

      <h2 id="per-lift-overrides" className={`${styles.sectionTitle} ${styles.linkTarget}`}>
        Per-lift overrides
      </h2>
      <ul className={styles.overrideList}>
        {overrideRows.map(({ name, stored, overrides, count, state, fields, grouped }) => {
            const isOpen = openLift === name;
            const panelId = `override-${encodeURIComponent(name)}`;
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
                    {state}
                  </span>
                </button>

                <div id={panelId} className={styles.overrideBody} hidden={!isOpen}>
                  {fields.map(({ field, label, hint, step, value }) => (
                    <DurationRow
                      key={field}
                      label={label}
                      hint={hint}
                      context={name}
                      step={step}
                      value={value}
                      onChange={(next, what) =>
                        onChange(withOverrides(settings, stored, { ...overrides, [field]: next }), what)
                      }
                    />
                  ))}
                  {grouped && (
                    // Said where the rest is set, since shortening it alone may change nothing (#1886).
                    <p className={styles.footNote}>{groupedOverrideNote(name)}</p>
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
      <p className={styles.footNote}>{COPY.overridesNote}</p>

      <h2 className={styles.sectionTitle}>Deload defaults</h2>
      <div className={styles.card}>
        <ToggleRow
          label={COPY.deloadLabel}
          hint={COPY.deloadHint}
          checked={settings.context.deloadOn}
          onChange={(value, what) => {
            onChange(withContextOn(settings, 'deload', value), what);
          }}
        />
        {/*
          The fallback is timerContextValue's, not TIMER_FIELD_COPY[field].step —
          `step` is the stepper *increment* (5s), so a persisted blob whose
          deload section narrowed to only `restWork` used to render "Working set"
          as 0:05 and write that back on the next edit.
        */}
        <DurationRow
          label="Working set"
          hint="Deload"
          context="Deload"
          step={TIMER_FIELD_COPY.workSet.step}
          value={timerContextValue(settings, 'deload', 'workSet')}
          onChange={(value, what) => setDeloadField('workSet', value, what)}
        />
        <DurationRow
          label="Between working sets"
          hint="Deload"
          context="Deload"
          step={TIMER_FIELD_COPY.restWork.step}
          value={timerContextValue(settings, 'deload', 'restWork')}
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
          label={COPY.accessoryLabel}
          hint={COPY.accessoryHint}
          checked={settings.context.accessoryOn}
          onChange={(value, what) => {
            onChange(withContextOn(settings, 'accessory', value), what);
          }}
        />
        <DurationRow
          label="Working set"
          hint="Accessory"
          context="Accessory"
          step={TIMER_FIELD_COPY.workSet.step}
          value={timerContextValue(settings, 'accessory', 'workSet')}
          onChange={(value, what) => setAccessoryField('workSet', value, what)}
        />
        <DurationRow
          label="Between working sets"
          hint="Accessory"
          context="Accessory"
          step={TIMER_FIELD_COPY.restWork.step}
          value={timerContextValue(settings, 'accessory', 'restWork')}
          onChange={(value, what) => setAccessoryField('restWork', value, what)}
        />
      </div>

      <h2 className={styles.sectionTitle}>Alerts &amp; behavior</h2>
      <div className={styles.card}>
        <Field label="Alert" hint={COPY.alertHint}>
          <Seg
            label="Alert"
            options={ALERT_MODES.map((mode) => [mode, mode] as const)}
            value={settings.behavior.alert}
            onChange={(value) => {
              onChange(withBehavior(settings, { alert: value }), changed('Alert', value));
            }}
          />
        </Field>
        <ToggleRow
          label={COPY.awakeLabel}
          hint={COPY.awakeHint}
          checked={settings.behavior.awake}
          onChange={(value, what) => {
            onChange(withBehavior(settings, { awake: value }), what);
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
          label={COPY.skipWarmupsLabel}
          hint={COPY.skipWarmupsHint}
          checked={settings.behavior.skipWarmups}
          onChange={(value, what) => {
            onChange(withBehavior(settings, { skipWarmups: value }), what);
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
  // The voices the picker lists (#3396), read as they load, like `canSpeak`.
  const [voices, setVoices] = useState<TimerVoiceOption[]>([]);
  useEffect(() => {
    const read = () => {
      setCanSpeak(supportsSpeech());
      setVoices(timerVoices());
    };
    read();
    return onVoicesChanged(read);
  }, []);
  // A voice chosen on another device that this browser lacks reads as Automatic, as it speaks.
  const speechAudible = timerSpeechAudible(behavior);
  const chosenVoice = shownTimerVoice(voices, behavior.voice.web);
  const automaticVoice = useMemo(() => (voices.length > 0 ? timerVoice('') : null), [voices]);
  const voiceOptions = [
    ['', automaticVoice ? `Automatic (${automaticVoice.name})` : 'Automatic (the browser’s default)'] as const,
    ...voices.map((v) => [v.id, v.name] as const),
  ];

  /**
   * Previews play whatever the Alert setting says, since the lifter asked for the
   * sound. A preview is also a user gesture, so it unlocks audio on iOS.
   */
  function preview(sound: TimerSound) {
    playSound(sound, { ...behavior, alert: 'Beep' });
  }

  function setBehavior(patch: Partial<TimerSettings['behavior']>, what: string) {
    onChange(withBehavior(settings, patch), what);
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
          label={TIMER_SPEAK_LABEL}
          hint={
            !canSpeak ? 'This browser has no voice to speak with, so the timer beeps instead'
            : speechAudible ? 'As each set, rest or countdown starts, at the volume above'
              // The switch stays On, so say why nothing will be heard (#3396 usability test).
            : 'Silent for now: Alert must be Both or Beep, with the volume above 0'
          }
          checked={behavior.speak}
          unavailable={!canSpeak}
          onChange={(speak, what) => setBehavior({ speak }, what)}
        />
        {behavior.speak && canSpeak && (
          <>
            <Field
              label="Voice"
              hint="Automatic picks a male voice when this browser has one. The phone app chooses its own"
            >
              {/* Preview beside the voice it plays (#3396 usability test). */}
              <span className={styles.soundControl}>
                <Select
                  label="Voice"
                  value={chosenVoice}
                  options={voiceOptions}
                  onChange={(web) =>
                    setBehavior(
                      { voice: { ...behavior.voice, web } },
                      changed('Voice', voiceOptions.find(([id]) => id === web)?.[1] ?? 'Automatic'),
                    )
                  }
                />
                {/* Says a sample at the chosen volume; a tap here also lets Chrome speak later. */}
                <button
                  type="button"
                  className={`${styles.microBtn} focus-ring`}
                  aria-label="Preview voice"
                  onClick={() =>
                    speak(TIMER_VOICE_SAMPLE[behavior.speech], { ...behavior, alert: 'Beep' })
                  }
                >
                  Preview
                </button>
              </span>
            </Field>
            <Field label="What to say">
              <Seg
                label="What to say"
                options={SPEECH_OPTIONS}
                value={behavior.speech}
                onChange={(speech) => setBehavior({ speech }, changed('What to say', SPEECH_LABELS[speech]))}
              />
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
