import { isReminderTime, type TimerReminders } from '@lifting-logbook/core';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Switch, Text, View } from 'react-native';

import { useApiClient } from '../../../api';
import { Card } from '../../../components/Card';
import { Screen } from '../../../components/Screen';
import { TextField } from '../../../components/TextField';
import { saveTimerSettings, syncTimerSettings, timerStorage } from '../../../lib/timerStorage';
import {
  askReminderPermission,
  cancelWorkoutReminders,
  reminderPermission,
  type ReminderPermission,
} from '../../../lib/workoutReminders';
import { useTheme } from '../../../theme';

export const SWITCH_LABEL = 'Remind me about an unfinished workout';
export const TIME_ERROR = 'Enter a time as hours and minutes, such as 07:30.';
export const BLOCKED = 'Notifications are blocked for this app, so the phone can’t remind you. Allow them in Android’s settings for the app.';
export const TIMES_OFF = 'Reminders are off. Turn them on to change these times.';

/**
 * Settings → Reminders on a phone (#3395), the web's `/settings/reminders`: the switch for
 * reminders about a workout left unfinished, and the two times the phone reminds at. Kept in the
 * timer settings, saved on the phone at once and to the server, so the web uses the same ones. The
 * phone's own notifications at these times are #3440's work.
 */
export default function RemindersScreen() {
  const { theme, scheme } = useTheme();
  const client = useApiClient();
  // What the screen shows; a time being typed may not be a whole time yet.
  const [shown, setShown] = useState<TimerReminders | null>(null);
  // The last whole settings, what every save builds on: a half-typed time is never saved.
  const saved = useRef<TimerReminders | null>(null);
  const [status, setStatus] = useState('');
  // Whether Android lets the app show them (#3440), read again on coming back from its settings.
  const [permission, setPermission] = useState<ReminderPermission>('undetermined');
  useEffect(() => {
    void reminderPermission().then(setPermission);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void reminderPermission().then(setPermission);
    });
    return () => subscription.remove();
  }, []);

  // As the timer does (#3374): the server's copy, from any device, wins over the phone's, and
  // nothing can be changed until it has settled, so an edit never builds on an older copy.
  useEffect(() => {
    let cancelled = false;
    void syncTimerSettings(client).then(async (server) => {
      if (cancelled) return;
      if (server) await timerStorage.saveSettings(server);
      const reminders = server?.reminders ?? (await timerStorage.loadSettings()).reminders;
      if (cancelled) return;
      saved.current = reminders;
      setShown(reminders);
    });
    return () => {
      cancelled = true;
    };
  }, [client]);

  // Resolves once the phone's copy is queued to be written, so a settings read after it finds it;
  // the upload goes on after.
  async function save(next: TimerReminders, what: string) {
    saved.current = next;
    // Read again first, so a timer change made since this screen opened isn't undone.
    const current = await timerStorage.loadSettings();
    void saveTimerSettings(client, { ...current, reminders: next }).then(() => setStatus(`${what}, saved`));
  }

  function changeSwitch(on: boolean) {
    if (!shown || !saved.current) return;
    setShown({ ...shown, on });
    const saving = save({ ...saved.current, on }, on ? 'Reminders on' : 'Reminders off');
    // Off: the reminders already scheduled go now (#3440). On: they're scheduled when the app next
    // leaves the front with the workout read on the Workout tab during this visit, as it stands
    // then. Android's prompt takes the app through the background, so it's asked once the phone's
    // copy says on, and that trip schedules them when the workout was read this visit.
    // Not once the switch is off again: the prompt would come after the lifter said no.
    if (!on) void cancelWorkoutReminders();
    else void saving.then(() => (saved.current?.on ? askReminderPermission().then(setPermission) : undefined));
  }

  function changeTime(field: 'morning' | 'evening', typed: string) {
    if (!shown || !saved.current) return;
    // The number pad has no colon, so four digits read as HH:MM.
    const value = /^\d{4}$/.test(typed) ? `${typed.slice(0, 2)}:${typed.slice(2)}` : typed;
    setShown({ ...shown, [field]: value });
    if (isReminderTime(value)) {
      void save({ ...saved.current, [field]: value }, field === 'morning' ? 'Morning time' : 'Evening time');
    }
  }

  const text = { fontSize: 16, color: theme.colorText } as const;
  const hint = { fontSize: 14, color: theme.colorTextMuted } as const;
  return (
    <Screen testID="settings-reminders" align="start">
      <Stack.Screen options={{ title: 'Reminders' }} />
      <Card>
        <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '600', color: theme.colorTextHeading }}>
          Reminders
        </Text>
        <Text style={text}>
          You’re reminded about a workout that has logged sets but that you haven’t finished. On the web,
          by a banner on your next visit, and by a notification when the timer runs out while you’re away
          from the page. In this app, by notifications at the times below.
        </Text>
        {shown?.on && permission === 'denied' ? <Text style={hint}>{BLOCKED}</Text> : null}
        {shown === null ? (
          <Text style={text}>Loading…</Text>
        ) : (
          <>
            {/* The whole row is the switch, label included: the native switch alone is under 48 dp. */}
            <Pressable
              accessibilityRole="switch"
              accessibilityLabel={SWITCH_LABEL}
              accessibilityHint="Off also hides a reminder banner that’s showing on the web."
              accessibilityState={{ checked: shown.on }}
              onPress={() => changeSwitch(!shown.on)}
              style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12 }}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ ...text, fontWeight: '600' }}>{SWITCH_LABEL}</Text>
                <Text style={hint}>Off also hides a reminder banner that’s showing on the web.</Text>
              </View>
              <Switch
                focusable={false}
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
                value={shown.on}
                onValueChange={changeSwitch}
                trackColor={{ true: theme.colorAccent, false: theme.colorBorderStrong }}
              />
            </Pressable>
            {/* Room kept for the status, so the fields don't jump down when it appears. */}
            <View accessibilityLiveRegion="polite" style={{ minHeight: 20 }}>
              {status ? <Text style={hint}>{status}</Text> : null}
            </View>
            <Text accessibilityRole="header" style={{ ...text, fontWeight: '600' }}>
              Phone app notification times
            </Text>
            {shown.on ? null : <Text style={hint}>{TIMES_OFF}</Text>}
            <View style={{ gap: 12, opacity: shown.on ? 1 : 0.6 }}>
              <TimeField
                label="Next morning"
                hint="The morning after the workout was left unfinished."
                value={shown.morning}
                enabled={shown.on}
                onChange={(value) => changeTime('morning', value)}
              />
              <TimeField
                label="Evening before the next workout"
                hint="The evening before your next scheduled workout, when the macrocycle has dates."
                value={shown.evening}
                enabled={shown.on}
                onChange={(value) => changeTime('evening', value)}
              />
            </View>
          </>
        )}
      </Card>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

/** A 24-hour time typed as HH:MM; one that isn't whole shows how to write it and isn't saved. */
function TimeField({
  label,
  hint,
  value,
  enabled,
  onChange,
}: {
  label: string;
  hint: string;
  value: string;
  enabled: boolean;
  onChange: (value: string) => void;
}) {
  const { theme } = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <TextField
        label={`${label} (24-hour)`}
        value={value}
        editable={enabled}
        keyboardType="number-pad"
        maxLength={5}
        accessibilityHint={hint}
        error={isReminderTime(value) ? null : TIME_ERROR}
        onChangeText={onChange}
      />
      <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{hint}</Text>
    </View>
  );
}
