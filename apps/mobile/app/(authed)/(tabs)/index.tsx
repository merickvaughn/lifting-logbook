import type { BodyWeightResponse } from '@lifting-logbook/types';
import { router, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../../api';
import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { ComplianceLine } from '../../../components/Compliance';
import { LengthCard } from '../../../components/LengthCard';
import { ListRow } from '../../../components/ListRow';
import { LoadState } from '../../../components/LoadState';
import { MacrocycleGrid } from '../../../components/MacrocycleGrid';
import { Screen } from '../../../components/Screen';
import { UpNextCard } from '../../../components/UpNextCard';
import { WeighInForm } from '../../../components/WeighInForm';
import { loadDashboard, quickLinks, type DashboardResult } from '../../../lib/dashboard';
import { openWeb } from '../../../lib/openWeb';
import { onProgramsChanged } from '../../../lib/programsChanged';
import { useCompliance } from '../../../lib/useCompliance';
import { useLatestRequest } from '../../../lib/useLatestRequest';
import { useUserSettings } from '../../../lib/useUserSettings';
import { useTheme, type Theme } from '../../../theme';

type Latest =
  | { status: 'loading' }
  | { status: 'loaded'; weighIn: BodyWeightResponse | null }
  | { status: 'error' };

type DashboardView =
  | { status: 'loading' }
  /** `stale`: a read on coming back failed, so what's shown is the last read. */
  | { status: 'loaded'; result: DashboardResult; stale?: boolean }
  | { status: 'error' };

/**
 * The card's body keeps this height in every state, its error with Retry being the tallest, so
 * what is under the card doesn't move when the weigh-in arrives (#3122).
 */
const WEIGH_IN_BODY_MIN_HEIGHT = 112;

/**
 * The Today tab, the signed-in home screen: the web dashboard's Up next card, so the next
 * workout's Start is on the first screen, then the latest weigh-in, then the macrocycle grid
 * (#3195). The weigh-in card records a weigh-in itself, where a lifter first looks for it (#2998),
 * today's or an earlier day's (#3001). The workout and Physique are tabs, and Sign out is under
 * More (#3128).
 */
export default function HomeScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const [latest, setLatest] = useState<Latest>({ status: 'loading' });
  const requests = useLatestRequest();
  // The form saves in the lifter's unit, so it waits for it rather than guess.
  const settings = useUserSettings();

  const load = useCallback(() => {
    const id = requests.begin();
    setLatest({ status: 'loading' });
    client.fetchLatestBodyWeight().then(
      (weighIn) => requests.isLatest(id) && setLatest({ status: 'loaded', weighIn }),
      () => requests.isLatest(id) && setLatest({ status: 'error' }),
    );
  }, [client, requests]);

  const [dashboard, setDashboard] = useState<DashboardView>({ status: 'loading' });
  const dashboardRequests = useLatestRequest();
  // `fresh` shows the spinner: the first read and Retry. Coming back to the tab reads again behind
  // what is shown, so the screen doesn't jump while a workout logged on the Workout tab arrives; if
  // that read fails, what is shown stays, marked stale, with a Retry that reads behind it again.
  const loadDashboardView = useCallback(
    (fresh: boolean) => {
      const id = dashboardRequests.begin();
      if (fresh) setDashboard({ status: 'loading' });
      loadDashboard(client).then(
        (result) => dashboardRequests.isLatest(id) && setDashboard({ status: 'loaded', result }),
        () =>
          dashboardRequests.isLatest(id) &&
          setDashboard((prev) => (fresh || prev.status !== 'loaded' ? { status: 'error' } : { ...prev, stale: true })),
      );
    },
    [client, dashboardRequests],
  );
  const startLogging = useCallback(() => router.navigate('/workout'), []);
  const openNextMacrocycle = useCallback(() => router.push('/next-macrocycle'), []);

  // Read again on coming back from another screen: home stays mounted under the other tabs, and
  // Physique records weigh-ins (#2882) and the Workout tab logs sets. Another screen's path doesn't read.
  const shown = usePathname() === '/';
  // Whether the dashboard was read before, so only the first read shows the spinner.
  const readOnce = useRef(false);
  useEffect(() => {
    if (!shown) return;
    load();
    return requests.invalidate;
  }, [load, shown, requests]);
  // A program switch makes what's shown another program's, so the next read starts afresh: a
  // failed one then says so, rather than keep the old program's Up next marked stale (#3476).
  // Shown, it reads now; hidden under Programs, on coming back.
  const shownRef = useRef(shown);
  useEffect(() => {
    shownRef.current = shown;
  }, [shown]);
  useEffect(
    () =>
      onProgramsChanged(() => {
        readOnce.current = false;
        if (shownRef.current) {
          loadDashboardView(true);
          readOnce.current = true;
        }
      }),
    [loadDashboardView],
  );
  // Compliance too, since a workout logged or the goal saved elsewhere changes it (#3489).
  const compliance = useCompliance();
  const { reload: reloadCompliance } = compliance;
  useEffect(() => {
    if (shown) reloadCompliance();
  }, [shown, reloadCompliance]);
  useEffect(() => {
    if (!shown) return;
    loadDashboardView(!readOnce.current);
    readOnce.current = true;
    // Back from the browser, where Details and the quick links go, read again behind what's shown:
    // the lifter may have logged a workout or started the next macrocycle there.
    let left = false;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') left = true;
      if (next === 'active' && left) {
        left = false;
        loadDashboardView(false);
        // A workout skipped or a goal saved on the web changes compliance too (#3490 review).
        reloadCompliance();
      }
    });
    return () => {
      dashboardRequests.invalidate();
      subscription.remove();
    };
  }, [loadDashboardView, shown, dashboardRequests, reloadCompliance]);

  // The unit too, since Settings → Units can change it (#3179). The hook reads it on mount, so
  // only a return reads it again: being shown after having been hidden, which includes a first
  // showing when Today mounted under another screen (a link straight to Settings → Units).
  const { reload: reloadSettings } = settings;
  const wasHidden = useRef(false);
  useEffect(() => {
    if (!shown) {
      wasHidden.current = true;
      return;
    }
    if (wasHidden.current) reloadSettings();
    wasHidden.current = false;
  }, [shown, reloadSettings]);

  return (
    <Screen testID="home-screen" align="start">
      {dashboard.status === 'loaded' && dashboard.stale && (
        <Card testID="dashboard-stale" style={styles.card}>
          <Text style={styles.body}>Couldn’t refresh your macrocycle, so this may be out of date.</Text>
          <Button label="Retry" variant="secondary" onPress={() => loadDashboardView(false)} />
        </Card>
      )}
      {dashboard.status === 'loaded' && dashboard.result.kind === 'dashboard' && dashboard.result.upNext && (
        <View style={styles.card}>
          <UpNextCard
            macrocycleNum={dashboard.result.macrocycleNum}
            upNext={dashboard.result.upNext}
            today={dashboard.result.today}
            onStart={startLogging}
          />
        </View>
      )}
      <Card testID="weigh-in-card" style={styles.card}>
        <Text style={styles.label}>Latest weigh-in</Text>
        <View testID="weigh-in-body" style={styles.cardBody}>
          {latest.status !== 'loaded' ? (
            <LoadState
              status={latest.status}
              loadingLabel="Loading your latest weigh-in"
              errorMessage="Couldn’t load your latest weigh-in. Check your connection and try again."
              onRetry={load}
            />
          ) : latest.weighIn ? (
            <Text style={styles.value}>
              {latest.weighIn.weight} {latest.weighIn.unit} on {latest.weighIn.date}
            </Text>
          ) : (
            <Text style={styles.body}>No weigh-ins yet.</Text>
          )}
        </View>
        {settings.status === 'loaded' ? (
          <WeighInForm unit={settings.unit} onSaved={load} active={shown} />
        ) : (
          <LoadState
            status={settings.status}
            loadingLabel="Loading your weight unit"
            errorMessage="Couldn’t load your weight unit, so you can’t record a weigh-in yet. Check your connection and try again."
            onRetry={settings.reload}
          />
        )}
      </Card>
      {dashboard.status !== 'loaded' ? (
        <LoadState
          status={dashboard.status}
          loadingLabel="Loading your macrocycle"
          errorMessage="Couldn’t load your macrocycle. Check your connection and try again."
          onRetry={() => loadDashboardView(true)}
        />
      ) : dashboard.result.kind === 'none' ? (
        <Card testID="no-macrocycle">
          {dashboard.result.hasTrainingMaxes ? (
            <>
              <Text style={styles.body}>No macrocycle is under way. Start the next one, or choose a program first.</Text>
              {/* As the web's start page offers it to a lifter with training maxes (#3450). */}
              <Button label="Start your next macrocycle" onPress={openNextMacrocycle} />
              <Button label="Choose a program" variant="secondary" onPress={() => router.push('/programs')} />
            </>
          ) : (
            <>
              <Text style={styles.body}>You haven’t set up a program yet. Get started to choose one and enter your lifts.</Text>
              <Button label="Get started" onPress={() => router.push('/onboarding')} />
            </>
          )}
        </Card>
      ) : (
        <>
          {!dashboard.result.upNext && (
            <Card testID="all-done" style={styles.card}>
              <Text style={styles.body}>
                Every workout in Macrocycle {dashboard.result.macrocycleNum} is logged or skipped.
              </Text>
              <Button label="Start the next macrocycle" variant="secondary" onPress={openNextMacrocycle} />
            </Card>
          )}
          {/* Where the web dashboard has it: under Up next, above the quick links (#3489). */}
          <ComplianceLine state={compliance.state} />
          <View testID="quick-links" style={styles.nav}>
            {/* Above the grid, as on the web, so they aren't below every week (#3198 usability run). */}
            <Text accessibilityRole="header" style={styles.label}>
              Your training
            </Text>
            <View>
              {quickLinks(dashboard.result.macrocycleNum).map((link) =>
                'web' in link ? (
                  <ListRow key={link.label} label={link.label} detail="On the web" opensBrowser onPress={() => openWeb(link.web)} />
                ) : (
                  <ListRow key={link.label} label={link.label} onPress={() => router.push(link.href)} />
                ),
              )}
            </View>
          </View>
          <MacrocycleGrid
            // A new macrocycle mounts a fresh grid, so the weeks opened or closed in the last one don't carry over.
            key={dashboard.result.macrocycleNum}
            macrocycleNum={dashboard.result.macrocycleNum}
            weeks={dashboard.result.weeks}
            unit={dashboard.result.unit}
            mesocycleWeeks={dashboard.result.mesocycleWeeks}
            upNextWorkoutNum={dashboard.result.upNext?.cell.workoutNum}
            upNextUnderWay={dashboard.result.upNext?.underWay}
            onStart={startLogging}
          />
          {dashboard.result.muscleSettingsFailed && (
            <Text style={styles.muted}>Your muscle settings didn’t load, so lifts are counted by their built-in muscles.</Text>
          )}
          {dashboard.result.customLiftsFailed && (
            <Text style={styles.muted}>Your custom lifts didn’t load, so a custom lift shows by its id and isn’t counted.</Text>
          )}
          {dashboard.result.unlistedLogged.length > 0 && (
            <Text style={styles.muted}>
              Not in any week above, so not counted:{' '}
              {dashboard.result.unlistedLogged
                .map(({ workoutNum, sets }) => `workout ${workoutNum} (${sets} ${sets === 1 ? 'set' : 'sets'} logged)`)
                .join(', ')}
              .
            </Text>
          )}
          {dashboard.result.length && (
            // Below the weeks it changes (#3449).
            <LengthCard macrocycleNum={dashboard.result.macrocycleNum} length={dashboard.result.length} />
          )}
          {/* The web dashboard's Next macrocycle card, shown while a macrocycle runs (#1862, #3450). */}
          <Card testID="next-macrocycle-card" style={styles.nextCard}>
            <Text accessibilityRole="header" style={styles.label}>
              Next macrocycle
            </Text>
            <Text style={styles.body}>
              Finished with this one? Review what the next macrocycle starts with, change the program, your training maxes or the start
              date, then start it.
            </Text>
            <Button label="Start next macrocycle…" variant="secondary" onPress={openNextMacrocycle} />
          </Card>
        </>
      )}
      {/* Light status-bar content on the dark theme, dark content on the light one. */}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    body: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    card: { marginBottom: 24 },
    cardBody: { minHeight: WEIGH_IN_BODY_MIN_HEIGHT, justifyContent: 'center' },
    label: { fontSize: 14, fontWeight: '600', color: theme.colorTextMuted },
    value: { fontSize: 20, fontWeight: '600', color: theme.colorText },
    nav: { marginBottom: 24, gap: 8 },
    nextCard: { marginTop: 24, gap: 8 },
  });
}
