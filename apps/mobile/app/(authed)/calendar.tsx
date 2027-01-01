import { ApiClientError } from '@lifting-logbook/api-client';
import { rangeLabel } from '@lifting-logbook/core';
import type { FocusBlockResponse, FocusTarget } from '@lifting-logbook/types';
import { barPlacement, calendarRenewal, calendarWindow, focusLanes, withoutQueued } from '@lifting-logbook/view-models/calendar';
import { router } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { Button } from '../../components/Button';
import { BlockDetail, PhaseDetail, StretchDetail } from '../../components/calendar/Details';
import { BodyWeightRow, FocusLaneRow, Legend, MonthHeader, PhaseRow, ProgramRow, type Selection } from '../../components/calendar/Timeline';
import { ErrorRetry, LoadState } from '../../components/LoadState';
import { Screen, useShowView } from '../../components/Screen';
import { forgetIdempotencyKey, idempotencyKeyFor } from '../../lib/idempotencyKeys';
import { useCalendarBlocks, useCalendarContext, type CalendarContext } from '../../lib/useCalendar';
import { useTheme } from '../../theme';

/** The first element of a renewal's idempotency request, apart from Focus work's creates. */
const CALENDAR_RENEWAL = 'calendar-renewal';

/**
 * Calendar, opened from More (#3542): the web's `/calendar` (#1059) on the phone. The program's
 * phases, the diet and training phases, the weigh-ins and the focus blocks on one seven-month
 * timeline; tapping a bar shows its card under the timeline.
 */
export default function CalendarScreen() {
  const context = useCalendarContext();
  if (context.status !== 'loaded') {
    return (
      <Screen testID="calendar-screen">
        <LoadState
          status={context.status}
          loadingLabel="Loading the calendar"
          errorMessage="Couldn’t load your program for the calendar. Check your connection and try again."
          onRetry={context.reload}
        />
      </Screen>
    );
  }
  return <Calendar context={context.context} />;
}

function Calendar({ context }: { context: CalendarContext }) {
  const { theme } = useTheme();
  const client = useApiClient();
  const { today, blocks, loadFailed, reload, apply } = useCalendarBlocks();
  const [selection, setSelection] = useState<Selection | null>(null);
  /** What the last change did, said in the status line (#2452). */
  const [said, setSaid] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const view = calendarWindow(today);
  const lanes = blocks ? focusLanes(blocks, view) : [];
  const { phases, phaseStretches, bodyWeights, bodyWeightsFailed, unit } = context;
  const hasBars = phases.some((p) => barPlacement(p.start, p.end, view)) || lanes.length > 0;
  const selectedPhase = selection?.kind === 'phase' ? phases[selection.index] : undefined;
  const selectedBlock = selection?.kind === 'block' ? blocks?.find((b) => b.id === selection.id) : undefined;
  const selectedStretch = selection?.kind === 'stretch' ? phaseStretches?.find((s) => s.id === selection.id) : undefined;

  function select(next: Selection) {
    setSaid(null);
    setError(null);
    setSelection(next);
  }

  async function queue(block: FocusBlockResponse, area: FocusTarget) {
    if (held) return;
    setHeld(true);
    setError(null);
    // Only a new area picks lifts; the same area keeps this block's. A failed read picks from every lift.
    const owned =
      area === block.area ? undefined : (
        await client.fetchEquipment().then(
          (response) => response.equipment ?? undefined,
          (err: unknown) => {
            // fallback-covered-by: apps/mobile/calendar.test.tsx
            console.warn('[calendar] equipment read failed, picking from every lift', { series: block.series }, err);
            return undefined;
          },
        )
      );
    const request = calendarRenewal(block, area, owned);
    const keyed = [CALENDAR_RENEWAL, request];
    try {
      const created = await client.createFocusBlock(request, today, idempotencyKeyFor(keyed));
      forgetIdempotencyKey(keyed);
      // A repeat of a create stored without an answer returns the block already listed.
      apply((current) => [...current.filter((b) => b.id !== created.id), created]);
      setSaid(`Queued a focus block: ${created.area}, ${rangeLabel(created)}.`);
      await reload();
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 422) forgetIdempotencyKey(keyed);
      console.warn('[calendar] createFocusBlock failed', { series: block.series, area }, err);
      setError('Couldn’t queue the next focus block. Please try again.');
    } finally {
      setHeld(false);
    }
  }

  async function remove(block: FocusBlockResponse) {
    setError(null);
    try {
      // Deleting a queued block also stops the one it rolls from creating it again.
      await client.deleteFocusBlock(block.id);
      apply((current) => withoutQueued(current, block));
      setSelection(null);
      setSaid(`Removed the ${block.area} (${rangeLabel(block)}) focus block.`);
      await reload();
    } catch (err) {
      console.warn('[calendar] deleteFocusBlock failed', { blockId: block.id }, err);
      setError('Couldn’t remove this focus block. Please try again.');
    }
  }

  const text = { fontSize: 16, color: theme.colorText } as const;

  return (
    <Screen testID="calendar-screen" align="start">
      <Text style={text}>The program and focus blocks run on separate timelines.{hasBars ? ' Tap a bar for details.' : ''}</Text>

      <View style={{ gap: 12 }}>
        <MonthHeader view={view} today={today} />
        <ProgramRow
          phases={phases}
          view={view}
          today={today}
          selected={selection?.kind === 'phase' ? selection.index : null}
          onSelect={(index) => select({ kind: 'phase', index })}
          onChooseProgram={() => router.push('/programs')}
        />
        {(['diet', 'training'] as const).map((setting) => (
          <PhaseRow
            key={setting}
            setting={setting}
            stretches={phaseStretches}
            view={view}
            today={today}
            selectedId={selection?.kind === 'stretch' ? selection.id : null}
            onSelect={(id) => select({ kind: 'stretch', id })}
            onAdd={() => router.push('/settings/phases')}
          />
        ))}
        <BodyWeightRow entries={bodyWeights} failed={bodyWeightsFailed} view={view} today={today} unit={unit} />

        <Text accessibilityRole="header" style={{ marginTop: 8, fontSize: 20, fontWeight: '700', color: theme.colorTextHeading }}>
          Focus
        </Text>
        {lanes.map((lane) => (
          <FocusLaneRow
            key={lane.series}
            lane={lane}
            view={view}
            today={today}
            selectedId={selection?.kind === 'block' ? selection.id : null}
            onSelect={(id) => select({ kind: 'block', id })}
          />
        ))}
        {blocks && lanes.length === 0 ?
          <View style={{ gap: 8 }}>
            <Text style={text}>No focus blocks yet.</Text>
            <Button label="Add one in Programs" variant="secondary" onPress={() => router.push('/programs/focus')} />
          </View>
        : null}
        {!blocks && !loadFailed ? <Text style={text}>Loading focus blocks…</Text> : null}
        {loadFailed ?
          <ErrorRetry
            message={
              blocks ?
                // A refresh after a change or a new day: what's shown is still good.
                'Couldn’t refresh the calendar. Try again to see the latest.'
              : 'Couldn’t load your focus blocks.'
            }
            onRetry={() => void reload()}
          />
        : null}
      </View>

      <Legend />

      {/* Always there, so a screen reader reads each change as it appears. */}
      <View accessibilityLiveRegion="polite" testID="calendar-status">
        {said ? <Text style={{ ...text, fontWeight: '600' }}>{said}</Text> : null}
      </View>

      <ShownWhenSelected selection={selection}>
        {selectedPhase ? <PhaseDetail phase={selectedPhase} /> : null}
        {selectedStretch ? <StretchDetail stretch={selectedStretch} onChange={() => router.push('/settings/phases')} /> : null}
        {selectedBlock && blocks ?
          <BlockDetail
            key={selectedBlock.id}
            block={selectedBlock}
            blocks={blocks}
            today={today}
            unit={unit}
            actions={{
              held,
              error,
              onQueue: (block, area) => void queue(block, area),
              onRemove: (block) => void remove(block),
              onEdit: (block) => router.push({ pathname: '/programs/focus', params: { block: block.id } }),
            }}
          />
        : null}
      </ShownWhenSelected>
    </Screen>
  );
}

/**
 * The selected bar's card, which opens under the timeline, scrolled into sight. Its own component
 * because `useShowView` reads the `Screen` it is drawn in: called beside `<Screen>`, it got the
 * default that does nothing, and the card stayed off the bottom of the screen (usability test).
 * Shown when the selection changes, and again once the new card is laid out or grows (a summary
 * loading), since a measure right after the change still has the old card's height.
 */
function ShownWhenSelected({ selection, children }: { selection: Selection | null; children: ReactNode }) {
  const showView = useShowView();
  const card = useRef<View>(null);
  const show = () => {
    if (selection && card.current) showView(card.current);
  };
  useEffect(show, [selection, showView]);
  return (
    <View ref={card} collapsable={false} testID="calendar-card" onLayout={show}>
      {children}
    </View>
  );
}
