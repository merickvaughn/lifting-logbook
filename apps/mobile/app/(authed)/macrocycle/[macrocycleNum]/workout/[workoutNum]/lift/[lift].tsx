import { formatWeight } from '@lifting-logbook/core';
import type { LiftRecordResponse, WeightUnit } from '@lifting-logbook/types';
import {
  addedLoadNote,
  filterLiftSets,
  filteredSetsLine,
  liftDemoLink,
  loggedTotalLoad,
  modificationSuffix,
} from '@lifting-logbook/view-models';
import { complexTag, setStructureTags } from '@lifting-logbook/view-models/history';
import { Stack, useLocalSearchParams } from 'expo-router';
import { memo, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '../../../../../../../components/Button';
import { SectionHeading } from '../../../../../../../components/DataRow';
import { PrBadge } from '../../../../../../../components/history/HistoryItems';
import { LoadState } from '../../../../../../../components/LoadState';
import { Screen } from '../../../../../../../components/Screen';
import { TextField } from '../../../../../../../components/TextField';
import { liftDetailLoader, type LiftDetailView } from '../../../../../../../lib/liftDetail';
import { useMacrocycleView } from '../../../../../../../lib/macrocycleViews';
import { openInBrowser } from '../../../../../../../open-in-browser';
import { useTheme, type Theme } from '../../../../../../../theme';

/**
 * The web's lift page under a workout on the phone (#3423): the lift's name and how-to link, its
 * current training max, its max history with each record marked, and its logged sets, which the
 * lifter can narrow by a lightest weight and by date. The rules are view-models' `liftDetail` and
 * `filterLiftSets`, as on the web.
 */
export default function LiftDetailScreen() {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { lift: liftParam } = useLocalSearchParams<{ lift: string }>();
  const lift = liftParam ?? '';
  const loader = useMemo(() => liftDetailLoader(lift), [lift]);
  // Nothing on the web changes a lift's detail while it's open, and the how-to link sends the lifter
  // there, so coming back to the app doesn't read the whole program's sets again.
  const { load, retry } = useMacrocycleView('lift detail', loader, { tag: 'lift detail', onAppReturn: false });
  const view = load.status === 'loaded' ? load.view : null;

  return (
    <Screen testID="lift-detail-screen" align="start">
      <Stack.Screen options={{ title: view?.detail.name ?? 'Lift' }} />
      {load.status !== 'loaded' ? (
        <LoadState
          status={load.status}
          loadingLabel="Loading the lift"
          errorMessage="Couldn’t load this lift. Check your connection and try again."
          onRetry={retry}
        />
      ) : view === null ? (
        <Text style={styles.body}>There’s no lift called “{lift}” in your logbook.</Text>
      ) : (
        <LiftDetailBody view={view} styles={styles} />
      )}
    </Screen>
  );
}

type Styles = ReturnType<typeof makeStyles>;

function LiftDetailBody({ view: { detail, unit, demoUrl }, styles }: { view: LiftDetailView; styles: Styles }) {
  const link = liftDemoLink(detail.name, demoUrl);
  const { currentMax, maxHistory, sets, partners } = detail;
  return (
    <View style={styles.page}>
      <Text accessibilityRole="header" style={styles.title}>
        {detail.name}
      </Text>
      <Button
        label={link.label}
        variant="secondary"
        opensBrowser
        accessibilityLabel={link.accessibleNameInApp}
        onPress={() => openInBrowser(link.href)}
      />

      <SectionHeading title="Current Training Max" />
      <Text style={currentMax ? styles.value : styles.muted}>
        {currentMax ? formatWeight(currentMax.weight, currentMax.unit, unit) : 'No training max set.'}
      </Text>

      {maxHistory.length > 0 ? (
        <>
          <SectionHeading title="Training Max History" />
          {maxHistory.map((entry) => {
            const weight = formatWeight(entry.weight, entry.unit, unit);
            return (
              <View
                key={entry.id}
                accessible
                accessibilityLabel={`${entry.date}: ${weight}${entry.isPR ? ', a record' : ''}`}
                style={styles.row}
              >
                <Text style={styles.body}>{entry.date}</Text>
                <View style={styles.rowEnd}>
                  <Text style={styles.body}>{weight}</Text>
                  {entry.isPR ? <PrBadge /> : null}
                </View>
              </View>
            );
          })}
        </>
      ) : null}

      <SectionHeading title="Set History" />
      {sets.length === 0 ? <Text style={styles.muted}>No sets logged yet.</Text> : <SetHistory sets={sets} partners={partners} unit={unit} styles={styles} />}
    </View>
  );
}

function SetHistory({
  sets,
  partners,
  unit,
  styles,
}: {
  sets: LiftRecordResponse[];
  partners: Record<string, string[]>;
  unit: WeightUnit;
  styles: Styles;
}) {
  const [minWeight, setMinWeight] = useState('');
  const [dateContains, setDateContains] = useState('');
  const shown = useMemo(() => filterLiftSets(sets, { minWeight, dateContains }, unit), [sets, minWeight, dateContains, unit]);
  return (
    <View style={styles.page}>
      <View style={styles.filters}>
        <TextField label={`Min weight (${unit})`} value={minWeight} onChangeText={setMinWeight} keyboardType="numeric" placeholder="e.g. 135" />
        <TextField label="Date contains" value={dateContains} onChangeText={setDateContains} placeholder="e.g. 2026-04" autoCapitalize="none" />
      </View>
      {shown.length > 0 && filteredSetsLine(shown.length, sets.length) ? (
        <Text style={styles.muted} accessibilityLiveRegion="polite">
          {filteredSetsLine(shown.length, sets.length)}
        </Text>
      ) : null}
      {shown.length === 0 ? (
        <Text style={styles.muted}>No sets match the current filters.</Text>
      ) : (
        shown.map((r) => <SetRow key={r.id} record={r} partners={partners[r.id]} unit={unit} styles={styles} />)
      )}
    </View>
  );
}

/** One set, read as one line; memoised, so typing in a filter redraws only the rows it changes. */
const SetRow = memo(function SetRow({
  record: r,
  partners = [],
  unit,
  styles,
}: {
  record: LiftRecordResponse;
  partners?: string[];
  unit: WeightUnit;
  styles: Styles;
}) {
  const heading = `${r.date}, Workout ${r.workoutNum}, Set ${r.setNum}`;
  const work = `${formatWeight(loggedTotalLoad(r), 'lbs', unit)} × ${r.reps}${modificationSuffix(r)}`;
  const notes = [
    ...(r.loggedBodyWeight !== undefined ? [addedLoadNote(r.weight, unit)] : []),
    ...[complexTag(r)].filter((tag): tag is string => tag !== null),
    ...setStructureTags(r, partners, unit),
  ];
  return (
    <View accessible accessibilityLabel={[heading, work, ...notes].join(', ')} testID={`set-${r.id}`} style={styles.set}>
      <Text style={styles.setHeading}>{heading}</Text>
      <Text style={styles.value}>{work}</Text>
      {notes.map((note) => (
        <Text key={note} style={styles.muted}>
          {note}
        </Text>
      ))}
    </View>
  );
});

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    page: { gap: 12, alignSelf: 'stretch' },
    title: { fontSize: 22, fontWeight: '700', color: theme.colorText },
    body: { fontSize: 16, color: theme.colorText },
    value: { fontSize: 16, fontWeight: '600', color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
    rowEnd: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    filters: { gap: 8 },
    set: {
      gap: 2,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colorBorder,
    },
    setHeading: { fontSize: 14, color: theme.colorTextMuted },
  });
}
