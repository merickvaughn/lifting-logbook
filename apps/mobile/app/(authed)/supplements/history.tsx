import { localToday } from '@lifting-logbook/core';
import type { SupplementAsOfResponse, SupplementChange } from '@lifting-logbook/types';
import { describeChanges, dosesText, formatDay, isIsoDay, restorableSeqs, shortDay, type Stack as SupplementStack } from '@lifting-logbook/view-models/supplements';
import { Stack, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { TextField } from '../../../components/TextField';
import { useApiClient } from '../../../api';
import { dateKeyboard } from '../../../lib/dateKeyboard';
import { logSupplementError } from '../../../lib/logSupplementError';
import { supplementsChanged } from '../../../lib/supplementsChanged';
import { useSupplements } from '../../../lib/useSupplements';
import { useTheme } from '../../../theme';

/** The change log is read this many changes at a time, as on the web. */
const HISTORY_PAGE = 200;

const LOAD_ERROR = 'Couldn’t load the history. Go back and try again in a moment.';

type Removal = Extract<SupplementChange, { type: 'removed' }>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Supplement history on the phone (#3306), the web's History dialog (#1378): the stack at the end
 * of any date, replayed from the change log, and the log newest first, a page at a time, with
 * Restore on a removal that can still be undone. `?date=YYYY-MM-DD` opens it at that date, today
 * by default.
 */
export default function SupplementHistoryScreen() {
  const { scheme } = useTheme();
  const params = useLocalSearchParams<{ date?: string | string[] }>();
  const asked = one(params.date);
  const state = useSupplements();
  return (
    <Screen testID="supplement-history-screen" align={state.status === 'loaded' ? 'start' : 'center'}>
      <Stack.Screen options={{ title: 'Supplement history' }} />
      {state.status === 'loaded' ?
        <History stack={state.stack} initialDate={isIsoDay(asked) ? asked : undefined} />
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

function History({ stack, initialDate }: { stack: SupplementStack; initialDate: string | undefined }) {
  const { theme } = useTheme();
  const client = useApiClient();
  const today = useMemo(() => localToday(), []);
  // What the date field holds, and the last whole date it held, which is the one shown.
  const [draft, setDraft] = useState(initialDate ?? today);
  const [date, setDate] = useState(initialDate ?? today);
  const [asOf, setAsOf] = useState<{ date: string; data: SupplementAsOfResponse }>();
  const [asOfVersion, setAsOfVersion] = useState(0);
  const [asOfError, setAsOfError] = useState<string>();
  // The loaded log by `seq`, so pages and re-reads can overlap without listing a change twice.
  const [log, setLog] = useState<ReadonlyMap<number, SupplementChange>>(new Map());
  const [logLoaded, setLogLoaded] = useState(false);
  const [logError, setLogError] = useState<string>();
  const [exhausted, setExhausted] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [earlierError, setEarlierError] = useState<string>();
  const [restoring, setRestoring] = useState<number | null>(null);
  const [restoreError, setRestoreError] = useState<string>();
  // What the last restore did. The list under this screen says it to a screen reader as it reads the stack again.
  const [restoredText, setRestoredText] = useState<string>();
  // The stack a restore returned, until the re-read brings a newer `stack`.
  const [restored, setRestored] = useState<{ against: SupplementStack; stack: SupplementStack }>();
  const asOfRequest = useRef(0);
  // `restoring` and `loadingEarlier` disable their buttons only from the next render; these stop a second quick tap.
  const restoringNow = useRef(false);
  const loadingEarlierNow = useRef(false);

  const current = restored?.against === stack ? restored.stack : stack;
  const merge = (page: readonly SupplementChange[]) =>
    setLog((prev) => {
      const next = new Map(prev);
      for (const c of page) next.set(c.seq, c);
      return next;
    });

  useEffect(() => {
    let live = true;
    client.fetchSupplementChanges({ limit: HISTORY_PAGE }).then(
      (page) => {
        if (!live) return;
        merge(page);
        setExhausted(page.length < HISTORY_PAGE);
        setLogLoaded(true);
      },
      (err: unknown) => {
        if (!live) return;
        logSupplementError('historyLoad', err, { part: 'changes' });
        setLogError(LOAD_ERROR);
      },
    );
    return () => {
      live = false;
    };
  }, [client]);

  // Only the latest request for a date is shown: an earlier one that answers late is dropped.
  useEffect(() => {
    const request = ++asOfRequest.current;
    client.fetchSupplementsAsOf(date).then(
      (data) => {
        if (request !== asOfRequest.current) return;
        setAsOf({ date, data });
        setAsOfError(undefined);
      },
      (err: unknown) => {
        if (request !== asOfRequest.current) return;
        logSupplementError('historyLoad', err, { part: 'asOf', date });
        setAsOfError(LOAD_ERROR);
      },
    );
  }, [client, date, asOfVersion]);

  const changes = useMemo(() => [...log.values()], [log]);
  const words = useMemo(() => describeChanges(changes, current.items), [changes, current.items]);
  const restorable = useMemo(() => restorableSeqs(changes, current), [changes, current]);
  const newestFirst = useMemo(() => [...changes].sort((a, b) => b.seq - a.seq), [changes]);
  const shown = asOf?.date === date ? asOf.data : undefined;

  async function restore(change: Removal) {
    if (restoringNow.current) return;
    restoringNow.current = true;
    setRestoring(change.seq);
    setRestoreError(undefined);
    setRestoredText(undefined);
    let ok = false;
    try {
      setRestored({ against: stack, stack: await client.restoreSupplementItem(change.item.id, localToday()) });
      ok = true;
    } catch (err) {
      logSupplementError('restoreItem', err, { itemId: change.item.id });
      setRestoreError(`Couldn’t restore ${change.item.name}. Try again in a moment.`);
    } finally {
      restoringNow.current = false;
      setRestoring(null);
    }
    if (!ok) return;
    const said = `Restored ${change.item.name}.`;
    setRestoredText(said);
    supplementsChanged(said);
    setAsOfVersion((v) => v + 1);
    try {
      merge(await client.fetchSupplementChanges({ limit: HISTORY_PAGE }));
    } catch (err) {
      logSupplementError('historyLoad', err, { part: 'changes' });
      setLogError(LOAD_ERROR);
    }
  }

  async function loadEarlier() {
    if (loadingEarlierNow.current) return;
    loadingEarlierNow.current = true;
    setLoadingEarlier(true);
    const beforeSeq = Math.min(...log.keys());
    try {
      const page = await client.fetchSupplementChanges({ beforeSeq, limit: HISTORY_PAGE });
      merge(page);
      setEarlierError(undefined);
      if (page.length < HISTORY_PAGE) setExhausted(true);
    } catch (err) {
      logSupplementError('historyLoadEarlier', err, { beforeSeq });
      setEarlierError('Couldn’t load earlier changes. Try again in a moment.');
    } finally {
      loadingEarlierNow.current = false;
      setLoadingEarlier(false);
    }
  }

  const active = shown?.items.filter((i) => i.status === 'active') ?? [];
  const before = shown !== undefined && shown.firstChangeDate !== null && date < shown.firstChangeDate;
  const text = { fontSize: 16, color: theme.colorText } as const;
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;
  const alert = (message: string | undefined) =>
    message === undefined ? null : (
      <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
        {message}
      </Text>
    );
  const heading = (title: string) => (
    <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: theme.colorTextHeading }}>
      {title}
    </Text>
  );

  return (
    <View style={{ gap: 16 }}>
      <Text style={muted}>Every change is kept: see what you were on for any date, and bring back anything you removed.</Text>

      <Card testID="supplement-history-on">
        {heading('What was I on?')}
        <TextField
          label="Date"
          value={draft}
          placeholder="YYYY-MM-DD"
          keyboardType={dateKeyboard()}
          maxLength={10}
          onChangeText={(v) => {
            setDraft(v);
            if (isIsoDay(v)) setDate(v);
          }}
        />
        {asOfError ?
          alert(asOfError)
        : !shown ?
          <Text style={muted}>Loading…</Text>
        : shown.firstChangeDate === null ?
          <Text style={[muted, { fontStyle: 'italic' }]}>Nothing has been logged yet, so there’s no history to show.</Text>
        : <>
            <Text style={text}>
              {active.length} item{active.length === 1 ? '' : 's'} active at the end of {formatDay(date)}.
              {before ? ` History starts on ${formatDay(shown.firstChangeDate)}.` : ''}
            </Text>
            {active.map((item) => (
              <Text key={item.id} style={text}>
                <Text style={{ fontWeight: '600' }}>{item.name}</Text> — {dosesText(item, shown.dayTypes)}
              </Text>
            ))}
            {shown.anomalies.length > 0 ? <Text style={muted}>Some changes couldn’t be replayed, so this list may be incomplete.</Text> : null}
          </>
        }
      </Card>

      <Card testID="supplement-history-changes">
        {heading('Changes')}
        {restoredText === undefined ? null : (
          <Text style={{ fontSize: 16, fontWeight: '600', color: theme.colorSuccessText }}>{restoredText}</Text>
        )}
        {alert(restoreError)}
        {alert(logError)}
        {!logLoaded ?
          logError ? null : <Text style={muted}>Loading…</Text>
        : newestFirst.length === 0 ?
          <Text style={[muted, { fontStyle: 'italic' }]}>No changes yet.</Text>
        : newestFirst.map((c) => {
            const w = words.get(c.seq);
            return (
              <View
                key={c.seq}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderBottomWidth: 1, borderColor: theme.colorBorder }}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={muted}>{shortDay(c.date, today)}</Text>
                  <Text style={text}>
                    <Text style={{ fontWeight: '700' }}>{w?.verb}</Text> {w?.object}
                  </Text>
                  {c.type === 'added' && c.note ? <Text style={[muted, { fontStyle: 'italic' }]}>{c.note}</Text> : null}
                </View>
                {c.type === 'removed' && restorable.has(c.seq) ?
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Restore ${c.item.name}`}
                    accessibilityState={{ disabled: restoring !== null }}
                    disabled={restoring !== null}
                    onPress={() => void restore(c)}
                    style={({ pressed }) => ({
                      minHeight: 48,
                      paddingHorizontal: 14,
                      justifyContent: 'center',
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: theme.colorBorderStrong,
                      backgroundColor: pressed ? theme.colorSurfaceAlt : theme.colorSurface,
                    })}
                  >
                    <Text style={{ fontSize: 14, fontWeight: '600', color: restoring !== null ? theme.colorTextMuted : theme.colorText }}>
                      {restoring === c.seq ? 'Restoring…' : 'Restore'}
                    </Text>
                  </Pressable>
                : null}
              </View>
            );
          })
        }
        {logLoaded && !exhausted ?
          <Button
            label={loadingEarlier ? 'Loading earlier changes…' : 'Show earlier changes'}
            variant="secondary"
            disabled={loadingEarlier}
            onPress={() => void loadEarlier()}
          />
        : null}
        {alert(earlierError)}
      </Card>
    </View>
  );
}
