import { ApiClientError } from '@lifting-logbook/api-client';
import type { BodyWeightNoteCandidate, BodyWeightResponse, WeightUnit } from '@lifting-logbook/types';
import {
  initialNoteTicks,
  NOTE_SCAN_BUTTON,
  NOTE_SCAN_NONE,
  NOTE_SCAN_READ_FAILED,
  NOTE_SCAN_READING,
  NOTE_SCAN_SAVE_FAILED,
  noteCandidateKey,
  noteCandidateSources,
  noteCandidateStatus,
  noteCandidateTickLabel,
  noteScanFoundText,
  noteScanSaveLabel,
  noteScanSavedText,
  tickedWeighIns,
  toggleNoteTick,
} from '@lifting-logbook/view-models/weighInNotes';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../api';
import { useTheme, type Theme } from '../theme';
import { Button } from './Button';

type Props = {
  /** The lifter's weight unit, for a recorded weigh-in's value. */
  unit: WeightUnit;
  /** Called after weigh-ins are saved, so the screen can read its findings again. */
  onSaved: () => void;
  /** Whether the scan's tab is shown. */
  active: boolean;
  /** Bumped when a weigh-in is saved elsewhere on the screen (Physique's weigh-in form). */
  weighInsSaved: number;
};

type Scan =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'found'; candidates: BodyWeightNoteCandidate[] }
  | { state: 'saved'; entries: BodyWeightResponse[] };

/**
 * **Find weigh-ins in my notes** on the phone (#3211), the web History tab's scan (#1630): reads the
 * weigh-ins written in the notes of the lifter's bodyweight-lift sets and lists them to tick. Nothing
 * is saved until Save, which records the ticked ones in one request; the notes are left as they are.
 * Which start ticked, and the words, come from `@lifting-logbook/view-models/weighInNotes`, so the two
 * apps agree.
 */
export function WeighInNoteScan({ unit, onSaved, active, weighInsSaved }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const [scan, setScan] = useState<Scan>({ state: 'idle' });
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A found list is a reading of the weigh-ins at that moment. Once the tab is left, or a weigh-in is
  // saved elsewhere, a date it shows as new may have one now, and Save would replace it unannounced;
  // so the list goes, with any failed save of it, and Find reads again (#3336 review). A saved message
  // or a failed read stays.
  useEffect(() => {
    setScan((s) => (s.state === 'found' ? { state: 'idle' } : s));
    setError((e) => (e === NOTE_SCAN_READ_FAILED ? e : null));
  }, [active, weighInsSaved]);

  async function find() {
    setScan({ state: 'loading' });
    setError(null);
    try {
      const candidates = await client.fetchBodyWeightNoteCandidates();
      setTicked(initialNoteTicks(candidates));
      setScan({ state: 'found', candidates });
    } catch {
      setError(NOTE_SCAN_READ_FAILED);
      setScan({ state: 'idle' });
    }
  }

  async function save(candidates: BodyWeightNoteCandidate[]) {
    const entries = tickedWeighIns(candidates, ticked);
    setSaving(true);
    setError(null);
    try {
      await client.recordBodyWeights(entries);
      setScan({ state: 'saved', entries });
      onSaved();
    } catch (e) {
      // The API's own words for a weight it refuses, as on the web; otherwise try again.
      const refused = e instanceof ApiClientError && (e.status === 400 || e.status === 422) && e.body?.message !== undefined;
      setError(refused ? e.message : NOTE_SCAN_SAVE_FAILED);
    } finally {
      setSaving(false);
    }
  }

  const errorLine =
    error === null ? null : (
      <Text accessibilityRole="alert" style={styles.error}>
        {error}
      </Text>
    );

  if (scan.state !== 'found') {
    return (
      <View style={styles.scan}>
        <Button
          label={scan.state === 'loading' ? NOTE_SCAN_READING : NOTE_SCAN_BUTTON}
          variant="secondary"
          disabled={scan.state === 'loading'}
          onPress={find}
        />
        {scan.state === 'saved' ? (
          <Text accessibilityLiveRegion="polite" style={styles.text}>
            {noteScanSavedText(scan.entries)}
          </Text>
        ) : null}
        {errorLine}
      </View>
    );
  }

  const { candidates } = scan;
  const count = candidates.filter((c) => ticked.has(noteCandidateKey(c))).length;
  return (
    <View style={styles.scan}>
      <Text accessibilityLiveRegion="polite" style={styles.text}>
        {candidates.length === 0 ? NOTE_SCAN_NONE : noteScanFoundText(candidates.length, unit)}
      </Text>
      {candidates.map((c) => (
        <Candidate
          key={noteCandidateKey(c)}
          candidate={c}
          status={noteCandidateStatus(c, unit, ticked, candidates)}
          ticked={ticked.has(noteCandidateKey(c))}
          disabled={saving}
          // One weight per date: ticking one of a conflict unticks the other.
          onPress={() => setTicked((current) => toggleNoteTick(current, candidates, c))}
          styles={styles}
        />
      ))}
      {candidates.length > 0 ? (
        <Button label={saving ? 'Saving…' : noteScanSaveLabel(count)} disabled={saving || count === 0} onPress={() => save(candidates)} />
      ) : null}
      <Button
        label={candidates.length > 0 ? 'Cancel' : 'Close'}
        variant="secondary"
        disabled={saving}
        onPress={() => {
          setScan({ state: 'idle' });
          setError(null);
        }}
      />
      {errorLine}
    </View>
  );
}

/** A found weigh-in: a tick box the width of the screen, with its date, weight, note and status. */
function Candidate({
  candidate,
  status,
  ticked,
  disabled,
  onPress,
  styles,
}: {
  candidate: BodyWeightNoteCandidate;
  status: string;
  ticked: boolean;
  disabled: boolean;
  onPress: () => void;
  styles: Styles;
}) {
  const sources = noteCandidateSources(candidate);
  return (
    <Pressable
      accessibilityRole="checkbox"
      // The status is in the name, so a screen reader hears why a box starts unticked.
      accessibilityLabel={[noteCandidateTickLabel(candidate), status, `From ${sources}`].filter(Boolean).join('. ')}
      accessibilityState={{ checked: ticked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.candidate, ticked ? styles.candidateOn : null, pressed ? styles.pressed : null]}
    >
      {/* The box's state is in the card's checked state; the tick itself isn't read out. */}
      <View importantForAccessibility="no-hide-descendants" style={[styles.box, ticked ? styles.boxOn : null]}>{ticked ? <Text style={styles.tick}>✓</Text> : null}</View>
      <View style={styles.body}>
        <Text style={styles.strong}>
          {candidate.date}: {candidate.weight} {candidate.unit}
        </Text>
        <Text style={styles.text}>Found in {sources}</Text>
        {status === '' ? null : <Text style={styles.muted}>{status}</Text>}
      </View>
    </Pressable>
  );
}

type Styles = ReturnType<typeof makeStyles>;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    scan: { gap: 8 },
    candidate: {
      flexDirection: 'row',
      gap: 12,
      alignItems: 'flex-start',
      minHeight: 48,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderWidth: 1,
      borderColor: theme.colorBorderStrong,
      borderRadius: 8,
      backgroundColor: theme.colorSurface,
    },
    // A ticked card's edge takes the accent too, so the whole card shows its state (#3211 usability test).
    candidateOn: { borderColor: theme.colorAccent, borderWidth: 2 },
    pressed: { backgroundColor: theme.colorSurfaceAlt },
    // The box's edge needs 3:1 against the card (SC 1.4.11); ticked fills it, so the state isn't colour alone.
    box: {
      width: 24,
      height: 24,
      borderWidth: 2,
      borderColor: theme.colorBorderField,
      borderRadius: 4,
      alignItems: 'center',
      justifyContent: 'center',
    },
    boxOn: { backgroundColor: theme.colorAccent, borderColor: theme.colorAccentMark },
    tick: { fontSize: 16, fontWeight: '700', color: theme.colorOnAccent },
    body: { flex: 1, gap: 2 },
    strong: { fontSize: 16, fontWeight: '600', color: theme.colorText },
    text: { fontSize: 14, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    error: { fontSize: 14, color: theme.colorErrorText },
  });
}
