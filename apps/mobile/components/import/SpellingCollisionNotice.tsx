import type { LiftClassification } from '@lifting-logbook/types';
import { LIFT_CLASSIFICATIONS, collisionMessage, type CollisionKind, type CollisionRow } from '@lifting-logbook/view-models/import';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Chip } from '../Chip';
import { TextField } from '../TextField';
import { Hint, Note, NoteText } from './parts';

function KeepRowForm({ row, onKeep }: { row: CollisionRow; onKeep: (name: string, classification: LiftClassification) => Promise<string | null> }) {
  const { theme } = useTheme();
  // The spelling itself is taken: a row collides because the app already knows that name.
  const [name, setName] = useState(`${row.spelling} (custom)`);
  const [classification, setClassification] = useState<LiftClassification | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function keep() {
    if (!classification || name.trim() === '') return;
    setCreating(true);
    setError(null);
    setError(await onKeep(name.trim(), classification));
    setCreating(false);
  }

  return (
    <View style={{ gap: 8 }}>
      <Hint>{`Keep ${row.spelling} (${row.value}${row.date ? `, ${row.date}` : ''}) as a custom lift`}</Hint>
      <TextField label={`Custom lift name for ${row.spelling}`} value={name} onChangeText={setName} editable={!creating} autoCorrect={false} />
      <View accessibilityRole="radiogroup" accessibilityLabel={`Kind of lift for ${row.spelling}`} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {LIFT_CLASSIFICATIONS.map((c) => (
          <Chip key={c.value} role="radio" label={c.label} on={classification === c.value} onPress={() => !creating && setClassification(c.value)} />
        ))}
      </View>
      <Button
        label={creating ? 'Creating…' : 'Keep'}
        accessibilityLabel={`Keep ${row.spelling} as a custom lift`}
        disabled={!classification || name.trim() === '' || creating}
        onPress={() => void keep()}
      />
      {error ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{ fontSize: 14, color: theme.colorErrorText }}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * Warns that rows of a training-max or strength-goal file spell one lift differently, so only one
 * of them is stored, and lets the lifter keep any of them as a custom lift instead (#1135, #1169).
 * The web's notice, with the same wording from view-models.
 */
export function SpellingCollisionNotice<R extends CollisionRow>({
  kind,
  label,
  rows,
  onKeep,
}: {
  kind: CollisionKind;
  label: string;
  rows: readonly R[];
  onKeep: (row: R, name: string, classification: LiftClassification) => Promise<string | null>;
}) {
  if (rows.length < 2) return null;
  return (
    <Note tone="warn" testID="import-spelling-collision">
      <NoteText tone="warn">{collisionMessage(kind, label, rows)}</NoteText>
      {rows.map((row) => (
        <KeepRowForm key={row.spelling} row={row} onKeep={(name, classification) => onKeep(row, name, classification)} />
      ))}
    </Note>
  );
}
