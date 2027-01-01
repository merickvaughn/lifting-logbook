import { displayWeight, formatWeight } from '@lifting-logbook/core';
import type { BodyWeightResponse, WeightUnit } from '@lifting-logbook/types';
import { bodyWeightError, weighInSave, weighInSavedMessage } from '@lifting-logbook/view-models/measurements';
import { memo, useCallback, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react';
import { AccessibilityInfo, Alert, FlatList, RefreshControl, ScrollView, Text, View, type ListRenderItem } from 'react-native';

import { useApiClient } from '../../api';
import { useScrollToEditedRow } from '../../lib/useScrollToEditedRow';
import type { WeighInsState } from '../../lib/useWeighIns';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { LoadState } from '../LoadState';
import { TextField } from '../TextField';
import { WeightChart } from './WeightChart';

/** The weigh-in being corrected: its date, the weight it was filled with, and what is typed. */
type Editing = { date: string; filled: string; typed: string; error: string | null };
const dateOf = (entry: BodyWeightResponse) => entry.date;
/** The list's padding, under the footer as well as above the header. */
const PAD = 16;

/**
 * History → Measurements on the phone (#3284): the weigh-in chart, then every weigh-in newest
 * first, each with an Edit that corrects its weight and a Delete that asks first, as on the web.
 * Weights show in the lifter's unit, and a corrected one is stored in it. Recording a weigh-in is on
 * Today and Physique (#3001). With weigh-ins listed, a button at the top jumps past them to the
 * footer, the body measurements, which a long list otherwise hides (#3367).
 */
export function WeighInsView({
  header,
  footer,
  footerHeading,
  footerRefreshing,
  unit,
  state,
  onRefresh,
  onSaved,
  onDeleted,
}: {
  /** The History tab's own header: the view picker and the program. */
  header: ReactElement;
  /** What follows the weigh-ins: the body measurement charts (#3353). */
  footer: ReactElement;
  /** The footer's heading: Jump to body measurements moves a screen reader's focus there too. */
  footerHeading?: RefObject<Text | null>;
  /** The footer is reading again, so pull-to-refresh keeps spinning until it has its answer too. */
  footerRefreshing: boolean;
  unit: WeightUnit;
  state: WeighInsState;
  onRefresh: () => void;
  onSaved: (entry: BodyWeightResponse) => void;
  onDeleted: (date: string) => void;
}) {
  const { theme } = useTheme();
  const client = useApiClient();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  /** What the last save or delete did, or why it failed; also for a row scrolled out of view. */
  const [note, setNote] = useState<{ text: string; failed: boolean } | null>(null);
  /** The weigh-in just saved, whose card says so: the note above can be scrolled out of view. */
  const [savedDate, setSavedDate] = useState<string | null>(null);
  const entries = useMemo(() => (state.status === 'loaded' ? state.entries : []), [state]);
  const newestFirst = useMemo(() => entries.slice().reverse(), [entries]);

  const save = useCallback(
    async (e: Editing) => {
      const checked = weighInSave(e.typed, e.filled);
      if (checked.kind === 'invalid') return setEditing({ ...e, error: checked.message });
      // The weight it was filled with: saving that rounded value would replace one stored in the other unit.
      if (checked.kind === 'unchanged') return setEditing(null);
      // The field's return key still submits while Save is disabled: one save at a time.
      if (saving.current) return;
      saving.current = true;
      setBusy(true);
      const message = weighInSavedMessage(entries, e.date, checked.value, unit);
      try {
        await client.recordBodyWeight({ date: e.date, weight: checked.value, unit });
        onSaved({ date: e.date, weight: checked.value, unit });
        setEditing(null);
        setNote({ text: message, failed: false });
        setSavedDate(e.date);
      } catch (err) {
        console.warn('[history] recordBodyWeight failed', { date: e.date }, err);
        setEditing({ ...e, error: bodyWeightError(err, 'Saving the weigh-in failed. Try again in a moment.') });
      } finally {
        saving.current = false;
        setBusy(false);
      }
    },
    [client, entries, onSaved, unit],
  );

  const remove = useCallback(
    (entry: BodyWeightResponse) => {
      Alert.alert(`Delete the weigh-in of ${entry.date}?`, `${formatWeight(entry.weight, entry.unit, unit)}. This can’t be undone.`, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            setBusy(true);
            client.deleteBodyWeight(entry.date).then(
              () => {
                setBusy(false);
                onDeleted(entry.date);
                setEditing((e) => (e?.date === entry.date ? null : e));
                setNote({ text: `Deleted the weigh-in of ${entry.date}.`, failed: false });
                setSavedDate(null);
              },
              (err: unknown) => {
                setBusy(false);
                console.warn('[history] deleteBodyWeight failed', { date: entry.date }, err);
                setNote({ text: bodyWeightError(err, 'Deleting the weigh-in failed. Try again in a moment.'), failed: true });
              },
            );
          },
        },
      ]);
    },
    [client, onDeleted, unit],
  );

  const startEdit = useCallback(
    (entry: BodyWeightResponse) => {
      const filled = String(displayWeight(entry.weight, entry.unit, unit));
      setNote(null);
      setSavedDate(null);
      setEditing({ date: entry.date, filled, typed: filled, error: null });
    },
    [unit],
  );

  // As in Lift History (#3267): the weigh-in being edited comes to the top when the keyboard opens.
  const { listRef, onScrollToIndexFailed } = useScrollToEditedRow(newestFirst, editing?.date, dateOf);

  // The footer is the list's last item, so it starts its own height (and the padding) above the end.
  const contentHeight = useRef(0);
  const footerHeight = useRef(0);
  const jumpToFooter = useCallback(() => {
    if (contentHeight.current === 0 || footerHeight.current === 0) listRef.current?.scrollToEnd({ animated: true });
    else listRef.current?.scrollToOffset({ offset: Math.max(0, contentHeight.current - PAD - footerHeight.current), animated: true });
    // Scrolling alone leaves a screen reader on the button, at the top: take it to the section too.
    const heading = footerHeading?.current;
    if (heading) AccessibilityInfo.sendAccessibilityEvent(heading, 'focus');
  }, [listRef, footerHeading]);

  const renderItem = useCallback<ListRenderItem<BodyWeightResponse>>(
    ({ item }) => (
      <WeighInRow
        entry={item}
        unit={unit}
        editing={editing?.date === item.date ? editing : null}
        busy={busy}
        saved={savedDate === item.date}
        onEdit={startEdit}
        onDelete={remove}
        onChange={setEditing}
        onSave={save}
      />
    ),
    [unit, editing, busy, savedDate, startEdit, remove, save],
  );

  if (state.status !== 'loaded') {
    // Scrolls, since the measurement charts below can run past the screen.
    return (
      <ScrollView contentContainerStyle={{ padding: PAD, gap: 16 }}>
        {header}
        <LoadState
          status={state.status}
          loadingLabel="Loading your weigh-ins"
          errorMessage="Your weigh-ins couldn’t be loaded. Check your connection and try again."
          onRetry={onRefresh}
        />
        {footer}
      </ScrollView>
    );
  }

  const listHeader = (
    <View style={{ gap: 12, marginBottom: 12 }}>
      {header}
      {entries.length > 0 ? <Button label="Jump to body measurements" variant="secondary" onPress={jumpToFooter} /> : null}
      {state.failed ? (
        <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorWarnText }}>
          Couldn’t refresh your weigh-ins, so this is what was loaded before. Pull down to try again.
        </Text>
      ) : null}
      <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: theme.colorTextHeading }}>
        Body weight
      </Text>
      {entries.length >= 2 ? <WeightChart entries={entries} unit={unit} /> : null}
      {entries.length === 1 ? (
        <Text style={{ fontSize: 14, color: theme.colorText }}>The chart starts once there are two weigh-ins.</Text>
      ) : null}
      <View accessibilityLiveRegion="polite">
        {note ? <Text style={{ fontSize: 14, color: note.failed ? theme.colorErrorText : theme.colorText }}>{note.text}</Text> : null}
      </View>
    </View>
  );

  return (
    <FlatList
      ref={listRef}
      onScrollToIndexFailed={onScrollToIndexFailed}
      data={newestFirst}
      keyExtractor={(e) => e.date}
      ListHeaderComponent={listHeader}
      ListFooterComponent={
        <View testID="weigh-ins-footer" onLayout={(e) => (footerHeight.current = e.nativeEvent.layout.height)}>
          {footer}
        </View>
      }
      onContentSizeChange={(_, height) => (contentHeight.current = height)}
      ListEmptyComponent={
        <Text style={{ fontSize: 16, color: theme.colorText }}>No weigh-ins yet. Record one on Today or Physique.</Text>
      }
      contentContainerStyle={{ padding: PAD, gap: 12 }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={<RefreshControl refreshing={state.refreshing || footerRefreshing} onRefresh={onRefresh} colors={[theme.colorAccent]} />}
      renderItem={renderItem}
    />
  );
}

const WeighInRow = memo(function WeighInRow({
  entry,
  unit,
  editing,
  saved,
  busy,
  onEdit,
  onDelete,
  onChange,
  onSave,
}: {
  entry: BodyWeightResponse;
  unit: WeightUnit;
  editing: Editing | null;
  /** Just saved: the card says so. */
  saved: boolean;
  busy: boolean;
  onEdit: (entry: BodyWeightResponse) => void;
  onDelete: (entry: BodyWeightResponse) => void;
  onChange: (editing: Editing | null) => void;
  onSave: (editing: Editing) => void;
}) {
  const { theme } = useTheme();
  const weight = formatWeight(entry.weight, entry.unit, unit);
  return (
    <Card>
      <View testID={`weigh-in-${entry.date}`} style={{ gap: 8 }}>
        <Text style={{ fontSize: 16, fontWeight: '600', color: theme.colorText }}>{entry.date}</Text>
        {editing ? (
          <>
            <TextField
              label={`Weight (${unit})`}
              value={editing.typed}
              onChangeText={(typed) => onChange({ ...editing, typed, error: null })}
              keyboardType="decimal-pad"
              autoFocus
              error={editing.error}
              onSubmitEditing={() => onSave(editing)}
            />
            <Button label={busy ? 'Saving…' : 'Save'} disabled={busy} onPress={() => onSave(editing)} />
            <Button label="Cancel" variant="secondary" disabled={busy} onPress={() => onChange(null)} />
          </>
        ) : (
          <>
            <Text style={{ fontSize: 16, color: theme.colorText }}>{weight}</Text>
            {saved ? <Text style={{ fontSize: 14, color: theme.colorText }}>Saved.</Text> : null}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Button
                  label="Edit"
                  variant="secondary"
                  disabled={busy}
                  accessibilityLabel={`Edit the weigh-in of ${entry.date}`}
                  onPress={() => onEdit(entry)}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Button
                  label="Delete"
                  variant="secondary"
                  disabled={busy}
                  accessibilityLabel={`Delete the weigh-in of ${entry.date}`}
                  onPress={() => onDelete(entry)}
                />
              </View>
            </View>
          </>
        )}
      </View>
    </Card>
  );
});
