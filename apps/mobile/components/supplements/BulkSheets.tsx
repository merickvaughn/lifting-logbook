import { isWorkoutSlot, localToday } from '@lifting-logbook/core';
import type { SupplementSlot } from '@lifting-logbook/types';
import { SUPPLEMENT_TEXT_MAX } from '@lifting-logbook/types/values';
import {
  anchorFirst,
  combinedText,
  combineFailedText,
  combineHeading,
  combinePlan,
  listNames,
  MOVE_FAILED,
  movedText,
  moveRequest,
  moveSlots,
  moveTitle,
  rowSlots,
  SLOT_OPTION_LABEL,
  slotTimes,
  type RowModel,
  type Stack,
} from '@lifting-logbook/view-models/supplements';
import { useRef, useState, type ReactNode } from 'react';
import { Modal, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useApiClient } from '../../api';
import { logSupplementError } from '../../lib/logSupplementError';
import { supplementsChanged } from '../../lib/supplementsChanged';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { ChoiceSheet } from '../ChoiceSheet';
import { Chip } from '../Chip';
import { Screen } from '../Screen';
import { TextField } from '../TextField';

type Props = {
  stack: Stack;
  /** The ticked rows. */
  rows: RowModel[];
  /** Cancel or Android's Back: the selection is kept. */
  onCancel: () => void;
  /** A write went through; `done` says what it did. The list clears the selection. */
  onDone: (done: string) => void;
};

/**
 * Edit stack's Move and Combine on a phone (#3306), the web's bulk dialogs: a full screen over the
 * list, with a title and the line under it, then the dialog's fields and its two buttons. While a
 * write runs, Back doesn't close it, so the list can't lose track of the write.
 */
function BulkSheet({ testID, title, subtitle, busy, onCancel, children }: {
  testID: string;
  title: string;
  subtitle: string;
  busy: boolean;
  onCancel: () => void;
  children: ReactNode;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible animationType="slide" onRequestClose={() => !busy && onCancel()}>
      <View style={{ flex: 1, backgroundColor: theme.colorBg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
        <Screen align="start" testID={testID}>
          <View accessibilityViewIsModal style={{ gap: 16 }}>
            <View style={{ gap: 4 }}>
              <Text accessibilityRole="header" style={{ fontSize: 22, fontWeight: '700', color: theme.colorTextHeading }}>
                {title}
              </Text>
              <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{subtitle}</Text>
            </View>
            {children}
          </View>
        </Screen>
      </View>
    </Modal>
  );
}

function ErrorText({ text }: { text: string | undefined }) {
  const { theme } = useTheme();
  return text === undefined ? null : (
      <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
        {text}
      </Text>
    );
}

/** `Move to…`: only the ticked rows' doses move, to the slot and day types chosen here. */
export function MoveSheet({ stack, rows, onCancel, onDone }: Props) {
  const { theme } = useTheme();
  const client = useApiClient();
  const slots = moveSlots(stack);
  const fromSlots = rowSlots(rows, slots);
  const [slot, setSlot] = useState<SupplementSlot>(fromSlots[0] ?? 'pm');
  const [dayTypes, setDayTypes] = useState<string[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  // `busy` disables the buttons only from the next render; this stops a second quick tap.
  const writing = useRef(false);
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;
  const hint = !isWorkoutSlot(slot) ? 'None ticked = every day.' : dayTypes.length === 0 ? 'Pick at least one.' : undefined;

  async function submit() {
    if (writing.current) return;
    const request = moveRequest(rows, slot, dayTypes);
    if ('error' in request) return setError(request.error);
    writing.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await client.moveSupplementDoses(request.body, localToday());
      const done = movedText(rows.length);
      supplementsChanged(done);
      onDone(done);
    } catch (err) {
      logSupplementError('bulkMove', err, { rows: rows.length, to: slot });
      setError(MOVE_FAILED);
      setBusy(false);
    } finally {
      writing.current = false;
    }
  }

  return (
    <BulkSheet
      testID="supplements-move"
      title={moveTitle(rows.length)}
      subtitle="Each selected row is one time an item is taken; only those times move."
      busy={busy}
      onCancel={onCancel}
    >
      <ChoiceSheet
        label="Slot"
        options={slots.map((s) => ({ value: s, label: SLOT_OPTION_LABEL[s] }))}
        value={slot}
        onChange={(v) => setSlot(slots.find((s) => s === v) ?? slot)}
      />
      {fromSlots.length > 1 ?
        <Text style={muted}>These rows are in different slots. Slot shows the first row’s: choose where they should all go.</Text>
      : null}
      {stack.dayTypes.length > 0 ?
        <View style={{ gap: 4 }}>
          <Text style={{ fontSize: 14, fontWeight: '600', color: theme.colorText }}>Day types</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {stack.dayTypes.map((t) => {
              const on = dayTypes.includes(t.id);
              return (
                <Chip key={t.id} label={t.name} on={on} onPress={() => setDayTypes(on ? dayTypes.filter((x) => x !== t.id) : [...dayTypes, t.id])} />
              );
            })}
          </View>
          {hint === undefined ? null : <Text style={muted}>{hint}</Text>}
        </View>
      : <Text style={muted}>Add day types on the web to move items into a workout slot.</Text>}
      <ErrorText text={error} />
      <Button label="Move" disabled={busy} onPress={() => void submit()} />
      <Button label="Cancel" variant="secondary" disabled={busy} onPress={onCancel} />
    </BulkSheet>
  );
}

/**
 * `Combine into mix…`: a new mix of the ticked items, named here and taking one item's doses and
 * place; or, with a mix among them (or one item and a mix on the list to join), the others join it.
 */
export function CombineSheet({ stack, rows, onCancel, onDone }: Props) {
  const { theme } = useTheme();
  const client = useApiClient();
  const [pickedId, setPickedId] = useState<string | undefined>();
  const plan = combinePlan(stack, rows, pickedId);
  const { mode, items, lone, mixes, target, merged } = plan;
  const [name, setName] = useState('');
  // A new mix takes the doses and place of the item chosen here, the first until the lifter picks another.
  const [anchorId, setAnchorId] = useState<string | undefined>();
  const anchor = items.find((i) => i.id === anchorId) ?? items[0];
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const text = { fontSize: 16, color: theme.colorText } as const;
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;
  const { title, subtitle } = combineHeading(plan);

  async function submit() {
    if (writing.current || mode === 'pick' || mode === 'needSecond') return;
    if (mode === 'create' && name.trim() === '') return setError('Give the mix a name.');
    writing.current = true;
    setBusy(true);
    setError(undefined);
    try {
      if (mode === 'add' && target) await client.addToSupplementMix(target.id, plan.joining.map((i) => i.id), localToday());
      // The chosen item first: the mix takes its doses and place.
      else await client.createSupplementMix(name.trim(), anchorFirst(items, anchor).map((i) => i.id), localToday());
      const done = combinedText(plan);
      supplementsChanged(done);
      onDone(done);
    } catch (err) {
      logSupplementError('combine', err, { items: items.length, toMix: mode === 'add' ? 1 : 0 });
      // A lost response can hide a write that went through, so show the stack as it is now.
      supplementsChanged();
      setError(combineFailedText(plan, 'list'));
      setBusy(false);
    } finally {
      writing.current = false;
    }
  }

  const radio = (key: string, label: string, on: boolean, onPress: () => void) => (
    <Chip key={key} label={label} role="radio" on={on} onPress={onPress} />
  );

  return (
    <BulkSheet testID="supplements-combine" title={title} subtitle={subtitle} busy={busy} onCancel={onCancel}>
      {mixes.length > 1 ?
        <View style={{ gap: 4 }}>
          <Text style={{ fontSize: 14, fontWeight: '600', color: theme.colorText }}>Add {lone?.name} to</Text>
          <View accessibilityRole="radiogroup" style={{ gap: 8 }}>
            {mixes.map((m) => radio(m.id, m.name, m.id === pickedId, () => setPickedId(m.id)))}
          </View>
        </View>
      : null}
      {mixes.length > 0 ? <Text style={muted}>To start a new mix instead, tick a second item.</Text> : null}
      {mode === 'add' && target ?
        <>
          {merged.length > 0 ?
            <Text style={text}>
              {listNames(merged.map((i) => i.name))} {merged.length === 1 ? 'is a mix' : 'are mixes'} too: {merged.length === 1 ? 'its' : 'their'} parts
              move into {target.name}, and {merged.length === 1 ? 'it goes' : 'they go'}.
            </Text>
          : null}
          <Text style={muted}>
            {target.name} keeps its name, doses and place, so what joins it is taken on {target.name}’s schedule. Open it and choose Split to get
            every part back as a separate item, with its own dose and time.
          </Text>
        </>
      : null}
      {mode === 'needSecond' ?
        <Text style={text}>
          Tick a second item to combine with {items[0]?.name}.{' '}
          {target ? 'To add to this mix, tick the items to add with it.' : 'There’s no mix on the list to add it to yet.'}
        </Text>
      : null}
      {mode === 'create' ?
        <>
          <TextField label="Mix name" value={name} onChangeText={setName} maxLength={SUPPLEMENT_TEXT_MAX.name} placeholder="e.g. All-day broth" />
          <View style={{ gap: 4 }}>
            <Text style={{ fontSize: 14, fontWeight: '600', color: theme.colorText }}>Takes the doses and times of</Text>
            <View accessibilityRole="radiogroup" style={{ gap: 8 }}>
              {items.map((i) => radio(i.id, `${i.name} — ${slotTimes(i)}`, i === anchor, () => setAnchorId(i.id)))}
            </View>
          </View>
          <Text style={muted}>
            The mix takes the doses and times of {anchor?.name}, the first listed unless you choose another. Open the mix and choose Split to get
            them back as separate items.
          </Text>
        </>
      : null}
      <ErrorText text={error} />
      <Button
        label={mode === 'add' ? `Add to ${target?.name}` : mode === 'pick' ? 'Add to mix' : 'Combine'}
        disabled={busy || mode === 'pick' || mode === 'needSecond'}
        onPress={() => void submit()}
      />
      <Button label="Cancel" variant="secondary" disabled={busy} onPress={onCancel} />
    </BulkSheet>
  );
}
