import { buildView, SLOT_LABEL, type RowModel } from '@lifting-logbook/view-models/supplements';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { LoadState } from '../../components/LoadState';
import { Screen } from '../../components/Screen';
import { SegmentedControl } from '../../components/SegmentedControl';
import { SupplementRow } from '../../components/supplements/SupplementRow';
import type { SupplementsState } from '../../lib/useSupplements';
import { useSupplements } from '../../lib/useSupplements';
import { useOpenWeb } from '../../open-web';
import { useTheme } from '../../theme';

const plural = (n: number) => `${n} item${n === 1 ? '' : 's'}`;

/**
 * More → Supplements (#3305), as the web page `/supplements` reads: what the lifter takes on the
 * chosen day type, by workout slot and time of day, then what isn't scheduled and what's pending.
 * Tapping an item opens its details. Changing the stack is on the web until the next pieces of
 * #3200 bring it here.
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

  const open = (row: RowModel) =>
    router.push({ pathname: '/supplements/[itemId]', params: { itemId: row.item.id, dayType: view.dayType.id } });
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

      {hasDayTypes ?
        <SegmentedControl
          label="Day type"
          options={stack.dayTypes.map((d) => ({ value: d.id, label: d.name }))}
          value={view.dayType.id}
          onChange={setDayTypeId}
        />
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
      </Card>

      {view.unscheduled.length > 0 ?
        <Card testID="supplements-unscheduled">
          {cardHeader('Not scheduled', view.unscheduled.length, 'Active, but no dose applies on any day yet')}
          {rows(view.unscheduled)}
        </Card>
      : null}

      {view.pending.length > 0 ?
        <Card testID="supplements-pending">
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
          {pendingOpen ? rows(view.pending) : null}
        </Card>
      : null}

      <Card>
        <Text style={{ fontSize: 16, color: theme.colorText }}>
          Editing your stack, adding items, day types, history, export and import are on the web for now.
        </Text>
        <View>
          <Button label="Open Supplements on the web" variant="secondary" opensBrowser onPress={() => openWeb('/supplements')} />
        </View>
      </Card>

      <Text style={muted}>Not medical advice.</Text>
    </View>
  );
}
