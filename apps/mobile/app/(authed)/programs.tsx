import type { UserWorkoutSchedule } from '@lifting-logbook/types';
import {
  EXPERIENCE_LEVELS,
  GOAL_OPTIONS,
  PURPOSE_COLORS,
  browsePrograms,
  experienceLabel,
  formatSchedule,
  switchProgramBody,
  switchProgramError,
  workoutsPerWeekLabel,
  type Experience,
  type Goal,
  type Program,
} from '@lifting-logbook/view-models/programBrowse';
import {
  builtInProgramSpecs,
  programVolume,
  volumeInputNotes,
  type VolumeResolverInputs,
  type VolumeSpecRow,
} from '@lifting-logbook/view-models/volume';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Chip } from '../../components/Chip';
import { ErrorRetry } from '../../components/LoadState';
import { MyPrograms } from '../../components/MyPrograms';
import { Screen } from '../../components/Screen';
import { SegmentedControl } from '../../components/SegmentedControl';
import { VolumeSummary } from '../../components/VolumeSummary';
import { onProgramsChanged, programsChanged } from '../../lib/programsChanged';
import { useUserSettings } from '../../lib/useUserSettings';
import { useVolumeInputs } from '../../lib/useVolumeInputs';
import { useTheme, type Theme } from '../../theme';

/** A switch that went through: the program now active, and the schedule its dates were spread by. */
type Switched = { program: Program; schedule: UserWorkoutSchedule | null };

const PROGRAM_VIEWS = [
  { value: 'browse', label: 'Browse programs' },
  { value: 'mine', label: 'My Programs' },
] as const;

/**
 * Programs, from More (#3151): the built-in programs to browse, filtered by level and goal as on
 * the web's Programs → Browse Programs, each with its details and a way to switch to it, and the
 * lifter's own programs (My Programs, #3251), built in the app's program editor, and a way to Focus
 * work (#3377).
 *
 * The web's switch dialog becomes a confirm alert, and what it said after a switch is said in the
 * chosen program's card instead, where the lifter tapped: they stay on the list, with a way to
 * their workout, where the web went on to the macrocycle page the app doesn't have yet. Choosing
 * waits for the settings, so the confirm names what is kept and the schedule is known.
 */
export default function ProgramsScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const settings = useUserSettings();
  // The built-in programs or the lifter's own, as the web's Browse Programs and My Programs tabs.
  // `?view=mine` opens on the lifter's own, for a link that says My Programs (#3327).
  const params = useLocalSearchParams<{ view?: string }>();
  const [view, setView] = useState<'browse' | 'mine'>(params.view === 'mine' ? 'mine' : 'browse');
  useEffect(() => {
    if (params.view === 'mine') setView('mine');
  }, [params.view]);
  const [experience, setExperience] = useState<Experience | 'all'>('all');
  const [goal, setGoal] = useState<Goal | 'all'>('all');
  const [showUnavailable, setShowUnavailable] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  // The program a switch is on its way to, if any: every Choose waits for it.
  const [switching, setSwitching] = useState<string | null>(null);
  const [switched, setSwitched] = useState<Switched | null>(null);
  // The program the last successful switch made active: kept through a later switch, so a failed
  // one (or a settings read that failed after a switch) can't put the badge back.
  const [confirmed, setConfirmed] = useState<string | null>(null);
  // The confirm alert is open: a second tap mustn't stack another.
  const confirming = useRef(false);
  // Said to a screen reader: a live region that stays mounted, so its change is announced.
  const [said, setSaid] = useState('');
  const [error, setError] = useState<{ programId: string; message: string } | null>(null);
  // The weekly set counts need the lifter's muscle settings: read once a program's details open.
  const volumeInputs = useVolumeInputs(expanded);

  const { programs, tiers, emptyMessage } = useMemo(
    () => browsePrograms({ experience, goal, showUnavailable }),
    [experience, goal, showUnavailable],
  );
  // A save in the program editor can switch programs, so the badge reads the settings again
  // rather than keeping the last switch made here. The switch made here is dropped only once
  // they arrive: a failed read keeps the badge where it is.
  const reloadSettings = settings.reload;
  const rereading = useRef(false);
  useEffect(
    () =>
      onProgramsChanged(() => {
        rereading.current = true;
        reloadSettings();
      }),
    [reloadSettings],
  );
  useEffect(() => {
    if (!rereading.current) return;
    rereading.current = false;
    setConfirmed(null);
    setSwitched(null);
  }, [settings.settings]);

  const loaded = settings.status === 'loaded';
  const active = confirmed ?? settings.settings?.activeProgram ?? null;

  function choose(p: Program) {
    if (confirming.current) return;
    confirming.current = true;
    const answered = () => {
      confirming.current = false;
    };
    setError(null);
    Alert.alert(
      `Switch to ${p.name}?`,
      switchProgramBody(p.name, active),
      [
        { text: 'Cancel', style: 'cancel', onPress: answered },
        {
          text: 'Confirm switch',
          onPress: () => {
            answered();
            void runSwitch(p);
          },
        },
      ],
      { onDismiss: answered },
    );
  }

  async function runSwitch(p: Program) {
    // A switch made here is newer than any editor save, so its own re-read keeps what it says.
    rereading.current = false;
    setSwitching(p.id);
    setSwitched(null);
    setSaid('');
    try {
      await client.switchProgram(p.id);
      // Choose waits for the settings, so the schedule here is the lifter's own.
      const schedule = settings.settings?.workoutSchedule ?? null;
      setConfirmed(p.id);
      setSwitched({ program: p, schedule });
      setSaid(schedule ? `Schedule applied to ${p.name}.` : `You’re now on ${p.name}.`);
      // Today reads the new program's macrocycle (#3476). This screen's own listener reads the
      // settings again; the switch is newer than any editor save, so it keeps what it says.
      programsChanged();
      rereading.current = false;
    } catch (e) {
      setError({ programId: p.id, message: switchProgramError(e) });
    } finally {
      setSwitching(null);
    }
  }

  function renderProgram(p: Program) {
    const isActive = p.id === active;
    const open = expanded === p.id;
    return (
      <Card key={p.id} testID={`program-${p.id}`} style={isActive ? styles.activeCard : undefined}>
        <View style={styles.cardHeader}>
          <Text accessibilityRole="header" style={styles.name}>
            {p.name}
          </Text>
          {isActive ? <Text style={styles.currentBadge}>Current</Text> : null}
        </View>
        <Text style={styles.muted}>{p.meta}</Text>
        <Button
          label={open ? 'Hide details' : 'View details'}
          accessibilityLabel={`${open ? 'Hide' : 'View'} details of ${p.name}`}
          variant="secondary"
          onPress={() => setExpanded(open ? null : p.id)}
        />
        {/* Under its own button, so Choose follows what the lifter just read. */}
        {open ? <ProgramDetails program={p} styles={styles} volumeInputs={volumeInputs} /> : null}
        {!isActive && p.available ? (
          <Button
            label={switching === p.id ? 'Switching…' : 'Choose this program'}
            accessibilityLabel={`Choose ${p.name}`}
            disabled={!loaded || switching !== null}
            onPress={() => choose(p)}
          />
        ) : null}
        {!p.available ? <Text style={styles.comingSoon}>⏳ Coming soon</Text> : null}
        {error?.programId === p.id ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error.message}
          </Text>
        ) : null}
        {switched?.program.id === p.id ? (
          <View testID="switched" style={styles.switched}>
            <Text style={[styles.text, styles.bold]}>
              {switched.schedule ? `Schedule applied to ${p.name}` : `You’re now on ${p.name}`}
            </Text>
            {switched.schedule ? (
              <>
                <Text style={styles.text}>Workout dates have been distributed using your schedule.</Text>
                <Text style={styles.text}>
                  {formatSchedule(switched.schedule)} · {workoutsPerWeekLabel(switched.schedule)}
                </Text>
              </>
            ) : null}
            <Button label="Go to your workout" onPress={() => router.navigate('/workout')} />
          </View>
        ) : null}
      </Card>
    );
  }

  return (
    <Screen testID="programs-screen" align="start">
      <View style={styles.page}>
        <Text style={styles.text}>A program sets your lifts, sets and reps. Choose a built-in one, or build your own.</Text>
        <Text accessibilityLiveRegion="polite" style={styles.said}>
          {said}
        </Text>
        {settings.status === 'error' ? (
          <ErrorRetry
            message="Couldn’t load which program you’re on. Check your connection and try again."
            onRetry={settings.reload}
          />
        ) : null}

        <SegmentedControl label="Program views" options={PROGRAM_VIEWS} value={view} onChange={setView} />

        {view === 'mine' ? (
          <MyPrograms active={active} />
        ) : (
          <>
            <Text accessibilityRole="header" style={styles.heading}>
              Browse programs
            </Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="Experience level" style={styles.chips}>
              <Chip role="radio" label="All Levels" on={experience === 'all'} onPress={() => setExperience('all')} />
              {EXPERIENCE_LEVELS.map((level) => (
                <Chip key={level} role="radio" label={experienceLabel(level)} on={experience === level} onPress={() => setExperience(level)} />
              ))}
            </View>
            <View accessibilityRole="radiogroup" accessibilityLabel="Goal" style={styles.chips}>
              {GOAL_OPTIONS.map(({ label, value }) => (
                <Chip key={value} role="radio" label={label} on={goal === value} onPress={() => setGoal(value)} />
              ))}
            </View>
            <View style={styles.chips}>
              <Chip label="Show coming soon" on={showUnavailable} onPress={() => setShowUnavailable((v) => !v)} />
            </View>

            {programs.length === 0 ? (
              <Text style={styles.text}>{emptyMessage}</Text>
            ) : tiers ? (
              tiers.map(({ level, programs: inTier }) => (
                <View key={level} style={styles.tier}>
                  <Text accessibilityRole="header" style={styles.tierLabel}>
                    {experienceLabel(level)}
                  </Text>
                  {inTier.map(renderProgram)}
                </View>
              ))
            ) : (
              <View style={styles.tier}>{programs.map(renderProgram)}</View>
            )}
          </>
        )}

        <Button label="Focus work" variant="secondary" onPress={() => router.push('/programs/focus')} />
      </View>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

/** What a program is: its description, purposes, length, progression, deloads, lifts, weekly sets and a sample week. */
function ProgramDetails({
  program: p,
  styles,
  volumeInputs,
}: {
  program: Program;
  styles: ReturnType<typeof makeStyles>;
  /** The lifter's muscle settings and custom lifts, or null while they load. */
  volumeInputs: VolumeResolverInputs | null;
}) {
  const specs = builtInProgramSpecs(p.id);
  return (
    <View testID={`program-details-${p.id}`} style={styles.details}>
      <Text style={styles.text}>{p.description}</Text>
      <View style={styles.tags}>
        {p.purposes.map((tag) => (
          <Text key={tag} style={[styles.purpose, { backgroundColor: PURPOSE_COLORS[tag] }]}>
            {tag}
          </Text>
        ))}
      </View>
      <View style={styles.metaRow}>
        <View style={styles.metaCell}>
          <Text style={styles.metaLabel}>Duration</Text>
          <Text style={styles.metaValue}>{p.weeks}w</Text>
        </View>
        <View style={styles.metaCell}>
          <Text style={styles.metaLabel}>Frequency</Text>
          <Text style={styles.metaValue}>{p.daysPerWeek}×/week</Text>
        </View>
      </View>
      <Text accessibilityRole="header" style={styles.section}>
        Progression
      </Text>
      <Text style={styles.text}>{p.progression}</Text>
      <Text accessibilityRole="header" style={styles.section}>
        Deload Strategy
      </Text>
      <Text style={styles.text}>{p.deloads}</Text>
      <Text accessibilityRole="header" style={styles.section}>
        Core Lifts
      </Text>
      <View style={styles.tags}>
        {p.lifts.map((l) => (
          <Text key={l} style={styles.lift}>
            {l}
          </Text>
        ))}
      </View>
      {/* No rows, no section, as on the web. */}
      {specs && specs.length > 0 ? (
        <>
          <Text accessibilityRole="header" style={styles.section}>
            Sets per week
          </Text>
          {volumeInputs === null ? (
            <Text style={styles.muted}>Counting with your muscle settings…</Text>
          ) : (
            <ProgramVolume specs={specs} inputs={volumeInputs} styles={styles} />
          )}
        </>
      ) : null}
      <Text accessibilityRole="header" style={styles.section}>
        Sample Schedule
      </Text>
      {p.schedule.map((day) => (
        <Text key={day.day} style={styles.text}>
          <Text style={styles.bold}>{day.day}: </Text>
          {day.lifts.join(' · ')}
        </Text>
      ))}
    </View>
  );
}

/** A program's weekly working sets per muscle group and per pattern, as on the web (#1018, #3241). */
function ProgramVolume({
  specs,
  inputs,
  styles,
}: {
  specs: readonly VolumeSpecRow[];
  inputs: VolumeResolverInputs;
  styles: ReturnType<typeof makeStyles>;
}) {
  const volume = useMemo(() => programVolume(specs, inputs), [specs, inputs]);
  return (
    <>
      <VolumeSummary caption="Weekly working sets" volume={volume} />
      {volumeInputNotes(inputs).map((note) => (
        <Text key={note} style={styles.muted}>
          {note}
        </Text>
      ))}
    </>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    page: { gap: 16 },
    text: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    bold: { fontWeight: '600' },
    said: { fontSize: 14, color: theme.colorText },
    switched: { gap: 8, paddingTop: 12, borderTopWidth: 1, borderColor: theme.colorBorder },
    error: { fontSize: 14, color: theme.colorErrorText },
    heading: { fontSize: 18, fontWeight: 'bold', color: theme.colorTextHeading },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    tier: { gap: 12 },
    tierLabel: { fontSize: 16, fontWeight: 'bold', color: theme.colorTextMuted, textTransform: 'uppercase' },
    activeCard: { borderColor: theme.colorAccentMark, backgroundColor: theme.colorAccentSoft },
    cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    name: { flex: 1, fontSize: 18, fontWeight: '600', color: theme.colorTextHeading },
    currentBadge: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 4,
      overflow: 'hidden',
      fontSize: 12,
      fontWeight: '600',
      backgroundColor: theme.colorAccent,
      color: theme.colorOnAccent,
    },
    comingSoon: { fontSize: 14, fontStyle: 'italic', color: theme.colorTextMuted },
    details: { gap: 8 },
    // flex-start keeps each wrapped tag its own height, rather than stretched to its row.
    tags: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 },
    // White on each purpose color reaches 4.5:1 (scripts/check-theme-contrast.test.mjs).
    purpose: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4, overflow: 'hidden', fontSize: 13, fontWeight: '600', color: '#ffffff' },
    metaRow: { flexDirection: 'row', gap: 8 },
    metaCell: { flex: 1, padding: 8, borderRadius: 6, backgroundColor: theme.colorSurfaceAlt },
    metaLabel: { fontSize: 12, color: theme.colorTextMuted },
    metaValue: { fontSize: 16, fontWeight: '600', color: theme.colorText },
    section: { marginTop: 8, fontSize: 15, fontWeight: '600', color: theme.colorTextHeading },
    lift: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderWidth: 1,
      borderColor: theme.colorBorderStrong,
      borderRadius: 4,
      fontSize: 13,
      color: theme.colorText,
    },
  });
}
