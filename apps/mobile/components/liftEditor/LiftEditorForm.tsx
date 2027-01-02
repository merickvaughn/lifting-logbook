import { ApiClientError } from '@lifting-logbook/api-client';
import { LIFT_CATALOG } from '@lifting-logbook/core';
import { MUSCLE_GROUPS } from '@lifting-logbook/types/values';
import { EMPTY_PROGRESSION_DRAFT, liftMetadataPatch, muscleSource, progressionDraft } from '@lifting-logbook/view-models';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import type { LiftEditorView } from '../../lib/liftEditor';
import { useSingleFlight } from '../../lib/useSingleFlight';
import { useTheme, type Theme } from '../../theme';
import { Button } from '../Button';
import { Chip } from '../Chip';
import { SectionHeading } from '../DataRow';
import { LiftSearch, type LiftOption } from '../LiftSearch';
import { ProgressionFields } from '../ProgressionFields';
import { TextField } from '../TextField';
import { LiftModifications } from './LiftModifications';

const CATALOG: readonly LiftOption[] = LIFT_CATALOG.map((l) => ({ value: l.name, label: l.name }));

type Props = {
  view: LiftEditorView;
  /** After a save, with the lift's name for Manage Lifts' notice. */
  onSaved: (name: string) => void;
};

/**
 * The web's `LiftEditor` on the phone (#3523): the lift's muscles, substitutions, whether it's
 * foundational, its progression and the lifter's own how-to link, saved together with the web's
 * `PATCH /lifts/{lift}/metadata` by the rules in view-models' `liftEditor`, and its modifications,
 * each saved on its own. Reset sets the defaults; it doesn't bring back what was stored.
 */
export function LiftEditorForm({ view, onSaved }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const { metadata, muscles, defaultMuscles, otherLinks } = view;
  const [primary, setPrimary] = useState<string[]>([...muscles.primary]);
  const [secondary, setSecondary] = useState<string[]>([...muscles.secondary]);
  const [substitutions, setSubstitutions] = useState<string[]>(metadata.substitutions);
  const [foundational, setFoundational] = useState(metadata.foundational);
  const [progression, setProgression] = useState(() =>
    progressionDraft({
      type: metadata.progression,
      increment: metadata.progressionIncrement,
      repsLow: metadata.repsLow,
      repsHigh: metadata.repsHigh,
    }),
  );
  const [demoUrl, setDemoUrl] = useState(metadata.demoUrl ?? '');
  const { busy: saving, run } = useSingleFlight();
  const [error, setError] = useState<string | null>(null);
  // The API refused the save over the link typed, so the field is marked until it changes (#2565).
  const [linkRefused, setLinkRefused] = useState(false);

  const { source } = muscleSource(primary, secondary, defaultMuscles);
  const substitutionOptions = useMemo(() => CATALOG.filter((o) => !substitutions.includes(o.value)), [substitutions]);

  async function save() {
    const patch = liftMetadataPatch(
      { primary, secondary, substitutions, foundational, progression, demoUrl },
      defaultMuscles,
      metadata.demoUrl ?? null,
    );
    if ('error' in patch) {
      // Not about the link, so it shows as the form's alert.
      setLinkRefused(false);
      setError(patch.error);
      return;
    }
    // One save at a time, so a quick double tap sends one request (#3306).
    await run(async () => {
      setError(null);
      setLinkRefused(false);
      try {
        await client.patchLiftMetadata(metadata.lift, patch.body);
        // After the lift's own save, so a refused one loses no stored link. A failure here shows the
        // error, and saving again repeats both steps.
        if (patch.linkChanged) {
          await Promise.all(otherLinks.map((lift) => client.patchLiftMetadata(lift, { demoUrl: null })));
        }
        onSaved(view.name);
      } catch (err) {
        console.warn('[lift editor] save failed', err);
        // A 400 says what to fix, such as a how-to link that isn't https (#2293).
        const refused = err instanceof ApiClientError && err.status === 400;
        setError(refused ? err.message : 'Failed to save. Please try again.');
        // The link is the one field typed freely that the form doesn't check, so a 400 to a save
        // that changed it is taken as about the link.
        setLinkRefused(refused && patch.linkChanged && patch.link !== null);
      }
    });
  }

  function reset() {
    setPrimary([...(defaultMuscles?.primary ?? [])]);
    setSecondary([...(defaultMuscles?.secondary ?? [])]);
    setSubstitutions([]);
    setFoundational(false);
    setProgression(EMPTY_PROGRESSION_DRAFT);
    setDemoUrl('');
    setLinkRefused(false);
    setError(null);
  }

  return (
    <View style={styles.page}>
      <Text accessibilityRole="header" style={styles.title}>
        {view.name}
      </Text>

      <MuscleChips
        title="Primary Muscles"
        otherTitle="Secondary Muscles"
        value={primary}
        other={secondary}
        onChange={setPrimary}
        disabled={saving}
        styles={styles}
      />
      <MuscleChips
        title="Secondary Muscles (count ½)"
        otherTitle="Primary Muscles"
        value={secondary}
        other={primary}
        onChange={setSecondary}
        disabled={saving}
        styles={styles}
      />
      <Text style={styles.hint}>A muscle is in one list at a time. To move one, turn it off in the other list.</Text>
      <Text accessibilityLiveRegion="polite" style={styles.hint}>
        Source: {source}
      </Text>

      <SectionHeading title="Substitutions" />
      {substitutions.length === 0 ? <Text style={styles.hint}>None.</Text> : null}
      {substitutions.map((name) => (
        <View key={name} style={styles.chosenRow}>
          <Text style={styles.value}>{name}</Text>
          <Button
            label="Remove"
            accessibilityLabel={`Remove ${name}`}
            variant="secondary"
            disabled={saving}
            onPress={() => setSubstitutions((list) => list.filter((s) => s !== name))}
          />
        </View>
      ))}
      <LiftSearch
        label="Add a substitution"
        options={substitutionOptions}
        value=""
        fallbackName=""
        matchSpellings
        disabled={saving}
        onChange={(lift) => {
          if (lift !== '') setSubstitutions((list) => (list.includes(lift) ? list : [...list, lift]));
        }}
      />
      <Text style={styles.hint}>
        Used when your saved equipment can’t do this lift: workouts with nothing logged yet plan the first one here that
        you can do, in every program.
      </Text>

      {/* The whole row is the switch, label included: the native switch alone is under 48 dp. */}
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel="Foundational lift"
        accessibilityState={{ checked: foundational, disabled: saving }}
        disabled={saving}
        onPress={() => setFoundational((f) => !f)}
        style={styles.switchRow}
      >
        <Text style={styles.value}>Foundational lift</Text>
        <Switch
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          value={foundational}
          disabled={saving}
          onValueChange={setFoundational}
          trackColor={{ true: theme.colorAccent, false: theme.colorBorderStrong }}
        />
      </Pressable>

      <ProgressionFields
        label="Progression"
        unsetLabel="Use my default progression"
        value={progression}
        onChange={setProgression}
        disabled={saving}
        incrementWithoutType
      />
      <Text style={styles.hint}>
        How this lift’s training max moves. A program row that sets its own progression still wins inside that program;
        every built-in program does. The increment applies outside a program, even when the lift follows your default.
      </Text>

      <TextField
        label="Your how-to video link (optional)"
        value={demoUrl}
        onChangeText={(typed) => {
          setDemoUrl(typed);
          // The refusal was about the link typed before, so editing it clears the message too.
          if (linkRefused) setError(null);
          setLinkRefused(false);
        }}
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="https://"
        editable={!saving}
        error={linkRefused ? error : null}
      />
      <Text style={styles.hint}>
        Shown as this lift’s How to link in your workouts, in place of the app’s own video or YouTube search. It opens in
        your browser and must use https://. Leave it blank to go back to the app’s own.
      </Text>

      {error !== null && !linkRefused ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Button label={saving ? 'Saving…' : 'Save Changes'} disabled={saving} onPress={() => void save()} />
        {/* Says what it resets to: a tester couldn't tell it from "undo my edits" (usability test). */}
        <Button label="Reset to defaults" variant="secondary" disabled={saving} onPress={reset} />
      </View>

      {/* Each modification saves on its own, apart from Save Changes above. */}
      <LiftModifications program={view.program} lift={metadata.lift} liftName={view.name} />
    </View>
  );
}

type Styles = ReturnType<typeof makeStyles>;

/**
 * One muscle list: a chip for every muscle, on when chosen, and any chosen muscle outside the list
 * (a legacy free-text tag), which can be turned off. A muscle the other list has taken shows
 * disabled, saying so, rather than missing: the chips then don't move as muscles change lists, and
 * a lifter sees where a muscle went (usability test). A muscle is never in both lists: the
 * resolver drops a secondary one that is also primary, and the web's picker leaves it out.
 */
function MuscleChips({
  title,
  otherTitle,
  value,
  other,
  onChange,
  disabled,
  styles,
}: {
  title: string;
  otherTitle: string;
  value: readonly string[];
  other: readonly string[];
  onChange: (next: string[]) => void;
  disabled: boolean;
  styles: Styles;
}) {
  const chosen = new Set(value.map((m) => m.toLowerCase()));
  const taken = new Set(other.map((m) => m.toLowerCase()));
  const known = new Set<string>(MUSCLE_GROUPS.map((m) => m.toLowerCase()));
  const shown = [...MUSCLE_GROUPS, ...value.filter((m) => !known.has(m.toLowerCase()))];
  const toggle = (muscle: string) =>
    onChange(
      chosen.has(muscle.toLowerCase())
        ? value.filter((m) => m.toLowerCase() !== muscle.toLowerCase())
        : [...value, muscle],
    );
  return (
    <>
      <SectionHeading title={title} />
      <View accessibilityLabel={title} style={styles.chips}>
        {shown.map((muscle) => {
          const elsewhere = taken.has(muscle.toLowerCase());
          return (
            <Chip
              key={muscle}
              label={muscle}
              accessibilityLabel={`${title}: ${muscle}${elsewhere ? `, in ${otherTitle}` : ''}`}
              on={chosen.has(muscle.toLowerCase())}
              disabled={disabled || elsewhere}
              onPress={() => toggle(muscle)}
            />
          );
        })}
      </View>
    </>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    page: { gap: 12, alignSelf: 'stretch' },
    title: { fontSize: 22, fontWeight: '700', color: theme.colorText },
    value: { flex: 1, fontSize: 16, fontWeight: '600', color: theme.colorText },
    hint: { fontSize: 14, color: theme.colorTextMuted },
    error: { fontSize: 14, color: theme.colorErrorText },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chosenRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    switchRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12 },
    actions: { gap: 8 },
  });
}
