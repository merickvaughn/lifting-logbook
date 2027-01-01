import {
  LIFT_CHANGE_NAME,
  MAX_TIMER_DURATION_SECONDS,
  TIMER_FIELD_COPY,
  formatDuration,
  parseDuration,
} from '@lifting-logbook/core';
import type { TimerAlertMode, TimerDurationField, TimerSettings, TimerSpeech, TimerVoiceOption } from '@lifting-logbook/core';
import {
  TIMER_SPEAK_LABEL,
  TIMER_VOICE_SAMPLE,
  isKnownMaleVoice,
  shownTimerVoice,
  timerSpeechAudible,
} from '@lifting-logbook/core';
import {
  REST_END_COUNT,
  REST_END_LABEL,
  REST_END_NEXT,
  REST_END_OPTIONS,
  TIMER_ALERT_MODES,
  TIMER_CONTEXT_FIELDS,
  TIMER_SETTINGS_COPY as COPY,
  changedSetting,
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
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import { loadTimerVoices, readTimerVoices, speak, timerVoice } from '../../lib/timerSpeech';
import { RevealFocusedProvider, useKeyboardRoom, useRevealFocused } from '../../lib/useKeyboardRoom';
import type { TimerNotificationPermission } from '../../lib/useTimerNotification';
import type { WorkoutTimer } from '../../lib/useWorkoutTimer';
import { useTheme, type Theme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { ChoiceSheet } from '../ChoiceSheet';
import { Chip } from '../Chip';
import { SegmentedControl } from '../SegmentedControl';

/**
 * The settings mount only while the sheet shows them, over every screen, so they always make the
 * keyboard's room. Kept mounted while hidden, this would take the keyboard from the screen below.
 */
const alwaysInFront = () => true;
/** The settings' room under their last card. */
const VIEW_PADDING_BOTTOM = 32;

/** What Alert says on the phone, which vibrates but has no sounds yet (#3068). */
export const PHONE_ALERT_HINT = `${COPY.alertHint}. This phone vibrates for Both and Vibrate, and says the phase for Both and Beep if Voice is on; its sounds come with a later update.`;

/** Where the settings the phone doesn't have yet are. */
export const SOUNDS_ON_THE_WEB = 'Sounds are set on the web for now.';
export const SOUNDS_ON_THE_WEB_BUTTON = 'Sounds on the web';

/** The spoken phase (#3396), in the web's words. */
export const SPEAK_LABEL = TIMER_SPEAK_LABEL;
const SPEAK_HINT = 'As each set, rest or countdown starts. Alert must be Both or Beep';
/** The switch stays on under Vibrate or Silent, so say why nothing is heard (#3396 usability test). */
export const SPEAK_MUTED_HINT = 'Silent for now: Alert must be Both or Beep, with the volume above 0';
const SPEECH_SEGMENTS: { value: TimerSpeech; label: string }[] = [
  { value: 'name', label: 'Phase name' },
  { value: 'full', label: 'Phase and what’s next' },
];
export const VOICE_LABEL = 'Voice';
const VOICE_HINT = 'Automatic picks a male voice when this phone has one. The web chooses its own';

function languageName(lang: string): string {
  return lang.toLowerCase() === 'en' ? 'English' : lang.toUpperCase();
}

/**
 * A voice's name as the picker shows it. Android names Google's voices by code
 * (`en-us-x-iom-local`), so those read "English (US) IOM", with "male" where the code is known and
 * "online" for a voice that needs the internet. The engine's default voice for each language reads
 * "English (US), the engine's default".
 */
export function voiceLabel(voice: TimerVoiceOption): string {
  // The engine's default for a language is listed as a voice named `en-US-language`.
  const fallback = /^([a-z]{2})-([a-z]{2})-language$/i.exec(voice.id);
  if (fallback) return `${languageName(fallback[1] ?? '')} (${(fallback[2] ?? '').toUpperCase()}), the engine’s default`;
  const google = /^([a-z]{2})-([a-z]{2})-x-([a-z]{3})-(local|network)$/i.exec(voice.id);
  if (!google) return voice.name;
  const [, lang = '', region = '', code = '', where] = google;
  const language = languageName(lang);
  const notes = [isKnownMaleVoice(voice) ? 'male' : '', where === 'network' ? 'online' : ''].filter(Boolean);
  return `${language} (${region.toUpperCase()}) ${code.toUpperCase()}${notes.length ? `, ${notes.join(', ')}` : ''}`;
}

/** The Notification switch's label, and what it says under each of Android's answers (#3082). */
export const NOTIFICATION_LABEL = 'Notification';
const NOTIFICATION_WHAT =
  'While a timer runs, your phone shows the phase, a countdown and the set, with Pause and Skip, and +30s on a rest or lift change. ' +
  'It also keeps the timer going and vibrating with the screen off. Turned off, a timer left in the background ' +
  'catches up when you open the app, with no alert meanwhile.';
export function notificationHint(permission: TimerNotificationPermission): string {
  if (permission === 'denied') {
    return (
      'Blocked: notifications are off for this app, so you won’t see it, though the timer still keeps going and ' +
      'vibrating with the screen off. To allow them, open Android settings below, then Notifications. ' +
      NOTIFICATION_WHAT
    );
  }
  return (permission === 'default' ? 'Android asks to allow it when you next press Start. ' : '') + NOTIFICATION_WHAT;
}
export const OPEN_ANDROID_SETTINGS = 'Open Android settings';

/** A preset is edited in place: changing a duration below changes the chosen preset. */
const PRESET_NOTE = 'The durations below belong to the chosen preset; changing one changes that preset.';

const REST_END_SEGMENTS = REST_END_OPTIONS.map(([value, label]) => ({ value, label }));

const ALERT_SEGMENTS = TIMER_ALERT_MODES.map((mode) => ({ value: mode, label: mode }));

// The timer's fields one by one, not the whole timer, which is new on every tick of a run: with the
// view memoised, a run going on behind it doesn't redraw the settings five times a second.
type Props = Pick<WorkoutTimer, 'settings' | 'effectiveLifts' | 'updateSettings' | 'settingsReady'> & {
  /** Android's answer, and its ask: the notification's own row shows only where the phone has it. */
  notificationPermission: TimerNotificationPermission;
  askNotificationPermission: () => void;
  onBack: () => void;
  onOpenWebSettings: () => void;
};

/**
 * The timer's settings on the phone (#3374): the web's Timer settings tab, with its sections, words
 * and rules (view-models' `timerSettingsForm`), less the sounds and voice, which need native audio
 * first. The Notification switch shows only on Android (#3082). Each change saves at once and says so; a change to
 * the phase running now applies to it, and says what is left of it. Nothing can be changed until
 * the saved settings and the account's copy are read, since a change would be built from older ones.
 */
export const TimerSettingsView = memo(function TimerSettingsView({
  settings,
  effectiveLifts,
  updateSettings,
  settingsReady,
  notificationPermission,
  askNotificationPermission,
  onBack,
  onOpenWebSettings,
}: Props) {
  const styles = useStyles();
  const [saved, setSaved] = useState('');
  const [openLift, setOpenLift] = useState<string | null>(null);
  // The settings scroll in a modal, outside any `Screen`, so they make their own room for the
  // keyboard and scroll the duration being typed into view (#3137). A modal is always in front.
  const scroll = useRef<ScrollView | null>(null);
  const offset = useRef(0);
  const viewport = useRef(0);
  const atRest = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = e.nativeEvent.contentOffset.y;
  };
  const { keyboardHeight, contentSized, revealFocused, stopRevealing } = useKeyboardRoom(scroll, offset, viewport, alwaysInFront);
  // The phone's voices (#3396), read once TextToSpeech has started.
  const [voices, setVoices] = useState<TimerVoiceOption[]>(() => readTimerVoices() ?? []);
  useEffect(() => {
    if (readTimerVoices()) return;
    let cancelled = false;
    void loadTimerVoices().then((found) => {
      if (!cancelled) setVoices(found);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const automaticVoice = useMemo(() => timerVoice(voices, ''), [voices]);

  function save(next: TimerSettings, what: string) {
    setSaved(savedSettingMessage(what, updateSettings(next)));
  }

  // The Saved line and Back stay in view below the scrolling settings, wherever the lifter is in
  // them, and the settings above don't move when the line first appears.
  function screen(content: ReactNode) {
    return (
      <View style={styles.screen} testID="timer-settings">
        {/* Keyed apart from the dial's, so each opens at its top. A tap with the keyboard up only
            closes it, which saves the field being typed in before anything else acts. */}
        <ScrollView
          key="settings"
          ref={scroll}
          style={styles.scroll}
          contentContainerStyle={[styles.view, keyboardHeight > 0 && { paddingBottom: VIEW_PADDING_BOTTOM + keyboardHeight }]}
          // As in `Screen`: a throttled scroll event can miss where a drag or fling comes to rest.
          onScroll={atRest}
          onScrollBeginDrag={stopRevealing}
          onScrollEndDrag={atRest}
          onMomentumScrollEnd={atRest}
          scrollEventThrottle={64}
          onContentSizeChange={contentSized}
          onLayout={(e) => {
            viewport.current = e.nativeEvent.layout.height;
          }}
          testID="timer-settings-sheet"
        >
          <Text accessibilityRole="header" style={styles.title}>
            Timer settings
          </Text>
          <RevealFocusedProvider value={revealFocused}>{content}</RevealFocusedProvider>
        </ScrollView>
        <View style={styles.footer}>
          {saved ? (
            <Text accessibilityLiveRegion="polite" testID="timer-settings-saved" style={styles.saved}>
              {saved}
            </Text>
          ) : null}
          <Button label="Back to the timer" variant="secondary" onPress={onBack} />
        </View>
      </View>
    );
  }

  if (!settingsReady) {
    return screen(
      <Text accessibilityLiveRegion="polite" style={styles.note}>
        Loading your saved settings…
      </Text>,
    );
  }

  const preset = settings.presets[settings.preset];
  const overrideRows = timerOverrideRows(settings, effectiveLifts);

  function presetRow(field: TimerDurationField) {
    const copy = TIMER_FIELD_COPY[field];
    return (
      <DurationField
        key={field}
        label={copy.label}
        hint={copy.hint}
        step={copy.step}
        value={preset?.[field] ?? 0}
        onChange={(value, what) => save(withPresetField(settings, field, value), what)}
      />
    );
  }

  function contextCard(context: 'deload' | 'accessory') {
    const deload = context === 'deload';
    const on = deload ? settings.context.deloadOn : settings.context.accessoryOn;
    const label = deload ? COPY.deloadLabel : COPY.accessoryLabel;
    const name = deload ? 'Deload' : 'Accessory';
    return (
      <Card>
        <SwitchRow
          label={label}
          hint={deload ? COPY.deloadHint : COPY.accessoryHint}
          value={on}
          onChange={(value) => save(withContextOn(settings, context, value), changedSetting(label, value ? 'on' : 'off'))}
        />
        {TIMER_CONTEXT_FIELDS.map((field) => (
          <DurationField
            key={field}
            label={TIMER_FIELD_COPY[field].label}
            hint={name}
            context={name}
            step={TIMER_FIELD_COPY[field].step}
            value={timerContextValue(settings, context, field)}
            onChange={(value, what) => save(withContextField(settings, context, field, value), what)}
          />
        ))}
      </Card>
    );
  }

  function behaviorSwitch(key: 'liftChangeWaits' | 'awake' | 'skipWarmups', label: string, hint: string) {
    return (
      <SwitchRow
        label={label}
        hint={hint}
        value={settings.behavior[key]}
        onChange={(value) => save(withBehavior(settings, { [key]: value }), changedSetting(label, value ? 'on' : 'off'))}
      />
    );
  }

  function voiceFields() {
    const behavior = settings.behavior;
    const options = [
      { value: '', label: `Automatic (${automaticVoice ? voiceLabel(automaticVoice) : 'the phone’s default'})` },
      ...voices.map((v) => ({ value: v.id, label: voiceLabel(v) })),
    ];
    // A voice chosen on another phone that this one lacks reads as Automatic, as it speaks.
    const chosen = shownTimerVoice(voices, behavior.voice.phone);
    return (
      <>
        <View style={styles.field}>
          <Text style={styles.label}>What to say</Text>
          <SegmentedControl<TimerSpeech>
            label="What to say"
            options={SPEECH_SEGMENTS}
            value={behavior.speech}
            onChange={(speech) =>
              save(
                withBehavior(settings, { speech }),
                changedSetting('What to say', SPEECH_SEGMENTS.find((o) => o.value === speech)?.label ?? speech),
              )
            }
          />
        </View>
        <View style={styles.field}>
          <Text style={styles.hint}>{VOICE_HINT}</Text>
          <ChoiceSheet
            label={VOICE_LABEL}
            options={options}
            value={chosen}
            onChange={(phone) =>
              save(
                withBehavior(settings, { voice: { ...behavior.voice, phone } }),
                changedSetting(VOICE_LABEL, options.find((o) => o.value === phone)?.label ?? phone),
              )
            }
          />
          {/* Says a sample in the chosen voice, whatever Alert says, as the web's Preview does. */}
          <Button
            label="Preview voice"
            variant="secondary"
            onPress={() => speak(TIMER_VOICE_SAMPLE[behavior.speech], { ...behavior, alert: 'Beep' })}
          />
        </View>
      </>
    );
  }

  return screen(
    <>
      <Text style={styles.note}>
        Durations below apply to every lift in every workout, except in a deload week and for accessory lifts, which have
        their own further down. To change one lift, use Per-lift overrides further down. Changes save as you make them.
      </Text>

      <Section title="Preset" note={PRESET_NOTE}>
        <View accessibilityRole="radiogroup" accessibilityLabel="Duration preset" style={styles.chips}>
          {Object.keys(settings.presets).map((name) => (
            <Chip
              key={name}
              role="radio"
              label={name}
              on={settings.preset === name}
              onPress={() => save(withPreset(settings, name), changedSetting('Preset', name))}
            />
          ))}
        </View>
      </Section>

      <Section title="Set durations">
        <Card>
          {presetRow('warmupSet')}
          {presetRow('workSet')}
        </Card>
      </Section>

      <Section title="Rest" note={COPY.restNote}>
        <Card>
          {presetRow('restWarmup')}
          {presetRow('restWork')}
          <View style={styles.field}>
            <Text style={styles.label}>{REST_END_LABEL}</Text>
            {/* The phone has no Auto next set of its own yet, so each workout follows the saved choice. */}
            <Text style={styles.hint}>{restEndHint(settings, !settings.behavior.countUp)}</Text>
            <SegmentedControl
              label={REST_END_LABEL}
              options={REST_END_SEGMENTS}
              value={settings.behavior.countUp ? 'count' : 'next'}
              onChange={(value) =>
                save(
                  withBehavior(settings, { countUp: value === 'count' }),
                  changedSetting(REST_END_LABEL, value === 'count' ? REST_END_COUNT : REST_END_NEXT),
                )
              }
            />
          </View>
        </Card>
      </Section>

      <Section title="Supersets and circuits" note={COPY.betweenLiftsNote}>
        <Card>
          <DurationField
            label="Between lifts"
            hint={COPY.betweenLiftsHint}
            step={5}
            value={settings.behavior.groupGap}
            onChange={(value, what) => save(withBehavior(settings, { groupGap: value }), what)}
          />
        </Card>
      </Section>

      <Section title="Before every set">
        <Card>{presetRow('prep')}</Card>
      </Section>

      <Section title="Activation" note={COPY.activationNote}>
        <Card>{presetRow('activation')}</Card>
      </Section>

      <Section title={LIFT_CHANGE_NAME} note={COPY.liftChangeNote}>
        <Card>
          {presetRow('liftChange')}
          {behaviorSwitch('liftChangeWaits', COPY.liftChangeWaitsLabel, COPY.liftChangeWaitsHint)}
        </Card>
      </Section>

      <Section title="Per-lift overrides" note={COPY.overridesNote}>
        {overrideRows.length === 0 ? <Text style={styles.hint}>No lifts in this workout to override.</Text> : null}
        {overrideRows.map(({ name, stored, overrides, count, state, fields, grouped }) => {
          const open = openLift === name;
          return (
            <Card key={name}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${name}, ${state}`}
                accessibilityState={{ expanded: open }}
                onPress={() => setOpenLift(open ? null : name)}
                style={styles.overrideHead}
              >
                <Text style={styles.chevron} importantForAccessibility="no">
                  {open ? '⌄' : '›'}
                </Text>
                <View style={styles.overrideText}>
                  <Text style={styles.label}>{name}</Text>
                  <Text style={count > 0 ? styles.overrideSet : styles.hint}>{state}</Text>
                </View>
              </Pressable>
              {open ? (
                <>
                  {fields.map(({ field, label, hint, step, value }) => (
                    <DurationField
                      key={field}
                      label={label}
                      hint={hint}
                      context={name}
                      step={step}
                      value={value}
                      onChange={(next, what) => save(withOverrides(settings, stored, { ...overrides, [field]: next }), what)}
                    />
                  ))}
                  {grouped ? <Text style={styles.hint}>{groupedOverrideNote(name)}</Text> : null}
                  {count > 0 ? (
                    <Button
                      label={`Clear overrides for ${name}`}
                      variant="secondary"
                      onPress={() => save(withoutOverrides(settings, stored), changedSetting(`Overrides for ${name}`, 'cleared'))}
                    />
                  ) : null}
                </>
              ) : null}
            </Card>
          );
        })}
      </Section>

      <Section title="Deload defaults">{contextCard('deload')}</Section>
      <Section title="Accessory lifts">{contextCard('accessory')}</Section>

      <Section title="Alerts and behavior">
        <Card>
          <View style={styles.field}>
            <Text style={styles.label}>Alert</Text>
            <Text style={styles.hint}>{PHONE_ALERT_HINT}</Text>
            <SegmentedControl<TimerAlertMode>
              label="Alert"
              options={ALERT_SEGMENTS}
              value={settings.behavior.alert}
              onChange={(alert) => save(withBehavior(settings, { alert }), changedSetting('Alert', alert))}
            />
          </View>
          {behaviorSwitch('awake', COPY.awakeLabel, COPY.awakeHint)}
          {notificationPermission !== 'unsupported' ? (
            <>
              <SwitchRow
                label={NOTIFICATION_LABEL}
                hint={notificationHint(notificationPermission)}
                value={settings.behavior.notify}
                onChange={(notify) => {
                  save(withBehavior(settings, { notify }), changedSetting(NOTIFICATION_LABEL, notify ? 'on' : 'off'));
                  // Turning it on is a tap, so Android may ask here too.
                  if (notify) askNotificationPermission();
                }}
              />
              {notificationPermission === 'denied' ? (
                <Button
                  label={OPEN_ANDROID_SETTINGS}
                  variant="secondary"
                  onPress={() => {
                    Linking.openSettings().catch((err: unknown) => console.warn('[timer] open settings failed', err));
                  }}
                />
              ) : null}
            </>
          ) : null}
          {behaviorSwitch('skipWarmups', COPY.skipWarmupsLabel, COPY.skipWarmupsHint)}
        </Card>
      </Section>

      <Section title="Voice">
        <Card>
          <SwitchRow
            label={SPEAK_LABEL}
            hint={timerSpeechAudible(settings.behavior) ? SPEAK_HINT : SPEAK_MUTED_HINT}
            value={settings.behavior.speak}
            onChange={(speak) => save(withBehavior(settings, { speak }), changedSetting(SPEAK_LABEL, speak ? 'on' : 'off'))}
          />
          {settings.behavior.speak ? voiceFields() : null}
        </Card>
      </Section>

      <Section title="Sounds">
        <Text style={styles.hint}>{SOUNDS_ON_THE_WEB}</Text>
        <Button label={SOUNDS_ON_THE_WEB_BUTTON} variant="secondary" opensBrowser onPress={onOpenWebSettings} />
      </Section>
    </>,
  );
});

// One stylesheet per theme, shared by every field and section rather than built in each.
const stylesByTheme = new WeakMap<Theme, ReturnType<typeof makeStyles>>();
function useStyles() {
  const { theme } = useTheme();
  let styles = stylesByTheme.get(theme);
  if (!styles) {
    styles = makeStyles(theme);
    stylesByTheme.set(theme, styles);
  }
  return styles;
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {title}
      </Text>
      {children}
      {note ? <Text style={styles.hint}>{note}</Text> : null}
    </View>
  );
}

function SwitchRow({ label, hint, value, onChange }: { label: string; hint: string; value: boolean; onChange: (next: boolean) => void }) {
  const { theme } = useTheme();
  const styles = useStyles();
  // The whole row is the switch, label included: the native switch alone is under 48 dp.
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={styles.switchRow}
    >
      <View style={styles.overrideText}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.hint}>{hint}</Text>
      </View>
      <Switch
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        value={value}
        onValueChange={onChange}
        trackColor={{ true: theme.colorAccent, false: theme.colorBorderStrong }}
      />
    </Pressable>
  );
}

/**
 * A duration as m:ss, with − and + steps. Typing is kept as a draft and saved on leaving the field,
 * pressing Done or closing the settings, so a half-typed "1:" isn't read as a time; text that isn't
 * a time keeps the value it had. A step drops the draft. Values are clamped to zero and an hour, as
 * on the web. The draft is also in a ref, so Done and the blur after it save once, not twice.
 */
function DurationField({
  label,
  hint,
  context,
  value,
  step: stepBy,
  onChange,
}: {
  label: string;
  hint: string;
  /** Folded into the names a screen reader hears, where the same label repeats ("Working set (Deload)"). */
  context?: string;
  value: number;
  step: number;
  /** `what` names the change for the Saved message. */
  onChange: (next: number, what: string) => void;
}) {
  const styles = useStyles();
  const revealFocused = useRevealFocused();
  const [draft, setDraftState] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const name = context ? `${label} (${context})` : label;
  function setDraft(next: string | null) {
    draftRef.current = next;
    setDraftState(next);
  }
  const set = (next: number) => {
    const clamped = Math.min(MAX_TIMER_DURATION_SECONDS, Math.max(0, next));
    onChange(clamped, changedSetting(name, formatDuration(clamped)));
  };
  const step = (by: number) => {
    setDraft(null);
    set(value + by);
  };
  function commit() {
    const typed = draftRef.current;
    if (typed === null) return;
    setDraft(null);
    const parsed = parseDuration(typed);
    if (parsed !== null && parsed !== value) set(parsed);
  }
  // Closing the settings with the field still focused may not blur it first.
  const commitRef = useRef(commit);
  commitRef.current = commit;
  useEffect(() => () => commitRef.current(), []);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.hint}>{`${hint.replace(/\.$/, '')}. Minutes and seconds, as m:ss`}</Text>
      <View style={styles.stepper}>
        <StepButton label="−" accessibilityLabel={`Decrease ${name}`} onPress={() => step(-stepBy)} />
        <TextInput
          accessibilityLabel={name}
          accessibilityHint="Minutes and seconds, as m:ss"
          value={draft ?? formatDuration(value)}
          onChangeText={setDraft}
          onFocus={revealFocused}
          onBlur={commit}
          onSubmitEditing={commit}
          selectTextOnFocus
          keyboardType="numbers-and-punctuation"
          returnKeyType="done"
          style={styles.duration}
        />
        <StepButton label="+" accessibilityLabel={`Increase ${name}`} onPress={() => step(stepBy)} />
      </View>
    </View>
  );
}

function StepButton({ label, accessibilityLabel, onPress }: { label: string; accessibilityLabel: string; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [styles.step, pressed && styles.stepPressed]}
    >
      <Text style={styles.stepLabel}>{label}</Text>
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: { flex: 1 },
    scroll: { flex: 1 },
    view: { padding: 16, gap: 16, paddingBottom: VIEW_PADDING_BOTTOM },
    footer: {
      gap: 8,
      padding: 16,
      borderTopWidth: 1,
      borderTopColor: theme.colorBorder,
      backgroundColor: theme.colorBg,
    },
    title: { fontSize: 22, fontWeight: '700', color: theme.colorTextHeading },
    note: { fontSize: 14, color: theme.colorText },
    saved: { fontSize: 14, fontWeight: '600', color: theme.colorText },
    section: { gap: 8 },
    sectionTitle: { fontSize: 18, fontWeight: '600', color: theme.colorTextHeading },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    field: { gap: 6 },
    label: { fontSize: 16, fontWeight: '600', color: theme.colorText },
    hint: { fontSize: 14, color: theme.colorTextMuted },
    stepper: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    duration: {
      minWidth: 96,
      minHeight: 48,
      borderWidth: 1,
      borderRadius: 8,
      borderColor: theme.colorBorderField,
      color: theme.colorText,
      backgroundColor: theme.colorBg,
      fontSize: 18,
      textAlign: 'center',
      fontVariant: ['tabular-nums'],
    },
    switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
    overrideHead: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
    overrideText: { flex: 1, gap: 2 },
    overrideSet: { fontSize: 14, fontWeight: '600', color: theme.colorText },
    chevron: { fontSize: 22, width: 20, color: theme.colorTextMuted },
    step: {
      width: 48,
      height: 48,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.colorBorderStrong,
      backgroundColor: theme.colorSurface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stepPressed: { backgroundColor: theme.colorSurfaceAlt },
    stepLabel: { fontSize: 22, fontWeight: '600', color: theme.colorText },
  });
}
