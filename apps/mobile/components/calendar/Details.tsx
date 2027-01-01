import { rangeLabel } from '@lifting-logbook/core';
import type { FocusBlockResponse, FocusBlockSummaryResponse, FocusTarget, PhaseStretchResponse, WeightUnit } from '@lifting-logbook/types';
import {
  autoRollSource,
  blockSpan,
  blockWeek,
  FOCUS_STATUS_LABELS,
  offersRenew,
  phaseSpan,
  prLine,
  queuedNote,
  stretchSpan,
  whenItEnds,
  type DatedPhase,
} from '@lifting-logbook/view-models/calendar';
import { FOCUS_PROGRESSION_LABELS, OVERLAP_LABELS, SELECTION_LABELS } from '@lifting-logbook/view-models/focus';
import { PHASE_SETTING_LABELS, stretchLabel } from '@lifting-logbook/view-models/phases';
import { useEffect, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { areaColor } from '../../lib/areaColor';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { RenewPrompt } from '../focus/FocusPrompts';
import { AreaDot, ConfirmRemove, ErrorText } from '../focus/parts';

function Title({ children, area }: { children: ReactNode; area?: FocusTarget }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      {area ? <AreaDot area={area} /> : null}
      <Text accessibilityRole="header" style={{ flexShrink: 1, fontSize: 18, fontWeight: '700', color: theme.colorTextHeading }}>
        {children}
      </Text>
    </View>
  );
}

function Hint({ children }: { children: ReactNode }) {
  const { theme } = useTheme();
  return <Text style={{ fontSize: 16, color: theme.colorText }}>{children}</Text>;
}

/** A tapped program phase: its dates and weeks. */
export function PhaseDetail({ phase }: { phase: DatedPhase }) {
  return (
    <Card testID="calendar-detail">
      <Title>{phase.name}</Title>
      <Hint>{phaseSpan(phase)}</Hint>
    </Card>
  );
}

/** A tapped diet or training phase (#1564): its dates and where to change it. */
export function StretchDetail({ stretch, onChange }: { stretch: PhaseStretchResponse; onChange: () => void }) {
  const setting = PHASE_SETTING_LABELS[stretch.setting].toLowerCase();
  return (
    <Card testID="calendar-detail">
      <Title>{`${stretchLabel(stretch)} · ${setting}`}</Title>
      <Hint>{`${stretchSpan(stretch)}${stretch.endDate === null ? ', with no end date yet' : ''}`}</Hint>
      <Button label="Change it in Settings → Phases" variant="secondary" onPress={onChange} />
    </Card>
  );
}

/** One setting of a running block, its name over its value. */
function Setting({ name, value }: { name: string; value: string }) {
  const { theme } = useTheme();
  return (
    <View accessible accessibilityLabel={`${name}: ${value}`}>
      <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{name}</Text>
      <Text style={{ fontSize: 16, color: theme.colorText }}>{value}</Text>
    </View>
  );
}

export interface BlockActions {
  /** A renewal or queue is unanswered, so one tap can't queue two. */
  held: boolean;
  /** A write's failure, said on the card. */
  error: string | null;
  onQueue: (block: FocusBlockResponse, area: FocusTarget) => void;
  onRemove: (block: FocusBlockResponse) => void;
  onEdit: (block: FocusBlockResponse) => void;
}

/** A tapped focus block: its dates and status, and by status its settings, removal or summary. */
export function BlockDetail({
  block,
  blocks,
  today,
  unit,
  actions,
}: {
  block: FocusBlockResponse;
  blocks: readonly FocusBlockResponse[];
  today: string;
  unit: WeightUnit;
  actions: BlockActions;
}) {
  const { theme } = useTheme();
  const name = `${block.area} (${rangeLabel(block)})`;
  return (
    <Card testID="calendar-detail">
      <Title area={block.area}>{`${block.area} · ${rangeLabel(block)}`}</Title>
      <Text style={{ alignSelf: 'flex-start', fontSize: 14, fontWeight: '600', color: theme.colorText }}>{FOCUS_STATUS_LABELS[block.status]}</Text>
      <Hint>{blockSpan(block)}</Hint>
      {block.status === 'ended' ? <BlockSummary blockId={block.id} unit={unit} /> : null}
      {block.status === 'active' ? <ActiveDetail block={block} blocks={blocks} today={today} actions={actions} /> : null}
      {block.status === 'queued' ?
        <>
          <Hint>{queuedNote(block, autoRollSource(block, blocks))}</Hint>
          <ConfirmRemove label="Remove this focus block" name={name} busy={actions.held} onConfirm={() => actions.onRemove(block)} />
        </>
      : null}
      {actions.error ? <ErrorText>{actions.error}</ErrorText> : null}
    </Card>
  );
}

function ActiveDetail({ block, blocks, today, actions }: { block: FocusBlockResponse; blocks: readonly FocusBlockResponse[]; today: string; actions: BlockActions }) {
  const { theme } = useTheme();
  const { week, weeks } = blockWeek(block, today);
  // Let it end only hides the prompt here, as on the web's calendar: the block prompts again next time.
  const [letEnd, setLetEnd] = useState(false);
  return (
    <>
      <View accessible accessibilityLabel={`Week ${week} of ${weeks}`} style={{ gap: 4 }}>
        <View style={{ height: 8, borderRadius: 4, backgroundColor: theme.colorSurfaceAlt, overflow: 'hidden' }}>
          <View style={{ width: `${(week / weeks) * 100}%`, height: 8, backgroundColor: areaColor(theme, block.area) }} />
        </View>
        <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{`Week ${week} of ${weeks}`}</Text>
      </View>
      <Setting name="Selection" value={SELECTION_LABELS[block.selection]} />
      <Setting name="On overlap" value={OVERLAP_LABELS[block.overlap]} />
      <Setting name="Progression" value={FOCUS_PROGRESSION_LABELS[block.progression]} />
      <Setting name="Pool" value={block.pool.length > 0 ? block.pool.map((p) => p.lift).join(', ') : 'Empty'} />
      <Setting name="When it ends" value={whenItEnds(block)} />
      {!letEnd && offersRenew(block, blocks, today) ?
        <RenewPrompt block={block} today={today} held={actions.held} onQueue={(area) => actions.onQueue(block, area)} onLetItEnd={() => setLetEnd(true)} />
      : null}
      <Button label="Edit in Programs" variant="secondary" onPress={() => actions.onEdit(block)} />
    </>
  );
}

/** An ended block's summary: its sessions, sets, volume and PRs, read when its card opens. */
function BlockSummary({ blockId, unit }: { blockId: string; unit: WeightUnit }) {
  const client = useApiClient();
  const { theme } = useTheme();
  const [summary, setSummary] = useState<FocusBlockSummaryResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    client.fetchFocusBlockSummary(blockId).then(
      (result) => current && setSummary(result),
      (err: unknown) => {
        console.warn('[calendar] focus block summary read failed', { blockId }, err);
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [client, blockId]);

  if (failed) return <ErrorText>Couldn’t load this focus block’s summary.</ErrorText>;
  if (!summary) return <Hint>Loading summary…</Hint>;
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 24 }}>
        <Setting name="Sessions" value={String(summary.sessions)} />
        <Setting name="Sets" value={String(summary.sets)} />
        <Setting name="Volume" value={`${summary.volume.toLocaleString('en-US')} ${unit}`} />
      </View>
      <Text accessibilityRole="header" style={{ fontSize: 16, fontWeight: '700', color: theme.colorTextHeading }}>
        PRs
      </Text>
      {summary.prs.length > 0 ?
        summary.prs.map((pr) => <Hint key={pr.lift}>{`• ${prLine(pr, unit)}`}</Hint>)
      : <Hint>No PRs in this focus block.</Hint>}
    </View>
  );
}
