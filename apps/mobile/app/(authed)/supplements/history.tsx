import { localToday } from '@lifting-logbook/core';
import type { SupplementAsOfResponse, SupplementChange } from '@lifting-logbook/types';
import { describeChanges, dosesText, formatDay, isIsoDay, restorableSeqs, shortDay, type Stack as SupplementStack } from '@lifting-logbook/view-models/supplements';
import { Stack, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { CompactButton } from '../../../components/CompactButton';
import { ErrorText } from '../../../components/ErrorText';
import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { TextField } from '../../../components/TextField';
import { useApiClient } from '../../../api';
import { dateKeyboard } from '../../../lib/dateKeyboard';
import { logSupplementError } from '../../../lib/logSupplementError';
import { one } from '../../../lib/routeParam';
import { supplementsChanged } from '../../../lib/supplementsChanged';
import { useSupplements } from '../../../lib/useSupplements';
import { useSingleFlight } from '../../../lib/useSingleFlight';
import { useTheme } from '../../../theme';

/** The change log is read this many changes at a time, as on the web. */
const HISTORY_PAGE = 200;

const LOAD_ERROR = 'Couldn’t load the history. Go back and try again in a moment.';

type Removal = Extract<SupplementChange, { type: 'removed' }>;

/**
 * Supplement history on the phone (#3306), the web's History dialog (#1378): the stack at the end
 * of any date, replayed from the change log, and the log newest first, a page at a time, with
 * Restore on a removal that can still be undone. `?date=YYYY-MM-DD` opens it at that date, today
 * by default.
 *
 * It reads the stack itself, as the details and form screens do, rather than share the list's: a
 * screen opened by a link has no list under it.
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
  // Bumped by a restore, so the stack as of the date is read again.
  const [asOfVersion, setAsOfVersion] = useState(0);
  // The loaded log by `seq`, so pages and re-reads can overlap without listing a change twice.
  const [log, setLog] = useState<ReadonlyMap<number, SupplementChange>>(new Map());
  const [logLoaded, setLogLoaded] = useState(false);
  const [logError, setLogError] = useState<string>();
  const [exhausted, setExhausted] = useState(false);
  const earlier = useSingleFlight();
  const [earlierError, setEarlierError] = useState<string>();
  const restoreOnce = useSingleFlight();
  const [restoring, setRestoring] = useState<number | null>(null);
  const [restoreError, setRestoreError] = useState<string>();
  // What the last restore did. The list under this screen says it to a screen reader as it reads the stack again.
  const [restoredText, setRestoredText] = useState<string>();
  // The stack a restore returned, until the re-read brings a newer `stack`.
  const [restored, setRestored] = useState<{ against: SupplementStack; stack: SupplementStack }>();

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

  const changes = useMemo(() => [...log.values()], [log]);
  const words = useMemo(() => describeChanges(changes, current.items), [changes, current.items]);
  const restorable = useMemo(() => restorableSeqs(changes, current), [changes, current]);
  const newestFirst = useMemo(() => [...changes].sort((a, b) => b.seq - a.seq), [changes]);
  async function restore(change: Removal) {
    let ok = false;
    await restoreOnce.run(async () => {
      setRestoring(change.seq);
      setRestoreError(undefined);
      setRestoredText(undefined);
      try {
        setRestored({ against: stack, stack: await client.restoreSupplementItem(change.item.id, localToday()) });
        ok = true;
      } catch (err) {
        logSupplementError('restoreItem', err, { itemId: change.item.id });
        setRestoreError(`Couldn’t restore ${change.item.name}. Try again in a moment.`);
      } finally {
        setRestoring(null);
      }
    });
    if (!ok) return;
    const said = `Restored ${change.item.name}.`;
    setRestoredText(said);
    supplementsChanged(said);
    setAsOfVersion((v) => v + 1);
    // Outside `run`, so the next Restore needn't wait for it: pages merge by `seq`, so reads can overlap.
    try {
      merge(await client.fetchSupplementChanges({ limit: HISTORY_PAGE }));
      setLogError(undefined);
      setLogLoaded(true);
    } catch (err) {
      // The restore worked and the log shown is still right, less this one change: only log it.
      logSupplementError('historyLoad', err, { part: 'changes' });
    }
  }

  const loadEarlier = () =>
    earlier.run(async () => {
      const beforeSeq = Math.min(...log.keys());
      try {
        const page = await client.fetchSupplementChanges({ beforeSeq, limit: HISTORY_PAGE });
        merge(page);
        setEarlierError(undefined);
        if (page.length < HISTORY_PAGE) setExhausted(true);
      } catch (err) {
        logSupplementError('historyLoadEarlier', err, { beforeSeq });
        setEarlierError('Couldn’t load earlier changes. Try again in a moment.');
      }
    });

  const text = { fontSize: 16, color: theme.colorText } as const;
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;

  return (
    <View style={{ gap: 16 }}>
      <Text style={muted}>Every change is kept: see what you were on for any date, and bring back anything you removed.</Text>

      <AsOfCard initialDate={initialDate ?? today} version={asOfVersion} />

      <Card testID="supplement-history-changes">
        <Heading title="Changes" />
        {restoredText === undefined ? null : (
          <Text style={{ fontSize: 16, fontWeight: '600', color: theme.colorSuccessText }}>{restoredText}</Text>
        )}
        <ErrorText text={restoreError} />
        <ErrorText text={logError} />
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
                  <CompactButton
                    label={restoring === c.seq ? 'Restoring…' : 'Restore'}
                    accessibilityLabel={`Restore ${c.item.name}`}
                    disabled={restoreOnce.busy}
                    onPress={() => void restore(c)}
                  />
                : null}
              </View>
            );
          })
        }
        {logLoaded && !exhausted ?
          <Button
            label={earlier.busy ? 'Loading earlier changes…' : 'Show earlier changes'}
            variant="secondary"
            disabled={earlier.busy}
            onPress={() => void loadEarlier()}
          />
        : null}
        <ErrorText text={earlierError} />
      </Card>
    </View>
  );
}

/**
 * What was I on: the stack at the end of a date. Its own component, so typing a date redraws this
 * card and not the change log beside it, which can run to hundreds of rows.
 */
function AsOfCard({ initialDate, version }: { initialDate: string; version: number }) {
  const { theme } = useTheme();
  const client = useApiClient();
  // What the date field holds, and the last whole date it held, which is the one shown.
  const [draft, setDraft] = useState(initialDate);
  const [date, setDate] = useState(initialDate);
  const [asOf, setAsOf] = useState<{ date: string; data: SupplementAsOfResponse }>();
  const [asOfError, setAsOfError] = useState<string>();
  const asOfRequest = useRef(0);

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
  }, [client, date, version]);

  const shown = asOf?.date === date ? asOf.data : undefined;
  const active = shown?.items.filter((i) => i.status === 'active') ?? [];
  const before = shown !== undefined && shown.firstChangeDate !== null && date < shown.firstChangeDate;
  const text = { fontSize: 16, color: theme.colorText } as const;
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;

  return (
    <Card testID="supplement-history-on">
      <Heading title="What was I on?" />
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
        <ErrorText text={asOfError} />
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
  );
}

function Heading({ title }: { title: string }) {
  const { theme } = useTheme();
  return (
    <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: theme.colorTextHeading }}>
      {title}
    </Text>
  );
}
