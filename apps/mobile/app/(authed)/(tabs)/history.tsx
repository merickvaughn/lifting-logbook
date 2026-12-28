import type { MacrocycleSummaryResponse } from '@lifting-logbook/types';
import {
  filterLiftHistory,
  groupPartners,
  HISTORY_TAB_LABELS,
  HISTORY_TABS,
  historyLifts,
  historyTab,
  liftListing,
  noHistoryMatches,
  setStructureTags,
  tmTimeline,
  type EnrichedRecord,
  type HistoryTab,
  type TmTimelineGroup,
} from '@lifting-logbook/view-models/history';
import { phaseTag, type PhaseTagText } from '@lifting-logbook/view-models/phases';
import { useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useMemo, useState, type ReactElement } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';

import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { ChoiceSheet } from '../../../components/ChoiceSheet';
import { LiftHistoryItem, MacrocycleItem, TmTimelineItem } from '../../../components/history/HistoryItems';
import { LoadState } from '../../../components/LoadState';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { TextField } from '../../../components/TextField';
import { useHistory, type HistoryData } from '../../../lib/useHistory';
import { useOpenWeb } from '../../../open-web';
import { useTheme } from '../../../theme';

const ALL_LIFTS = '';
const TAB_OPTIONS = HISTORY_TABS.map((value) => ({ value, label: HISTORY_TAB_LABELS[value] }));

type Item =
  | { kind: 'set'; key: string; record: EnrichedRecord }
  | { kind: 'tm'; key: string; group: TmTimelineGroup }
  | { kind: 'macrocycle'; key: string; macrocycle: MacrocycleSummaryResponse };

/**
 * The History tab (#3148): the web's History page on the phone. Lift History lists every logged
 * set, newest first, with a search and a lift filter; TM Timeline lists each lift's training maxes;
 * Macrocycles lists the program's macrocycles, newest first. With more than one program, a choice
 * of which to show, as on the web. Pull down to read again. `/history?tab=timeline` opens a view.
 *
 * Measurements isn't in the app yet (#3147), so its view opens it on the web meanwhile.
 */
export default function HistoryScreen() {
  const { theme, scheme } = useTheme();
  const params = useLocalSearchParams<{ tab?: string | string[] }>();
  const [tab, setTab] = useState<HistoryTab>(() => historyTab(params.tab));
  const history = useHistory();

  return (
    <View testID="history-screen" style={{ flex: 1, backgroundColor: theme.colorBg }}>
      {history.status === 'loaded' ? (
        <HistoryList data={history} tab={tab} onTab={setTab} onChoose={history.choose} refreshing={history.refreshing} onRefresh={history.refresh} />
      ) : (
        <View style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
          <LoadState
            status={history.status}
            loadingLabel="Loading your history"
            errorMessage="Your history couldn’t be loaded. Check your connection and try again."
            onRetry={history.refresh}
          />
        </View>
      )}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </View>
  );
}

function HistoryList({
  data,
  tab,
  onTab,
  onChoose,
  refreshing,
  onRefresh,
}: {
  data: HistoryData;
  tab: HistoryTab;
  onTab: (tab: HistoryTab) => void;
  onChoose: (program: string) => void;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const { theme } = useTheme();
  const openWeb = useOpenWeb();
  const [search, setSearch] = useState('');
  const [setLift, setSetLift] = useState(ALL_LIFTS);
  const [tmLift, setTmLift] = useState(ALL_LIFTS);
  const { records, tmEntries, macrocycles, customLifts, phaseStretches, unit } = data;

  const listing = useMemo(() => liftListing(records.map((r) => r.lift), customLifts), [records, customLifts]);
  const tmListing = useMemo(() => liftListing(tmEntries.map((e) => e.lift), customLifts), [tmEntries, customLifts]);
  const setLifts = useMemo(() => historyLifts(records.map((r) => r.lift), listing), [records, listing]);
  const tmLifts = useMemo(() => historyLifts(tmEntries.map((e) => e.lift), tmListing), [tmEntries, tmListing]);
  // From every record, so a filter that hides a partner's sets still names it.
  const partners = useMemo(() => groupPartners(records, listing), [records, listing]);
  const tags = useMemo(() => {
    const byDate = new Map<string, PhaseTagText | null>();
    for (const r of records) if (!byDate.has(r.date)) byDate.set(r.date, phaseTag(phaseStretches, r.date));
    return byDate;
  }, [records, phaseStretches]);

  const items: Item[] = useMemo(() => {
    if (tab === 'history') {
      return filterLiftHistory(records, { search, lift: setLift }, listing).map((record) => ({ kind: 'set', key: record.id, record }));
    }
    if (tab === 'timeline') {
      return tmTimeline(tmEntries, tmLift, tmListing).map((group) => ({ kind: 'tm', key: group.lift, group }));
    }
    if (tab === 'macrocycles') {
      return macrocycles
        .slice()
        .reverse()
        .map((macrocycle) => ({ kind: 'macrocycle', key: macrocycle.id, macrocycle }));
    }
    return [];
  }, [tab, records, search, setLift, listing, tmEntries, tmLift, tmListing, macrocycles]);

  const liftOptions = (lifts: readonly string[]) => [
    { value: ALL_LIFTS, label: 'All lifts' },
    ...lifts.map((l) => ({ value: l, label: l })),
  ];

  const header = (
    <View style={{ gap: 12, marginBottom: 12 }}>
      <SegmentedControl label="History views" options={TAB_OPTIONS} value={tab} onChange={onTab} />
      {data.programs.length > 1 && data.program !== undefined ? (
        <ChoiceSheet
          label="Program"
          options={data.programs.map((p) => ({
            value: p.id,
            label: p.id === data.activeProgram ? `${p.name} (active)` : p.name,
          }))}
          value={data.program}
          onChange={onChoose}
        />
      ) : null}
      {data.partial ? (
        <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorWarnText }}>
          Some of your history couldn’t be loaded just now. Pull down to try again.
        </Text>
      ) : null}
      {tab === 'history' ? (
        <>
          <TextField
            label="Search"
            placeholder="Lift, date, complex or notes"
            value={search}
            onChangeText={setSearch}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
          />
          <ChoiceSheet label="Lift" options={liftOptions(setLifts)} value={setLift} onChange={setSetLift} />
        </>
      ) : null}
      {tab === 'timeline' ? (
        <ChoiceSheet label="Lift" options={liftOptions(tmLifts)} value={tmLift} onChange={setTmLift} />
      ) : null}
    </View>
  );

  let empty: ReactElement | null = null;
  if (tab === 'history') {
    if (records.length === 0) empty = <EmptyText>No lifts logged yet.</EmptyText>;
    else {
      const { message, clear } = noHistoryMatches(search, setLift);
      empty = (
        <View style={{ gap: 12 }}>
          <EmptyText>{message}</EmptyText>
          {clear ? (
            <Button
              label={clear}
              variant="secondary"
              onPress={() => {
                setSearch('');
                setSetLift(ALL_LIFTS);
              }}
            />
          ) : null}
        </View>
      );
    }
  } else if (tab === 'timeline') empty = <EmptyText>No TM history recorded yet.</EmptyText>;
  else if (tab === 'macrocycles') empty = <EmptyText>No macrocycles yet.</EmptyText>;
  else {
    empty = (
      <Card>
        <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: theme.colorTextHeading }}>
          Measurements isn’t in the app yet
        </Text>
        <Text style={{ fontSize: 16, color: theme.colorText }}>
          Your weigh-ins and body measurements are on the web until then. Today’s weigh-in is on the Physique tab.
        </Text>
        <Button label="Open Measurements on the web" variant="secondary" opensBrowser onPress={() => openWeb('/history?tab=measurements')} />
      </Card>
    );
  }

  return (
    <FlatList
      data={items}
      keyExtractor={(item) => item.key}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      contentContainerStyle={{ padding: 16 }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[theme.colorAccent]} />}
      renderItem={({ item }) => {
        if (item.kind === 'set') {
          const r = item.record;
          return (
            <LiftHistoryItem
              record={r}
              liftName={listing(r.lift)}
              structureTags={setStructureTags(r, partners[r.id] ?? [], unit)}
              phaseTag={tags.get(r.date) ?? null}
              unit={unit}
              onOpenNonCycle={(n) => openWeb(`/non-cycle/${n}`)}
            />
          );
        }
        if (item.kind === 'tm') return <TmTimelineItem group={item.group} unit={unit} />;
        return <MacrocycleItem macrocycle={item.macrocycle} />;
      }}
    />
  );
}

function EmptyText({ children }: { children: string }) {
  const { theme } = useTheme();
  return <Text style={{ fontSize: 16, color: theme.colorTextMuted, textAlign: 'center', marginTop: 24 }}>{children}</Text>;
}
