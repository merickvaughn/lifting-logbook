import { buildView, SLOT_LABEL, type Preset, type RowModel } from '@lifting-logbook/view-models/supplements';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Pressable, Text, View } from 'react-native';

import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CompactButton } from '../../components/CompactButton';
import { LoadState } from '../../components/LoadState';
import { Screen } from '../../components/Screen';
import { SegmentedControl } from '../../components/SegmentedControl';
import { SupplementRow } from '../../components/supplements/SupplementRow';
import { onSupplementsChanged, takeSupplementsDone } from '../../lib/supplementsChanged';
import type { SupplementsState } from '../../lib/useSupplements';
import { useSupplements } from '../../lib/useSupplements';
import { useOpenWeb } from '../../open-web';
import { useTheme } from '../../theme';

const plural = (n: number) => `${n} item${n === 1 ? '' : 's'}`;

/**
 * More → Supplements (#3305), as the web page `/supplements` reads: what the lifter takes on the
 * chosen day type, by workout slot and time of day, then what isn't scheduled and what's pending.
 * Tapping an item opens its details; each card's Add button opens the Add form (#3306). Edit days,
 * Import and Export open their screens (#3307). Edit stack and history are on the web until the
 * next piece of #3200 brings them.
 */
export default function SupplementsScreen() {
  const { scheme } = useTheme();
  const state = useSupplements();
  return (
    <Screen testID="supplements-screen" align={state.status === 'loaded' ? 'start' : 'center'}>
      {state.status === 'loaded' ?
        <StackView stack={state.stack} />
      : <LoadState
          status={state.status}
          loadingLabel="Loading your supplements"
          errorMessage="Couldn’t load your supplements. Try again in a moment."
          onRetry={state.reload}
        />
      }
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function StackView({ stack }: { stack: Extract<SupplementsState, { status: 'loaded' }>['stack'] }) {
  const { theme } = useTheme();
  const openWeb = useOpenWeb();
  const [dayTypeId, setDayTypeId] = useState(stack.dayTypes[0]?.id ?? '');
  const [pendingOpen, setPendingOpen] = useState(false);
  const view = useMemo(() => buildView(stack, dayTypeId), [stack, dayTypeId]);
  const hasDayTypes = stack.dayTypes.length > 0;
  const noWorkout = !view.dayType.sessionTime && view.workout.count === 0;
  const flagged = view.flaggedCount;
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;

  // What the last save on the phone did, said under the summary until the next one (#3306).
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
  const rows = (list: readonly RowModel[]) => list.map((r) => <SupplementRow key={r.key} row={r} onPress={() => open(r)} />);
  const slotHeading = (label: string) => (
    <Text accessibilityRole="header" style={{ fontSize: 14, fontWeight: '700', color: theme.colorTextHeading }}>
      {label}
    </Text>
  );
  const cardHeader = (title: string, count: number, sub?: string) => (
    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: theme.colorTextHeading }}>
          {title}
        </Text>
        {sub === undefined ? null : <Text style={muted}>{sub}</Text>}
      </View>
      <Text style={muted}>{plural(count)}</Text>
    </View>
  );
  const empty = (text: string) => <Text style={[muted, { fontStyle: 'italic' }]}>{text}</Text>;

  return (
    <View style={{ gap: 16 }}>
      <Text style={muted}>
        {view.activeCount} active · {flagged} item{flagged === 1 ? ' has' : 's have'} a note worth a look · tap any item for details
      </Text>
      {done === undefined ? null : (
        <Text testID="supplements-done" style={{ fontSize: 16, fontWeight: '600', color: theme.colorSuccessText }}>
          {done}
        </Text>
      )}

      {hasDayTypes ?
        <SegmentedControl
          label="Day type"
          options={stack.dayTypes.map((d) => ({ value: d.id, label: d.name }))}
          value={view.dayType.id}
          onChange={setDayTypeId}
        />
      : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <CompactButton label="Edit days" onPress={() => router.push('/supplements/days')} />
        <CompactButton label="Import" onPress={() => router.push('/supplements/import')} />
        <CompactButton label="Export" onPress={() => router.push('/supplements/export')} />
      </View>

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
        {cardHeader(hasDayTypes ? `Workout · ${view.dayType.name}` : 'Workout', view.workout.count, hasDayTypes ? view.workout.sessionLine : undefined)}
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
        {cardHeader('Every day', view.daily.count, 'By time of day, regardless of training')}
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
          {cardHeader('Not scheduled', view.unscheduled.length, 'Active, but no dose applies on any day yet')}
          {rows(view.unscheduled)}
        </Card>
      : null}

      <Card testID="supplements-pending">
        {view.pending.length > 0 ?
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: pendingOpen }}
            onPress={() => setPendingOpen((o) => !o)}
            style={{ minHeight: 48, justifyContent: 'center' }}
          >
            <Text style={{ fontSize: 16, fontWeight: '600', color: theme.colorTextHeading }}>
              <Text importantForAccessibility="no">{pendingOpen ? '▼' : '▶'} </Text>
              Pending · {view.pending.length}
            </Text>
          </Pressable>
        : null}
        {view.pending.length > 0 && pendingOpen ? rows(view.pending) : null}
        {add('pending', '+ Add a pending item')}
      </Card>

      <Card>
        <Text style={{ fontSize: 16, color: theme.colorText }}>
          Editing several items at once and history are on the web for now.
        </Text>
        <View>
          <Button label="Open Supplements on the web" variant="secondary" opensBrowser onPress={() => openWeb('/supplements')} />
        </View>
      </Card>

      <Text style={muted}>Not medical advice.</Text>
    </View>
  );
}
