import { localToday } from '@lifting-logbook/core';
import type { PhysiqueFocusOffer, UserSettingsResponse } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import {
  focusBlockText,
  missingText,
  noFocusAreaText,
  PHYSIQUE_INTRO,
  PHYSIQUE_NOTHING_MISSING,
  PHYSIQUE_SETTINGS_PATH,
  physiqueView,
  sourceParts,
  type PhysiqueFindingView,
  type PhysiqueTableRowView,
  type PhysiqueView,
} from '@lifting-logbook/view-models/physique';
import { router, useLocalSearchParams, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, AppState, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../../api';
import { Button } from '../../../components/Button';
import { MeasurementsForm } from '../../../components/MeasurementsForm';
import { PhysiqueBodyMap } from '../../../components/PhysiqueBodyMap';
import { Screen, useShowView } from '../../../components/Screen';
import { WeighInForm } from '../../../components/WeighInForm';
import { WeighInNoteScan } from '../../../components/WeighInNoteScan';
import { useLatestRequest } from '../../../lib/useLatestRequest';
import { openInBrowser } from '../../../open-in-browser';
import { useOpenWeb } from '../../../open-web';
import { useTheme, type Theme } from '../../../theme';

/** `view` stays on screen while it is read again; `failed` is about the newest read. */
type State = { view: PhysiqueView | null; settings: UserSettingsResponse | null; loading: boolean; failed: boolean };

/**
 * The physique explorer on the phone (#2277): the web page's findings, from the same response and
 * view-model, list first. It records weigh-ins and body measurements itself, today's or an earlier
 * day's (#2882, #3001, #3210). A finding's focus buttons open the app's Focus work screen (#3377); it
 * has no Physique settings yet, so that button opens the web page, signed in as the app's user
 * (#2997). Coming back to this tab, or to the app, reads the findings again, since Focus work or the
 * browser may have changed what they say.
 */
export default function PhysiqueScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const [{ view, settings, loading, failed }, setState] = useState<State>({ view: null, settings: null, loading: true, failed: false });
  // Only the newest read may set state.
  const requests = useLatestRequest();

  const load = useCallback(() => {
    const id = requests.begin();
    setState((s) => ({ ...s, loading: true, failed: false }));
    Promise.all([client.fetchPhysique(localToday()), client.fetchUserSettings()])
      // In its own step, so an answer this version can't draw (a newer API's) is a failed read too.
      .then(([res, settings]) => ({ view: physiqueView(res, settings.lengthUnit), settings }))
      .then(
        (next) => requests.isLatest(id) && setState({ ...next, loading: false, failed: false }),
        () => requests.isLatest(id) && setState((s) => ({ ...s, loading: false, failed: true })),
      );
  }, [client, requests]);

  // Read again on coming back to this tab, which stays mounted under the others. While another tab
  // is shown, nothing reads.
  const onScreen = usePathname() === '/physique';
  useEffect(() => {
    if (!onScreen) return;
    load();
    // `inactive` (iOS's app switcher, a permission prompt) isn't leaving the app.
    let left = false;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') left = true;
      if (next === 'active' && left) {
        left = false;
        load();
      }
    });
    return () => {
      subscription.remove();
      requests.invalidate();
    };
  }, [load, onScreen, requests]);

  // A refresh's state stays in view above the findings: the lifter comes back to wherever they had
  // scrolled, and an old finding can offer a block they have just saved.
  const refresh =
    view === null ? null
    : failed ?
      <View style={styles.refreshFailed}>
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
          Couldn’t refresh. These findings may be out of date.
        </Text>
        <Button label="Retry" onPress={load} />
      </View>
    : loading ?
      <Text accessibilityLiveRegion="polite" style={styles.refreshing}>
        Refreshing…
      </Text>
    : null;

  return (
    <Screen testID="physique-screen" top={refresh}>
      <View style={styles.page}>
        <Text style={styles.text}>{PHYSIQUE_INTRO}</Text>
        {view === null && failed ? (
          <View style={styles.notice}>
            <Text accessibilityRole="alert" style={styles.error}>
              Couldn’t load your physique findings. Check your connection and try again.
            </Text>
            <Button label="Retry" onPress={load} />
          </View>
        ) : null}
        {/* The two are read together, so one is there only with the other. */}
        {view === null || settings === null ? (
          loading && <ActivityIndicator color={theme.colorAccent} accessibilityLabel="Loading your physique findings" />
        ) : (
          <Loaded view={view} settings={settings} onSaved={load} onScreen={onScreen} styles={styles} />
        )}
      </View>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

type Styles = ReturnType<typeof makeStyles>;

function Section({ title, styles, children }: { title: string; styles: Styles; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function Loaded({
  view,
  settings,
  onSaved,
  onScreen,
  styles,
}: {
  view: PhysiqueView;
  settings: UserSettingsResponse;
  onSaved: () => void;
  onScreen: boolean;
  styles: Styles;
}) {
  const openWeb = useOpenWeb();
  const [measuring, setMeasuring] = useState(false);
  // History's Open Physique (#3367) asks for the measurements form with `?record=1`: it opens, and is
  // scrolled to, since this tab keeps wherever it was last scrolled. The ask is cleared once taken,
  // so coming back to the tab later doesn't open the form again.
  const { record } = useLocalSearchParams<{ record?: string }>();
  const recording = useRef<View>(null);
  const showView = useShowView();
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (record === undefined) return;
    setMeasuring(true);
    setAsked((n) => n + 1);
    router.setParams({ record: undefined });
  }, [record]);
  useEffect(() => {
    if (asked > 0 && recording.current !== null) showView(recording.current);
  }, [asked, showView]);
  // Each of the two weigh-in entries counts its saves for the other (#3336 review): after a notes save
  // the form reads again what its save would replace, and after a form save a found notes list, read
  // before it, is dropped. Neither needs its own count: each already knows what it saved.
  const [formSaves, setFormSaves] = useState(0);
  const [scanSaves, setScanSaves] = useState(0);
  const savedBy = (count: typeof setFormSaves) => () => {
    count((n) => n + 1);
    onSaved();
  };
  return (
    <>
      {/* First, so a weigh-in doesn't wait behind five screens of findings (#2882). A button that opens the
          web app says so in words as well as its arrow (#3074). */}
      <Section title="Record" styles={styles}>
        <WeighInForm unit={settings.unit ?? DEFAULT_WEIGHT_UNIT} onSaved={savedBy(setFormSaves)} active={onScreen} readAgain={scanSaves} />
        {/* Under the weigh-in it adds to, as on web History (#3211). */}
        <WeighInNoteScan unit={settings.unit ?? DEFAULT_WEIGHT_UNIT} onSaved={savedBy(setScanSaves)} active={onScreen} weighInsSaved={formSaves} />
        {/* In the app (#3210), closed until wanted: it is several screens long, and the weigh-in is the everyday entry. */}
        <View ref={recording} style={styles.section}>
          <Button label="Record measurements" variant="secondary" expanded={measuring} onPress={() => setMeasuring((m) => !m)} />
          {measuring ? <MeasurementsForm settings={settings} onSaved={onSaved} active={onScreen} /> : null}
        </View>
        <Button label="Physique settings on the web" variant="secondary" opensBrowser onPress={() => openWeb(PHYSIQUE_SETTINGS_PATH)} />
      </Section>

      <Section title="Findings" styles={styles}>
        {view.findings.length === 0 ? <Text style={styles.text}>{view.noFindingsText}</Text> : null}
        {view.findings.map((finding, index) => (
          <Finding key={finding.id} finding={finding} rank={index + 1} styles={styles} />
        ))}
        {view.notes.map((note) => (
          <Text key={note} style={styles.muted}>
            {note}
          </Text>
        ))}
      </Section>

      <Section title="Body map" styles={styles}>
        <PhysiqueBodyMap regions={view.regions} findings={view.findings} />
      </Section>

      <Section title="Checks" styles={styles}>
        {view.checks.map((check) => (
          <Text key={check.id} style={styles.text}>
            <Text style={styles.strong}>{check.label}:</Text> {check.text}
          </Text>
        ))}
      </Section>

      <Section title="All areas" styles={styles}>
        {view.rows.map((row) => (
          <Area key={row.kind} row={row} styles={styles} />
        ))}
        {/* Each area's change over time is charted in History (#3366). */}
        <Button label="Measurement history" variant="secondary" onPress={() => router.navigate('/history?tab=measurements')} />
      </Section>

      <Section title="What’s missing" styles={styles}>
        {view.missing.length === 0 ? (
          <Text style={styles.text}>{PHYSIQUE_NOTHING_MISSING}</Text>
        ) : (
          view.missing.map((m) => (
            <Text key={`${m.kind}|${m.side}|${m.reason}`} style={styles.text}>
              <Text style={styles.strong}>{m.label}:</Text> {missingText(m)}
            </Text>
          ))
        )}
      </Section>
    </>
  );
}

function Finding({ finding, rank, styles }: { finding: PhysiqueFindingView; rank: number; styles: Styles }) {
  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.cardTitle}>
        {rank}. {finding.title}
      </Text>
      <Text style={styles.muted}>{finding.checkLabel}</Text>
      <Text style={styles.text}>{finding.summary}</Text>
      <Text style={styles.muted}>
        Reference: {finding.reference}. Source:{' '}
        {sourceParts(finding.source).map((part, i) =>
          part.isUrl ? (
            <Text key={i} accessibilityRole="link" style={styles.link} onPress={() => openInBrowser(part.text)}>
              {part.text}
            </Text>
          ) : (
            part.text
          ),
        )}
      </Text>
      {finding.note === null ? null : <Text style={styles.muted}>{finding.note}</Text>}
      {finding.focus.length === 0 ? (
        <Text style={styles.muted}>{noFocusAreaText(finding.title)}</Text>
      ) : (
        finding.focus.map((offer) => <FocusOffer key={offer.area} offer={offer} styles={styles} />)
      )}
    </View>
  );
}

/** A finding's focus offer: a new block for the area, filled in on Focus work, or the one it has (#3377). */
function FocusOffer({ offer: { area, block }, styles }: { offer: PhysiqueFocusOffer; styles: Styles }) {
  if (block === null) {
    return <Button label={`Start a ${area} focus block`} onPress={() => router.push({ pathname: '/programs/focus', params: { area } })} />;
  }
  return (
    <>
      <Text style={styles.text}>{focusBlockText(area, block)}</Text>
      <Button
        label={`Open the ${area} focus block`}
        variant="secondary"
        onPress={() => router.push({ pathname: '/programs/focus', params: { block: block.id } })}
      />
    </>
  );
}

/** One area's newest figures, each with its date; the web table's row, stacked to fit a phone. */
function Area({ row, styles }: { row: PhysiqueTableRowView; styles: Styles }) {
  const figures = [
    ['Newest', row.newest],
    ['Left', row.left],
    ['Right', row.right],
    ['Against frame', row.frame],
    ...row.ratios.map((ratio) => ['Ratio', ratio]),
  ].filter(([, value]) => value !== null);
  return (
    <View testID={`all-areas-${row.kind}`} style={styles.area}>
      <Text style={[styles.text, styles.strong]}>{row.label}</Text>
      {figures.length === 0 ? <Text style={styles.muted}>No measurements yet</Text> : null}
      {figures.map(([name, value]) => (
        <Text key={`${name}|${value}`} style={styles.text}>
          {name}: {value}
        </Text>
      ))}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // The last button stays clear of Android's three-button navigation bar, which the app draws under.
    page: { gap: 24, paddingBottom: 32 },
    section: { gap: 12 },
    notice: { gap: 12 },
    refreshFailed: {
      gap: 8,
      paddingHorizontal: 24,
      paddingVertical: 12,
      backgroundColor: theme.colorSurface,
      borderBottomWidth: 1,
      borderColor: theme.colorBorderStrong,
    },
    // Laid over the page, so the findings don't jump down and back on every return to the app.
    refreshing: {
      position: 'absolute',
      top: 8,
      alignSelf: 'center',
      zIndex: 1,
      paddingHorizontal: 16,
      paddingVertical: 8,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.colorBorderStrong,
      backgroundColor: theme.colorSurface,
      fontSize: 14,
      color: theme.colorText,
    },
    heading: { fontSize: 20, fontWeight: 'bold', color: theme.colorTextHeading },
    card: {
      backgroundColor: theme.colorSurface,
      borderColor: theme.colorBorderStrong,
      borderWidth: 1,
      borderRadius: 8,
      padding: 16,
      gap: 8,
    },
    cardTitle: { fontSize: 18, fontWeight: '600', color: theme.colorTextHeading },
    area: { gap: 2, borderBottomWidth: 1, borderColor: theme.colorBorderStrong, paddingBottom: 8 },
    text: { fontSize: 16, color: theme.colorText },
    strong: { fontWeight: '600' },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    link: { color: theme.colorAccentText, textDecorationLine: 'underline' },
    error: { fontSize: 14, color: theme.colorErrorText },
  });
}
