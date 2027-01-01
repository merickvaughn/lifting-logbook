import {
  LEGITIMATE_REASONS_NOTE,
  complianceDetail,
  complianceSummary,
  type ComplianceSummary,
} from '@lifting-logbook/view-models';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { workoutDetailHref } from '../lib/dashboard';
import type { ComplianceState } from '../lib/useCompliance';
import { useTheme } from '../theme';
import { Button } from './Button';
import { Card } from './Card';

/** Settings, Schedule with the goal brought into sight (#3489). */
export const GOAL_HREF: Href = { pathname: '/settings/schedule', params: { show: 'goal' } };

/** The verdict under the figure, in words; its colour only repeats them. */
function Verdict({ summary }: { summary: ComplianceSummary }) {
  const { theme } = useTheme();
  return (
    <Text style={{ fontSize: 14, color: summary.meetsGoal ? theme.colorSuccessText : theme.colorWarnText }}>
      {summary.verdict}
    </Text>
  );
}

/**
 * The Today tab's one line of compliance (#3489, requirement-322), as the web dashboard's: the
 * figure against the goal and whether it meets it, opening History, where the breakdown is. Nothing
 * while it loads, when it fails, or when no workout was due (rule-331), as on the web.
 */
export function ComplianceLine({ state }: { state: ComplianceState }) {
  const { theme } = useTheme();
  const summary = state.status === 'loaded' ? complianceSummary(state.compliance) : null;
  if (!summary) return null;
  return (
    <Pressable
      testID="compliance-line"
      accessibilityRole="button"
      accessibilityLabel={`${summary.text}. ${summary.verdict}`}
      accessibilityHint="Opens History, with why workouts were skipped"
      onPress={() => router.navigate('/history')}
      style={({ pressed }) => ({
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 8,
        marginBottom: 24,
        backgroundColor: pressed ? theme.colorSurfaceAlt : 'transparent',
      })}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 16, color: theme.colorText }}>{summary.text}</Text>
        <Verdict summary={summary} />
      </View>
      <Text importantForAccessibility="no" style={{ fontSize: 20, color: theme.colorTextMuted }}>
        ›
      </Text>
    </Pressable>
  );
}

/**
 * Program compliance on History (#3489, requirement-323 and 324), as the web's section: the
 * quarter's figure against the goal, the misses and how many were legitimate, a way to the goal,
 * then each skip reason's count over all programs, with a note on a legitimate reason that recurs.
 * The missed workouts (#3492, requirement-353) and the reasons are each behind a button, so the
 * History views stay near the top of a phone's screen. `programs` names the missed workouts' programs.
 */
export function ComplianceCard({
  state,
  programs,
  onRetry,
}: {
  state: ComplianceState;
  programs: readonly { id: string; name: string }[];
  onRetry: () => void;
}) {
  const { theme } = useTheme();
  const [missedOpen, setMissedOpen] = useState(false);
  const [reasonsOpen, setReasonsOpen] = useState(false);
  const text = { fontSize: 16, color: theme.colorText } as const;
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;

  let body;
  if (state.status === 'loading') body = <Text style={muted}>Loading your compliance…</Text>;
  else if (state.status === 'error') {
    body = (
      <>
        <Text style={text}>We couldn’t load your compliance just now.</Text>
        <Button label="Retry" variant="secondary" accessibilityLabel="Retry compliance" onPress={onRetry} />
      </>
    );
  } else {
    const detail = complianceDetail(state.compliance, programs);
    body = (
      <>
        {state.stale ? (
          <>
            <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorWarnText }}>
              Couldn’t refresh your compliance, so this may be out of date.
            </Text>
            <Button label="Retry" variant="secondary" accessibilityLabel="Retry compliance" onPress={onRetry} />
          </>
        ) : null}
        {detail.summary ? (
          <View style={{ gap: 2 }}>
            <Text style={{ fontSize: 18, fontWeight: '600', color: theme.colorText }}>{detail.summary.text}</Text>
            <Verdict summary={detail.summary} />
          </View>
        ) : null}
        <Text style={text}>{detail.counts}</Text>
        {state.compliance.missed > 0 && detail.reasons.length === 0 ? (
          // Without it, a lifter looking for why looks for a list that isn't there (#3490 usability test).
          <Text style={text}>No reason was given for the missed workouts.</Text>
        ) : null}
        {detail.missed.length > 0 ? (
          <>
            <Button
              label={missedOpen ? 'Hide the missed workouts' : 'Which workouts were missed'}
              variant="secondary"
              expanded={missedOpen}
              onPress={() => setMissedOpen((o) => !o)}
            />
            {missedOpen ? (
              <View testID="compliance-missed" style={{ gap: 8 }}>
                {detail.missed.map((m) => {
                  const lines = (
                    <>
                      <Text style={{ ...text, fontWeight: '600' }}>{m.date}</Text>
                      <Text style={m.opens ? { ...text, color: theme.colorAccentText, textDecorationLine: 'underline' } : text}>
                        {m.workout}
                      </Text>
                      <Text style={muted}>{m.status}</Text>
                    </>
                  );
                  const row = { gap: 2, borderTopWidth: 1, borderColor: theme.colorBorder, paddingTop: 8 } as const;
                  const opens = m.opens;
                  return opens ? (
                    <Pressable
                      key={m.key}
                      accessibilityRole="link"
                      accessibilityLabel={`${m.date}, ${m.workout}, ${m.status}`}
                      accessibilityHint="Opens the workout"
                      onPress={() => router.push(workoutDetailHref(opens.macrocycleNum, opens.workoutNum))}
                      style={({ pressed }) => ({ ...row, minHeight: 48, backgroundColor: pressed ? theme.colorSurfaceAlt : 'transparent' })}
                    >
                      {lines}
                    </Pressable>
                  ) : (
                    <View key={m.key} accessible accessibilityLabel={`${m.date}, ${m.workout}, ${m.status}`} style={row}>
                      {lines}
                    </View>
                  );
                })}
                {detail.missedNote ? <Text style={muted}>{detail.missedNote}</Text> : null}
              </View>
            ) : null}
          </>
        ) : null}
        <Button label="Change your goal" variant="secondary" onPress={() => router.push(GOAL_HREF)} />
        {detail.reasons.length > 0 ? (
          <>
            <Button
              label={reasonsOpen ? 'Hide why workouts were skipped' : 'Why workouts were skipped'}
              variant="secondary"
              expanded={reasonsOpen}
              onPress={() => setReasonsOpen((o) => !o)}
            />
            {reasonsOpen ? (
              <View testID="compliance-reasons" style={{ gap: 12 }}>
                <Text accessibilityRole="header" style={{ fontSize: 16, fontWeight: '600', color: theme.colorText }}>
                  Why workouts were skipped, in all your programs since you started
                </Text>
                <Text style={muted}>{LEGITIMATE_REASONS_NOTE}</Text>
                {detail.reasons.map((r) => (
                  <View key={r.reason ?? 'none'} style={{ gap: 4, borderTopWidth: 1, borderColor: theme.colorBorder, paddingTop: 8 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
                      <Text style={{ ...text, flexShrink: 1 }}>
                        {r.label}
                        {r.legitimate ? <Text style={{ color: theme.colorTextMuted }}> (legitimate)</Text> : null}
                      </Text>
                      <Text style={text}>{r.count === 1 ? '1 workout' : `${r.count} workouts`}</Text>
                    </View>
                    {r.note ? <Text style={muted}>{r.note}</Text> : null}
                  </View>
                ))}
              </View>
            ) : null}
          </>
        ) : null}
      </>
    );
  }

  return (
    <Card testID="compliance-card">
      <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '600', color: theme.colorTextHeading }}>
        Program compliance
      </Text>
      {body}
    </Card>
  );
}
