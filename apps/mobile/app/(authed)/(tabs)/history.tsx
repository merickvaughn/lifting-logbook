import type { ImportBatchSummary, MacrocycleSummaryResponse } from '@lifting-logbook/types';
import {
  editableMacrocycles,
  editMacrocycleId,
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
import { activeProgramLabel } from '@lifting-logbook/view-models/userPrograms';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useDeferredValue, useMemo, useRef, useState, type ReactElement } from 'react';
import { FlatList, KeyboardAvoidingView, RefreshControl, Text, View, type ListRenderItem } from 'react-native';

import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { ComplianceCard } from '../../../components/Compliance';
import { ChoiceSheet } from '../../../components/ChoiceSheet';
import { EditSetForm, startSetEdit, type SetEdit } from '../../../components/history/EditSetForm';
import { LiftHistoryItem, MacrocycleItem, TmTimelineItem } from '../../../components/history/HistoryItems';
import { useImportUndo } from '../../../components/history/useImportUndo';
import { LoadState } from '../../../components/LoadState';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { TextField } from '../../../components/TextField';
import { MeasurementCharts } from '../../../components/history/MeasurementCharts';
import { WeighInsView } from '../../../components/history/WeighInsView';
import { useBodyMeasurements } from '../../../lib/useBodyMeasurements';
import { useCompliance } from '../../../lib/useCompliance';
import { useHistory, type HistoryData, type HistoryReadFailure } from '../../../lib/useHistory';
import { useScrollToEditedRow } from '../../../lib/useScrollToEditedRow';
import { useWeighIns } from '../../../lib/useWeighIns';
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
  | { kind: 'macrocycle'; key: string; macrocycle: MacrocycleSummaryResponse; batch: ImportBatchSummary | undefined };
const itemKey = (item: Item) => item.key;

/**
 * The History tab (#3148): the web's History page on the phone. Lift History lists every logged
 * set, newest first, with a search and a lift filter; TM Timeline lists each lift's training maxes;
 * Macrocycles lists the program's macrocycles, newest first. With more than one program, a choice
 * of which to show, as on the web. Pull down, or come back to the tab, to read again.
 * `/history?tab=timeline` opens a view, also when the tab is already open.
 *
 * A set in a live or legacy macrocycle has an Edit, which corrects or deletes it, and a macrocycle
 * an import touched has an Undo for that import (#3267), as on the web. Each reads the history
 * again, since PRs and % of TM come from every set.
 *
 * Measurements shows the weigh-in chart and list, with an Edit and a Delete for each (#3284), then
 * a chart of one body measurement at a time and its values by date (#3353), each recorded value
 * with a Delete (#3367).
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
  // Program compliance, across every program (#3489): read with the history, on coming back to the
  // tab and on a pull down, and kept on screen when a later read fails.
  const compliance = useCompliance();
  const { reload: reloadCompliance } = compliance;
  useFocusEffect(reloadCompliance);
  const { refresh: refreshHistory } = history;
  const refresh = useCallback(() => {
    refreshHistory();
    reloadCompliance();
  }, [refreshHistory, reloadCompliance]);

  // Pads the list up by the keyboard's height, as `Screen` does (#2102), so a set's edit form
  // isn't hidden under the keyboard: the app draws edge to edge and Android doesn't resize (#3267).
  return (
    <KeyboardAvoidingView testID="history-screen" behavior="padding" style={{ flex: 1, backgroundColor: theme.colorBg }}>
      {history.status === 'loaded' ? (
        <HistoryList
          data={history}
          failed={history.failed}
          tab={tab}
          onTab={setTab}
          onChoose={history.choose}
          refreshing={history.refreshing}
          onRefresh={refresh}
          compliance={<ComplianceCard state={compliance.state} programs={history.programs} onRetry={reloadCompliance} />}
        />
      ) : (
        <View style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
          <LoadState
            status={history.status}
            loadingLabel="Loading your history"
            errorMessage="Your history couldn’t be loaded. Check your connection and try again."
            onRetry={refresh}
          />
        </View>
      )}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </KeyboardAvoidingView>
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
  compliance,
}: {
  /** Program compliance, above the views since it covers every program, as on the web (#3489). */
  compliance: ReactElement;
  data: HistoryData;
  failed: HistoryReadFailure | null;
  tab: HistoryTab;
  onTab: (tab: HistoryTab) => void;
  onChoose: (program: string) => void;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const { theme } = useTheme();
  // Read when Measurements first opens, and kept when another view is shown, as on the web (#3284).
  const weighIns = useWeighIns(tab === 'measurements');
  const measurements = useBodyMeasurements(tab === 'measurements');
  // The body measurements' heading, where Jump to body measurements puts a screen reader (#3367).
  const measurementsHeading = useRef<Text>(null);
  const [search, setSearch] = useState('');
  // The list filters behind the typing, so the field stays quick on a long history.
  const deferredSearch = useDeferredValue(search);
  const [setLift, setSetLift] = useState(ALL_LIFTS);
  const [tmLift, setTmLift] = useState(ALL_LIFTS);
  const { records, tmEntries, macrocycles, imports, customLifts, phaseStretches, unit } = data;
  /** The open edit, held here so its row can unmount and come back as it was (#3267). */
  const [edit, setEdit] = useState<SetEdit | null>(null);
  /** True while a save or delete runs: no other set's Edit opens until it settles. */
  const writing = edit?.busy != null;
  /** Sets deleted here, left out at once rather than when the next read lands, as on the web. */
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(new Set());
  /** Says a save or delete went through, also for a set the search now hides. */
  const [savedNote, setSavedNote] = useState<string | null>(null);
  /** The set just saved, whose card says so where the form was: the note above may be scrolled away. */
  const [savedId, setSavedId] = useState<string | null>(null);
  const undo = useImportUndo(onRefresh);
  const undoControl = undo.control;

  // Another program has other lifts, so its lift filters start at All lifts; the search stays.
  // What was said about the last program's edits and undos goes, since it isn't about this one.
  const [shownProgram, setShownProgram] = useState(data.program);
  if (shownProgram !== data.program) {
    setShownProgram(data.program);
    setSetLift(ALL_LIFTS);
    setTmLift(ALL_LIFTS);
    if (!writing) setEdit(null);
    setSavedNote(null);
    setSavedId(null);
    undo.reset();
  }
  // Once a read no longer holds a deleted set, its id is let go: an id is built from the set's place
  // in the program, so the same set logged again later comes back with it.
  const [readRecords, setReadRecords] = useState(records);
  if (readRecords !== records) {
    setReadRecords(records);
    const held = new Set(records.map((r) => r.id));
    if ([...deleted].some((id) => !held.has(id))) setDeleted(new Set([...deleted].filter((id) => held.has(id))));
  }

  const editable = useMemo(() => editableMacrocycles(macrocycles), [macrocycles]);
  // The newest import that touched each macrocycle (the list is newest first), and the imports that
  // added no macrocycle here, such as one that replaced stored history with non-cycle sets (#1182).
  const importOf = useMemo(() => {
    const byMacrocycle = new Map<string, ImportBatchSummary>();
    for (const batch of imports ?? []) {
      for (const id of batch.macrocycleIds) if (!byMacrocycle.has(id)) byMacrocycle.set(id, batch);
    }
    return byMacrocycle;
  }, [imports]);
  const otherImports = useMemo(() => (imports ?? []).filter((b) => b.macrocycleIds.length === 0), [imports]);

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
      const shown = deleted.size === 0 ? records : records.filter((r) => !deleted.has(r.id));
      return filterLiftHistory(shown, { search: deferredSearch, lift: setLift }, listing).flatMap((record) => {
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
        .map((macrocycle) => ({ kind: 'macrocycle', key: macrocycle.id, macrocycle, batch: importOf.get(macrocycle.id) }));
    }
    return [];
  }, [tab, records, deleted, deferredSearch, setLift, listing, rows, tmEntries, tmLift, tmListing, macrocycles, importOf]);

  // The set being edited is brought to the top of what's left above the keyboard (#3267).
  const { listRef, onScrollToIndexFailed } = useScrollToEditedRow(items, edit?.id, itemKey);

  const closeEdit = useCallback(
    (saved: boolean, id: string) => {
      setEdit(null);
      setSavedNote(saved ? 'Set saved.' : null);
      setSavedId(saved ? id : null);
      if (saved) onRefresh();
    },
    [onRefresh],
  );
  const removeDeleted = useCallback(
    (id: string) => {
      setEdit(null);
      setDeleted((ids) => new Set(ids).add(id));
      setSavedNote('Set deleted.');
      onRefresh();
    },
    [onRefresh],
  );
  const openEdit = useCallback(
    (id: string) => {
      const row = rows.get(id);
      if (!row) return;
      setSavedNote(null);
      setSavedId(null);
      setEdit(startSetEdit(row.record, unit));
    },
    [rows, unit],
  );
  // A write's answer can land after its edit closed: it then changes nothing.
  const changeEdit = useCallback((change: (e: SetEdit) => SetEdit) => setEdit((e) => (e === null ? e : change(e))), []);

  // In the app since #3240, as the web's History links to the workout's own page.
  const openNonCycle = useCallback((n: number) => router.push({ pathname: '/non-cycle/[workoutNum]', params: { workoutNum: String(n) } }), []);
  const renderItem = useCallback<ListRenderItem<Item>>(
    ({ item }) => {
      if (item.kind === 'set') {
        const { record, liftName, structureTags, phaseTag: tag } = item.row;
        const macrocycleId = editMacrocycleId(record, editable);
        return (
          <LiftHistoryItem
            record={record}
            liftName={liftName}
            structureTags={structureTags}
            phaseTag={tag}
            unit={unit}
            onOpenNonCycle={openNonCycle}
            onEdit={macrocycleId !== undefined ? openEdit : undefined}
            editDisabled={writing}
            saved={savedId === record.id}
            editor={
              macrocycleId !== undefined && edit?.id === record.id ? (
                <EditSetForm
                  record={record}
                  liftName={liftName}
                  macrocycleId={macrocycleId}
                  unit={unit}
                  edit={edit}
                  onEdit={changeEdit}
                  onDone={closeEdit}
                  onDeleted={removeDeleted}
                />
              ) : undefined
            }
          />
        );
      }
      if (item.kind === 'tm') return <TmTimelineItem group={item.group} unit={unit} />;
      const m = item.macrocycle;
      return (
        <MacrocycleItem macrocycle={m}>
          {item.batch ? undoControl(m.id, item.batch, `Undo import of macrocycle ${m.macrocycleNum}`) : null}
        </MacrocycleItem>
      );
    },
    // `edit` and `writing` re-run this for every row when an edit opens, is typed in or writes: the
    // open row shows the edit, and every other row's Edit is disabled while a write runs. Each row
    // is memoized, so only those whose props change draw again.
    [unit, openNonCycle, editable, openEdit, writing, edit, savedId, changeEdit, closeEdit, removeDeleted, undoControl],
  );

  const liftOptions = (lifts: readonly string[]) => [
    { value: ALL_LIFTS, label: 'All lifts' },
    ...lifts.map((l) => ({ value: l, label: l })),
  ];
  const message = notice(failed, data.partial, data.programs.find((p) => p.id === data.program)?.name);

  const header = (
    <View style={{ gap: 12, marginBottom: 12 }}>
      {compliance}
      <SegmentedControl label="History views" options={TAB_OPTIONS} value={tab} onChange={onTab} />
      {/* Weigh-ins belong to no program, so Measurements offers no choice of one (#3284). */}
      {data.programs.length > 1 && data.program !== undefined && tab !== 'measurements' ? (
        <ChoiceSheet
          label="Program"
          options={data.programs.map((p) => ({
            value: p.id,
            label: p.id === data.activeProgram ? activeProgramLabel(p.name) : p.name,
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
          <View accessibilityLiveRegion="polite">
            {savedNote ? <Text style={{ fontSize: 14, color: theme.colorText }}>{savedNote}</Text> : null}
          </View>
        </>
      ) : null}
      {tab === 'macrocycles' ? (
        <>
          {/* Kept across the read that removes the undone rows, and announced. */}
          <View accessibilityLiveRegion="polite">
            {undo.result ? <Text style={{ fontSize: 16, color: theme.colorText }}>{undo.result}</Text> : null}
          </View>
          {imports === null ? (
            <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorWarnText }}>
              Undoing an import isn’t available right now. Pull down to try again.
            </Text>
          ) : null}
          {otherImports.map((batch) => {
            const day = batch.createdAt.slice(0, 10);
            return (
              <Card key={batch.id}>
                <Text style={{ fontSize: 16, color: theme.colorText }}>
                  Import of {day}, which replaced stored history and added no macrocycle here
                </Text>
                {undo.control(`batch-${batch.id}`, batch, `Undo import of ${day}`)}
              </Card>
            );
          })}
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
    return (
      <WeighInsView
        header={header}
        footer={
          <MeasurementCharts
            state={measurements.state}
            lengthUnit={data.lengthUnit}
            onRetry={measurements.refresh}
            onDeleted={measurements.deleted}
            headingRef={measurementsHeading}
          />
        }
        footerHeading={measurementsHeading}
        footerRefreshing={measurements.state.status === 'loaded' && measurements.state.refreshing}
        unit={unit}
        state={weighIns.state}
        onRefresh={() => {
          weighIns.refresh();
          measurements.refresh();
        }}
        onSaved={weighIns.saved}
        onDeleted={weighIns.deleted}
      />
    );
  }

  return (
    <FlatList
      ref={listRef}
      onScrollToIndexFailed={onScrollToIndexFailed}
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
