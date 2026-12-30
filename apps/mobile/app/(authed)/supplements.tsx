import { localToday } from '@lifting-logbook/core';
import { buildView, isIsoDay, SLOT_LABEL, type Preset, type RowModel } from '@lifting-logbook/view-models/supplements';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Pressable, Text, View } from 'react-native';

import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { LoadState } from '../../components/LoadState';
import { Screen } from '../../components/Screen';
import { SegmentedControl } from '../../components/SegmentedControl';
import { CombineSheet, MoveSheet } from '../../components/supplements/BulkSheets';
import { TickBox } from '../../components/supplements/CheckRow';
import { SupplementRow } from '../../components/supplements/SupplementRow';
import { useApiClient } from '../../api';
import { logSupplementError } from '../../lib/logSupplementError';
import { onSupplementsChanged, supplementsChanged, takeSupplementsDone } from '../../lib/supplementsChanged';
import type { SupplementsState } from '../../lib/useSupplements';
import { useSupplements } from '../../lib/useSupplements';
import { useOpenWeb } from '../../open-web';
import { useTheme } from '../../theme';

const plural = (n: number) => `${n} item${n === 1 ? '' : 's'}`;

/** A row's identity for a tick: the row, plus the slot and status it showed when ticked. */
const selectionKey = (r: RowModel) => `${r.key}|${r.slot ?? ''}|${r.item.status}`;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * More → Supplements (#3305), as the web page `/supplements` reads: what the lifter takes on the
 * chosen day type, by workout slot and time of day, then what isn't scheduled and what's pending.
 * Tapping an item opens its details; each card's Add button opens the Add form, and Edit stack
 * and History work as on the web (#3306). Day types, export and import are on the web until #3307.
 *
 * `?history=YYYY-MM-DD`, the web's link from a lift or PR, opens History at that day.
 */
export default function SupplementsScreen() {
  const { scheme } = useTheme();
  const state = useSupplements();
  const params = useLocalSearchParams<{ history?: string | string[] }>();
  const historyDate = one(params.history);
  // History opens over the list once it has loaded: a link opened cold reaches here before the
  // navigator can take a push, and Back from History then shows the list ready.
  const loaded = state.status === 'loaded';
  useEffect(() => {
    if (historyDate === undefined || !loaded) return;
    // Dropped from this screen's address, so going back here doesn't open History again.
    router.setParams({ history: undefined });
    if (isIsoDay(historyDate)) router.push({ pathname: '/supplements/history', params: { date: historyDate } });
  }, [historyDate, loaded]);
  const bar = <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />;
  if (state.status === 'loaded') return <StackView stack={state.stack} statusBar={bar} />;
  return (
    <Screen testID="supplements-screen" align="center">
      <LoadState
        status={state.status}
        loadingLabel="Loading your supplements"
        errorMessage="Couldn’t load your supplements. Try again in a moment."
        onRetry={state.reload}
      />
      {bar}
    </Screen>
  );
}

/** A compact button for the selection bar, so its six fit in two lines above the list. */
function BarButton({
  label,
  onPress,
  disabled,
  armed = false,
  accessibilityLabel = label,
}: {
  label: string;
  onPress: () => void;
  disabled: boolean;
  /** Remove after its first tap: drawn in the error color, its label unchanged so a second tap lands on it. */
  armed?: boolean;
  accessibilityLabel?: string;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 48,
        paddingHorizontal: 14,
        justifyContent: 'center',
        borderRadius: 8,
        borderWidth: armed ? 2 : 1,
        borderColor: armed ? theme.colorErrorText : theme.colorBorderStrong,
        backgroundColor: pressed ? theme.colorSurfaceAlt : theme.colorSurface,
      })}
    >
      <Text style={{ fontSize: 14, fontWeight: '600', color: disabled ? theme.colorTextMuted : armed ? theme.colorErrorText : theme.colorText }}>
        {label}
      </Text>
    </Pressable>
  );
}

function StackView({ stack, statusBar }: { stack: Extract<SupplementsState, { status: 'loaded' }>['stack']; statusBar: ReactNode }) {
  const { theme } = useTheme();
  const client = useApiClient();
  const openWeb = useOpenWeb();
  const [dayTypeId, setDayTypeId] = useState(stack.dayTypes[0]?.id ?? '');
  const [pendingOpen, setPendingOpen] = useState(false);
  const view = useMemo(() => buildView(stack, dayTypeId), [stack, dayTypeId]);
  const hasDayTypes = stack.dayTypes.length > 0;
  const noWorkout = !view.dayType.sessionTime && view.workout.count === 0;
  const flagged = view.flaggedCount;
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;

  // What the last save on the phone did, said above the list until the next one (#3306).
  // A list that mounts after the write, as one a save went back to by a link does, takes it then.
  const [done, setDone] = useState<string | undefined>();
  // Taken after mount, not while rendering: a render React throws away would lose the message.
  useEffect(() => {
    const said = takeSupplementsDone();
    if (said !== undefined) setDone(said);
  }, []);
  useEffect(
    () =>
      onSupplementsChanged((said) => {
        if (said === undefined) return;
        takeSupplementsDone();
        setDone(said);
        AccessibilityInfo.announceForAccessibility(said);
      }),
    [],
  );

  // Edit stack (#3306): rows ticked (by `selectionKey`), the open Move or Combine, and the
  // selection a first Remove tap was for.
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [sheet, setSheet] = useState<'move' | 'combine' | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [writeError, setWriteError] = useState<string | undefined>();
  const [writing, setWriting] = useState(false);
  // `writing` disables the buttons only from the next render; this stops a second quick tap.
  const writingNow = useRef(false);

  // Every row on the list, by card, for Select all and for keeping ticks only on rows still shown.
  const { workoutRows, dailyRows, shown } = useMemo(() => {
    const workout = hasDayTypes && (view.dayType.sessionTime || view.workout.count > 0) ? view.workout.slots.flatMap((s) => s.rows) : [];
    const daily = view.daily.slots.flatMap((s) => s.rows);
    return { workoutRows: workout, dailyRows: daily, shown: [...workout, ...daily, ...view.unscheduled, ...view.pending] };
  }, [view, hasDayTypes]);
  // A tick belongs to a row as it was: after a day-type switch, a re-read, Start or an edit, a row
  // that's gone or now shows another slot or status is unticked rather than left selected unseen.
  useEffect(() => {
    const live = new Set(shown.map(selectionKey));
    setSelected((prev) => {
      const next = new Set([...prev].filter((k) => live.has(k)));
      return next.size === prev.size ? prev : next;
    });
  }, [shown]);

  const selectedRows = shown.filter((r) => selected.has(selectionKey(r)));
  const itemIds = [...new Set(selectedRows.map((r) => r.item.id))];
  const removeKey = itemIds.join(',');
  const rowCount = selectedRows.length;
  const clearSelection = () => {
    setSelected(new Set());
    setConfirmRemove(null);
    setWriteError(undefined);
  };
  const toggle = (r: RowModel) => {
    const key = selectionKey(r);
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };

  /**
   * Runs a write; on success the list reads the stack again and says `done`, and `clear` empties
   * the selection (Start keeps it). On failure it logs and keeps the selection as it was.
   */
  async function write(operation: string, context: Record<string, string | number>, run: () => Promise<unknown>, { done, clear = false }: { done: string; clear?: boolean }) {
    if (writingNow.current) return;
    writingNow.current = true;
    setWriting(true);
    setWriteError(undefined);
    try {
      await run();
      if (clear) clearSelection();
      supplementsChanged(done);
    } catch (err) {
      logSupplementError(operation, err, context);
      setWriteError('Couldn’t save that. Your selection is kept; try again.');
    } finally {
      writingNow.current = false;
      setWriting(false);
    }
  }
  const markAll = (status: 'active' | 'pending') =>
    write('bulkStatus', { status, items: itemIds.length }, () => client.setSupplementStatus(itemIds, status, localToday()), {
      done: `Marked ${plural(itemIds.length)} ${status}.`,
      clear: true,
    });
  const removeAll = () => {
    if (confirmRemove !== removeKey) return setConfirmRemove(removeKey);
    setConfirmRemove(null);
    // One write removes them all or none (#1414), so a failure leaves the stack as the list shows it.
    return write('bulkRemove', { items: itemIds.length }, () => client.removeSupplementItems(itemIds, localToday()), {
      done: `Removed ${plural(itemIds.length)}.`,
      clear: true,
    });
  };
  const start = (r: RowModel) =>
    write('start', { itemId: r.item.id }, () => client.setSupplementStatus([r.item.id], 'active', localToday()), { done: `Started ${r.item.name}.` });

  const open = (row: RowModel) =>
    router.push({ pathname: '/supplements/[itemId]', params: { itemId: row.item.id, dayType: view.dayType.id } });
  const add = (preset: Preset, label: string) => (
    <View>
      <Button
        label={label}
        variant="secondary"
        onPress={() => router.push({ pathname: '/supplements/form', params: { kind: 'add', preset, dayType: view.dayType.id } })}
      />
    </View>
  );
  const rows = (list: readonly RowModel[]) =>
    list.map((r) =>
      editing ?
        <SupplementRow
          key={r.key}
          row={r}
          onPress={() => toggle(r)}
          // An item can have a row in several slots, so the label names which one this is.
          select={{
            checked: selected.has(selectionKey(r)),
            label: `Select ${r.item.name}${r.slot && r.item.status === 'active' ? `, ${SLOT_LABEL[r.slot]}` : ''}`,
          }}
          onStart={r.item.status === 'pending' ? () => void start(r) : undefined}
          startDisabled={writing}
        />
      : <SupplementRow key={r.key} row={r} onPress={() => open(r)} />,
    );
  /** A card's Select all in Edit stack (#2309): ticks or clears that card's rows, then says how many are ticked. */
  const selectAll = (card: string, list: readonly RowModel[]) => {
    if (!editing || list.length === 0) return null;
    const keys = list.map(selectionKey);
    const ticked = keys.filter((k) => selected.has(k)).length;
    const all = ticked === keys.length;
    return (
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={`Select all in ${card}`}
        accessibilityState={{ checked: all ? true : ticked > 0 ? 'mixed' : false }}
        onPress={() => {
          const next = new Set(selected);
          for (const k of keys) {
            if (all) next.delete(k);
            else next.add(k);
          }
          setSelected(next);
          AccessibilityInfo.announceForAccessibility(next.size === 0 ? 'Selection cleared' : `${next.size} selected`);
        }}
        style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 }}
      >
        <TickBox checked={all} />
        <Text style={{ fontSize: 14, color: theme.colorText }}>Select all</Text>
      </Pressable>
    );
  };
  const slotHeading = (label: string) => (
    <Text accessibilityRole="header" style={{ fontSize: 14, fontWeight: '700', color: theme.colorTextHeading }}>
      {label}
    </Text>
  );
  const cardHeader = (title: string, count: number, sub?: string, select?: ReactNode) => (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: theme.colorTextHeading }}>
            {title}
          </Text>
          {sub === undefined ? null : <Text style={muted}>{sub}</Text>}
        </View>
        <Text style={muted}>{plural(count)}</Text>
      </View>
      {select}
    </View>
  );
  const empty = (text: string) => <Text style={[muted, { fontStyle: 'italic' }]}>{text}</Text>;
  const pendingShown = (pendingOpen || editing) && view.pending.length > 0;

  // Above the list and outside its scrolling: what the last write did, and in Edit stack the bar
  // of what's ticked, so both are seen wherever the lifter has scrolled to. The text that changes
  // sits above the buttons, so no button moves under the lifter's finger as it changes (#2660).
  const showBar = editing && (rowCount > 0 || writeError !== undefined);
  const top =
    done === undefined && !showBar ? undefined : (
      <View style={{ gap: 8, paddingHorizontal: 24, paddingVertical: 12, borderBottomWidth: 1, borderColor: theme.colorBorder, backgroundColor: theme.colorSurface }}>
        {done === undefined ? null : (
          <Text testID="supplements-done" style={{ fontSize: 16, fontWeight: '600', color: theme.colorSuccessText }}>
            {done}
          </Text>
        )}
        {showBar ?
          <View testID="supplements-selection" style={{ gap: 8 }}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: theme.colorText }}>
              {rowCount === itemIds.length ? `${rowCount} selected` : `${rowCount} rows selected (${plural(itemIds.length)})`}
            </Text>
            {confirmRemove === removeKey && rowCount > 0 ?
              <Text accessibilityLiveRegion="polite" style={{ fontSize: 14, color: theme.colorText }}>
                Tap Remove again to remove {plural(itemIds.length)}.
              </Text>
            : null}
            {writeError === undefined ? null : (
              <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
                {writeError}
              </Text>
            )}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {rowCount > 0 ?
                <>
                  <BarButton label="Move to…" disabled={writing} onPress={() => setSheet('move')} />
                  <BarButton label="Combine into mix…" disabled={writing} onPress={() => setSheet('combine')} />
                  <BarButton label="Mark active" disabled={writing} onPress={() => void markAll('active')} />
                  <BarButton label="Mark pending" disabled={writing} onPress={() => void markAll('pending')} />
                  {/* Remove takes the whole item, every dose, so it counts items, not rows. */}
                  <BarButton
                    label="Remove"
                    armed={confirmRemove === removeKey}
                    accessibilityLabel={confirmRemove === removeKey ? `Tap again to remove ${plural(itemIds.length)}` : 'Remove'}
                    disabled={writing}
                    onPress={() => void removeAll()}
                  />
                </>
              : null}
              <BarButton label="Clear" disabled={writing} onPress={clearSelection} />
            </View>
          </View>
        : null}
      </View>
    );

  const closeSheet = () => setSheet(null);
  const sheetDone = () => {
    setSheet(null);
    clearSelection();
  };

  return (
    <Screen testID="supplements-screen" align="start" top={top}>
      <View style={{ gap: 16 }}>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Button label="History" variant="secondary" onPress={() => router.push('/supplements/history')} />
          </View>
          <View style={{ flex: 1 }}>
            <Button
              label={editing ? 'Done' : 'Edit stack'}
              variant={editing ? 'primary' : 'secondary'}
              onPress={() => {
                setEditing((e) => !e);
                clearSelection();
              }}
            />
          </View>
        </View>
        <Text style={muted}>
          {view.activeCount} active · {flagged} item{flagged === 1 ? ' has' : 's have'} a note worth a look · tap any item for details
        </Text>

        {hasDayTypes ?
          <SegmentedControl
            label="Day type"
            options={stack.dayTypes.map((d) => ({ value: d.id, label: d.name }))}
            value={view.dayType.id}
            onChange={setDayTypeId}
          />
        : null}

        {editing ?
          <View style={{ backgroundColor: theme.colorInfoBg, borderRadius: 8, padding: 12 }}>
            <Text style={{ fontSize: 14, color: theme.colorInfoText }}>
              Editing: tick items to move, combine into a mix, or remove them. <Text style={{ fontWeight: '700' }}>Start</Text> moves a pending
              item into your stack. Tap Done to open an item again.
            </Text>
          </View>
        : null}

        {view.advisoryError !== undefined ?
          <Text style={muted}>Notes worth a look couldn’t be worked out for this day, so none are shown.</Text>
        : null}

        <Card>
          <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: theme.colorTextHeading }}>
            Supplemental protein
          </Text>
          <Text style={{ fontSize: 28, fontWeight: '700', color: theme.colorText }}>
            {view.protein.total} <Text style={muted}>{view.dayType.name.toLowerCase()}</Text>
          </Text>
          <Text style={muted}>
            {[view.protein.contributors, ...view.protein.others, 'free amino acids (citrulline, taurine, glycine) aren’t counted'].join(' · ')}
          </Text>
        </Card>

        <Card testID="supplements-workout">
          {cardHeader(
            hasDayTypes ? `Workout · ${view.dayType.name}` : 'Workout',
            view.workout.count,
            hasDayTypes ? view.workout.sessionLine : undefined,
            selectAll('Workout', workoutRows),
          )}
          {!hasDayTypes ?
            empty('No day types set up yet, so workout doses aren’t shown.')
          : noWorkout ?
            empty('Nothing workout-specific on rest days.')
          : view.workout.slots.map(({ slot, rows: slotRows }) => (
              <View key={slot} style={{ gap: 4 }}>
                {slotHeading(SLOT_LABEL[slot])}
                {slotRows.length === 0 ? empty(`Nothing ${slot}-workout`) : rows(slotRows)}
              </View>
            ))
          }
          {hasDayTypes ? add('workout', '+ Add to this day') : null}
        </Card>

        <Card testID="supplements-daily">
          {cardHeader('Every day', view.daily.count, 'By time of day, regardless of training', selectAll('Every day', dailyRows))}
          {view.daily.slots
            .filter((s) => s.rows.length > 0)
            .map(({ slot, rows: slotRows }) => (
              <View key={slot} style={{ gap: 4 }}>
                {slotHeading(SLOT_LABEL[slot])}
                {rows(slotRows)}
              </View>
            ))}
          {add('daily', '+ Add daily item')}
        </Card>

        {view.unscheduled.length > 0 ?
          <Card testID="supplements-unscheduled">
            {cardHeader('Not scheduled', view.unscheduled.length, 'Active, but no dose applies on any day yet', selectAll('Not scheduled', view.unscheduled))}
            {rows(view.unscheduled)}
          </Card>
        : null}

        <Card testID="supplements-pending">
          {view.pending.length > 0 ?
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: pendingOpen || editing, disabled: editing }}
              // Edit stack keeps Pending open, so the toggle would do nothing.
              disabled={editing}
              onPress={() => setPendingOpen((o) => !o)}
              style={{ minHeight: 48, justifyContent: 'center' }}
            >
              <Text style={{ fontSize: 16, fontWeight: '600', color: theme.colorTextHeading }}>
                <Text importantForAccessibility="no">{pendingOpen || editing ? '▼' : '▶'} </Text>
                Pending · {view.pending.length}
              </Text>
            </Pressable>
          : null}
          {pendingShown ? selectAll('Pending', view.pending) : null}
          {pendingShown ? rows(view.pending) : null}
          {add('pending', '+ Add a pending item')}
        </Card>

        <Card>
          <Text style={{ fontSize: 16, color: theme.colorText }}>Day types, export and import are on the web for now.</Text>
          <View>
            <Button label="Open Supplements on the web" variant="secondary" opensBrowser onPress={() => openWeb('/supplements')} />
          </View>
        </Card>

        <Text style={muted}>Not medical advice.</Text>
      </View>
      {sheet === 'move' ? <MoveSheet stack={stack} rows={selectedRows} onCancel={closeSheet} onDone={sheetDone} /> : null}
      {sheet === 'combine' ? <CombineSheet stack={stack} rows={selectedRows} onCancel={closeSheet} onDone={sheetDone} /> : null}
      {statusBar}
    </Screen>
  );
}
