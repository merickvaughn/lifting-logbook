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
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useDeferredValue, useMemo, useState, type ReactElement } from 'react';
import { FlatList, RefreshControl, Text, View, type ListRenderItem } from 'react-native';

import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { ChoiceSheet } from '../../../components/ChoiceSheet';
import { LiftHistoryItem, MacrocycleItem, TmTimelineItem } from '../../../components/history/HistoryItems';
import { LoadState } from '../../../components/LoadState';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { TextField } from '../../../components/TextField';
import { useHistory, type HistoryData, type HistoryReadFailure } from '../../../lib/useHistory';
import { useOpenWeb } from '../../../open-web';
import { useTheme } from '../../../theme';

const ALL_LIFTS = '';
const TAB_OPTIONS = HISTORY_TABS.map((value) => ({ value, label: HISTORY_TAB_LABELS[value] }));

/** A set's row, worked out once per read rather than on each keystroke of the search. */
type SetRow = {
  record: EnrichedRecord;
  liftName: string;
  structureTags: readonly string[];
  phaseTag: PhaseTagText | null;
};

type Item =
  | { kind: 'set'; key: string; row: SetRow }
  | { kind: 'tm'; key: string; group: TmTimelineGroup }
  | { kind: 'macrocycle'; key: string; macrocycle: MacrocycleSummaryResponse };

/**
 * The History tab (#3148): the web's History page on the phone. Lift History lists every logged
 * set, newest first, with a search and a lift filter; TM Timeline lists each lift's training maxes;
 * Macrocycles lists the program's macrocycles, newest first. With more than one program, a choice
 * of which to show, as on the web. Pull down, or come back to the tab, to read again.
 * `/history?tab=timeline` opens a view, also when the tab is already open.
 *
 * Measurements isn't in the app yet (#3147), so its view opens it on the web meanwhile.
 */
export default function HistoryScreen() {
  const { theme, scheme } = useTheme();
  const params = useLocalSearchParams<{ tab?: string | string[] }>();
  const [tab, setTab] = useState<HistoryTab>(() => historyTab(params.tab));
  // A tab screen stays mounted, so a later link to `?tab=` changes the view shown.
  const [linkedTab, setLinkedTab] = useState(params.tab);
  if (linkedTab !== params.tab) {
    setLinkedTab(params.tab);
    setTab(historyTab(params.tab));
  }
  const history = useHistory();

  return (
    <View testID="history-screen" style={{ flex: 1, backgroundColor: theme.colorBg }}>
      {history.status === 'loaded' ? (
        <HistoryList
          data={history}
          failed={history.failed}
          tab={tab}
          onTab={setTab}
          onChoose={history.choose}
          refreshing={history.refreshing}
          onRefresh={history.refresh}
        />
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

/** What the banner says after a later read failed, or a read that only adds to the history did. */
function notice(failed: HistoryReadFailure | null, partial: boolean, programName: string | undefined): string | null {
  if (failed === 'switch') {
    return `That program couldn’t be loaded just now, so this is still ${programName ?? 'the program shown before'}. Pull down to try again.`;
  }
  if (failed === 'refresh') return 'Couldn’t refresh, so this is what was loaded before. Pull down to try again.';
  if (partial) return 'Some of your history couldn’t be loaded just now. Pull down to try again.';
  return null;
}

function HistoryList({
  data,
  failed,
  tab,
  onTab,
  onChoose,
  refreshing,
  onRefresh,
}: {
  data: HistoryData;
  failed: HistoryReadFailure | null;
  tab: HistoryTab;
  onTab: (tab: HistoryTab) => void;
  onChoose: (program: string) => void;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const { theme } = useTheme();
  const openWeb = useOpenWeb();
  const [search, setSearch] = useState('');
  // The list filters behind the typing, so the field stays quick on a long history.
  const deferredSearch = useDeferredValue(search);
  const [setLift, setSetLift] = useState(ALL_LIFTS);
  const [tmLift, setTmLift] = useState(ALL_LIFTS);
  const { records, tmEntries, macrocycles, customLifts, phaseStretches, unit } = data;

  // Another program has other lifts, so its lift filters start at All lifts; the search stays.
  const [shownProgram, setShownProgram] = useState(data.program);
  if (shownProgram !== data.program) {
    setShownProgram(data.program);
    setSetLift(ALL_LIFTS);
    setTmLift(ALL_LIFTS);
  }

  const listing = useMemo(() => liftListing(records.map((r) => r.lift), customLifts), [records, customLifts]);
  const tmListing = useMemo(() => liftListing(tmEntries.map((e) => e.lift), customLifts), [tmEntries, customLifts]);
  const setLifts = useMemo(() => historyLifts(records.map((r) => r.lift), listing), [records, listing]);
  const tmLifts = useMemo(() => historyLifts(tmEntries.map((e) => e.lift), tmListing), [tmEntries, tmListing]);

  const rows = useMemo(() => {
    // From every record, so a filter that hides a partner's sets still names it.
    const partners = groupPartners(records, listing);
    const tags = new Map<string, PhaseTagText | null>();
    const byId = new Map<string, SetRow>();
    for (const r of records) {
      if (!tags.has(r.date)) tags.set(r.date, phaseTag(phaseStretches, r.date));
      byId.set(r.id, {
        record: r,
        liftName: listing(r.lift),
        structureTags: setStructureTags(r, partners[r.id] ?? [], unit),
        phaseTag: tags.get(r.date) ?? null,
      });
    }
    return byId;
  }, [records, listing, phaseStretches, unit]);

  const items: Item[] = useMemo(() => {
    if (tab === 'history') {
      return filterLiftHistory(records, { search: deferredSearch, lift: setLift }, listing).flatMap((record) => {
        const row = rows.get(record.id);
        return row ? [{ kind: 'set' as const, key: record.id, row }] : [];
      });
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
  }, [tab, records, deferredSearch, setLift, listing, rows, tmEntries, tmLift, tmListing, macrocycles]);

  // In the app since #3240, as the web's History links to the workout's own page.
  const openNonCycle = useCallback((n: number) => router.push({ pathname: '/non-cycle/[workoutNum]', params: { workoutNum: String(n) } }), []);
  const renderItem = useCallback<ListRenderItem<Item>>(
    ({ item }) => {
      if (item.kind === 'set') {
        const { record, liftName, structureTags, phaseTag: tag } = item.row;
        return (
          <LiftHistoryItem
            record={record}
            liftName={liftName}
            structureTags={structureTags}
            phaseTag={tag}
            unit={unit}
            onOpenNonCycle={openNonCycle}
          />
        );
      }
      if (item.kind === 'tm') return <TmTimelineItem group={item.group} unit={unit} />;
      return <MacrocycleItem macrocycle={item.macrocycle} />;
    },
    [unit, openNonCycle],
  );

  const liftOptions = (lifts: readonly string[]) => [
    { value: ALL_LIFTS, label: 'All lifts' },
    ...lifts.map((l) => ({ value: l, label: l })),
  ];
  const message = notice(failed, data.partial, data.programs.find((p) => p.id === data.program)?.name);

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
      {message ? (
        <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorWarnText }}>
          {message}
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
          {/* Android draws no clear control in a text field. With no matches the empty state offers
              its own Clear button, so this one shows only while there are results (#3148). */}
          {search !== '' && items.length > 0 ? <Button label="Clear search" variant="secondary" onPress={() => setSearch('')} /> : null}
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
      const { message: noMatches, clear } = noHistoryMatches(deferredSearch, setLift);
      empty = (
        <View style={{ gap: 12 }}>
          <EmptyText>{noMatches}</EmptyText>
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
      renderItem={renderItem}
    />
  );
}

function EmptyText({ children }: { children: string }) {
  const { theme } = useTheme();
  return <Text style={{ fontSize: 16, color: theme.colorTextMuted, textAlign: 'center', marginTop: 24 }}>{children}</Text>;
}
