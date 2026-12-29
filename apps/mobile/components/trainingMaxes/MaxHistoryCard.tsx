import { formatWeight, storedIdListing } from '@lifting-logbook/core';
import type { TrainingMaxHistoryEntryResponse, WeightUnit } from '@lifting-logbook/types';
import {
  filterMaxHistory,
  MAX_HISTORY_EMPTY,
  MAX_HISTORY_FILTERS,
  maxHistoryByMonth,
  maxHistoryLifts,
  maxHistoryMarkError,
  maxHistorySource,
  type MaxHistoryFilter,
} from '@lifting-logbook/view-models/trainingMaxes';
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { useTheme, type Theme } from '../../theme';
import { Card } from '../Card';
import { SegmentedControl } from '../SegmentedControl';
import { SectionHeading } from './SectionHeading';

type View_ = 'list' | 'timeline';

type Props = {
  program: string;
  entries: TrainingMaxHistoryEntryResponse[];
  unit: WeightUnit;
};

/** A toggle chip at least 48 dp tall, its state said and shown by a fill, not color alone. */
function Chip({ label, pressed, onPress, theme, accessibilityLabel }: { label: string; pressed: boolean; onPress: () => void; theme: Theme; accessibilityLabel?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: pressed }}
      onPress={onPress}
      style={{
        minHeight: 48,
        minWidth: 48,
        paddingHorizontal: 12,
        borderRadius: 24,
        borderWidth: 1,
        borderColor: theme.colorBorderStrong,
        backgroundColor: pressed ? theme.colorAccent : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ fontSize: 14, fontWeight: '600', color: pressed ? theme.colorOnAccent : theme.colorText }}>
        {pressed ? '✓ ' : ''}
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * Training Max History (#3163), as the web's: entries newest first, as a list or by month, filtered
 * by PRs, Test Week, Goal Met and lift, each with its PR and Goal-met marks. A failed mark says
 * which entry and leaves it as it was.
 */
export function MaxHistoryCard({ program, entries: initial, unit }: Props) {
  const { theme } = useTheme();
  const client = useApiClient();
  const [entries, setEntries] = useState(initial);
  const [view, setView] = useState<View_>('list');
  const [filters, setFilters] = useState<Set<MaxHistoryFilter>>(new Set());
  const [lift, setLift] = useState('');
  const [pickingLift, setPickingLift] = useState(false);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const listing = useMemo(() => storedIdListing(entries.map((e) => e.lift)), [entries]);
  const lifts = useMemo(() => maxHistoryLifts(entries, listing), [entries, listing]);
  const visible = useMemo(() => filterMaxHistory(entries, filters, lift, listing), [entries, filters, lift, listing]);

  function toggleFilter(f: MaxHistoryFilter) {
    setFilters((prev) => {
      const next = new Set(prev);
      if (next.has(f)) next.delete(f);
      else next.add(f);
      return next;
    });
  }

  async function mark(entry: TrainingMaxHistoryEntryResponse, which: 'pr' | 'goalMet') {
    setError(null);
    setPending((p) => new Set(p).add(entry.id));
    try {
      const body = which === 'pr' ? { isPR: !entry.isPR } : { goalMet: !entry.goalMet };
      const updated = await client.updateTrainingMaxHistoryEntry(program, entry.id, body);
      setEntries((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
    } catch {
      setError(maxHistoryMarkError(entry, listing(entry.lift), which));
    } finally {
      setPending((p) => {
        const next = new Set(p);
        next.delete(entry.id);
        return next;
      });
    }
  }

  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;

  if (entries.length === 0) {
    return (
      <Card testID="max-history-card">
        <SectionHeading>Training Max History</SectionHeading>
        <Text style={muted}>{MAX_HISTORY_EMPTY}</Text>
      </Card>
    );
  }

  const row = (e: TrainingMaxHistoryEntryResponse) => {
    const name = listing(e.lift);
    const busy = pending.has(e.id);
    return (
      <View key={e.id} testID={`history-${e.id}`} style={{ gap: 4, paddingVertical: 8, borderBottomWidth: 1, borderColor: theme.colorBorder }}>
        <Text style={{ fontSize: 16, color: theme.colorText }}>
          <Text style={{ fontWeight: '600' }}>{name}</Text> {formatWeight(e.weight, e.unit, unit)}
        </Text>
        <Text style={muted}>
          {e.date} · {maxHistorySource(e)}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Chip
            theme={theme}
            label="PR"
            pressed={e.isPR}
            onPress={() => !busy && void mark(e, 'pr')}
            accessibilityLabel={`${e.isPR ? 'Remove PR flag from' : 'Mark as PR for'} ${name} on ${e.date}`}
          />
          <Chip
            theme={theme}
            label="Goal met"
            pressed={e.goalMet}
            onPress={() => !busy && void mark(e, 'goalMet')}
            accessibilityLabel={`${e.goalMet ? 'Unmark goal met for' : 'Mark goal met for'} ${name} on ${e.date}`}
          />
        </View>
      </View>
    );
  };

  return (
    <Card testID="max-history-card">
      <SectionHeading>Training Max History</SectionHeading>
      <SegmentedControl
        label="History view"
        options={[
          { value: 'list', label: 'List' },
          { value: 'timeline', label: 'Timeline' },
        ]}
        value={view}
        onChange={setView}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Chip theme={theme} label="All" pressed={filters.size === 0} onPress={() => setFilters(new Set())} />
        {MAX_HISTORY_FILTERS.map(({ filter, label }) => (
          <Chip key={filter} theme={theme} label={label} pressed={filters.has(filter)} onPress={() => toggleFilter(filter)} />
        ))}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Filter by lift: ${lift || 'All lifts'}`}
        accessibilityState={{ expanded: pickingLift }}
        onPress={() => setPickingLift((p) => !p)}
        style={{ minHeight: 48, justifyContent: 'center' }}
      >
        <Text style={{ fontSize: 16, fontWeight: '600', color: theme.colorAccentText }}>
          Lift: {lift || 'All lifts'} {pickingLift ? '▴' : '▾'}
        </Text>
      </Pressable>
      {pickingLift ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {['', ...lifts].map((l) => (
            <Chip
              key={l || 'all'}
              theme={theme}
              label={l || 'All lifts'}
              pressed={lift === l}
              onPress={() => {
                setLift(l);
                setPickingLift(false);
              }}
            />
          ))}
        </View>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
          {error}
        </Text>
      ) : null}
      {visible.length === 0 ? (
        <Text style={muted}>No entries match the selected filters.</Text>
      ) : view === 'list' ? (
        <View>{visible.map(row)}</View>
      ) : (
        maxHistoryByMonth(visible).map(([month, list]) => (
          <View key={month}>
            <Text accessibilityRole="header" style={{ fontSize: 16, fontWeight: '700', color: theme.colorTextHeading, marginTop: 8 }}>
              {month}
            </Text>
            {list.map(row)}
          </View>
        ))
      )}
    </Card>
  );
}
