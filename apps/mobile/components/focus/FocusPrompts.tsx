import { blockRange, daysLeft, defaultFocusPool, isIsoDate, rangeLabel } from '@lifting-logbook/core';
import type { EquipmentItem, FocusBlock, FocusTarget } from '@lifting-logbook/types';
import { FOCUS_AREAS } from '@lifting-logbook/types/values';
import { endsIn, focusBlockSummary, nextMonthName, shortDate, type PhaseFocusSuggestion } from '@lifting-logbook/view-models/focus';
import { stretchLabel } from '@lifting-logbook/view-models/phases';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { dateKeyboard } from '../../lib/dateKeyboard';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { SegmentedControl } from '../SegmentedControl';
import { TextField } from '../TextField';
import { AreaDot, ErrorText, TargetChoice } from './parts';

function PromptTitle({ area, children }: { area: FocusTarget; children: string }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <AreaDot area={area} />
      <Text accessibilityRole="header" style={{ flex: 1, fontSize: 17, fontWeight: '700', color: theme.colorTextHeading }}>
        {children}
      </Text>
    </View>
  );
}

/**
 * An ending block's prompt, as the web's `RenewPrompt`: renew it, queue another area or quality
 * after it, or let it end. `held` while another create is unanswered, so one tap can't queue two.
 */
export function RenewPrompt({
  block,
  today,
  held,
  onQueue,
  onLetItEnd,
}: {
  block: FocusBlock;
  today: string;
  held: boolean;
  onQueue: (area: FocusTarget) => void;
  onLetItEnd: () => void;
}) {
  const { theme } = useTheme();
  const [pick, setPick] = useState<FocusTarget>(
    block.nextArea && block.nextArea !== block.area ? block.nextArea : (FOCUS_AREAS.find((area) => area !== block.area) ?? block.area),
  );
  return (
    <Card testID={`renew-${block.id}`}>
      <PromptTitle area={block.area}>{`${block.area} (${rangeLabel(block)}) ends ${endsIn(daysLeft(block, today))}`}</PromptTitle>
      <Text style={{ fontSize: 16, color: theme.colorText }}>Choose what follows. A summary of volume and PRs appears when it ends.</Text>
      <Button
        label={`Renew for ${block.period === 'quarterly' ? 'next quarter' : nextMonthName(block)}`}
        disabled={held}
        onPress={() => onQueue(block.area)}
      />
      <TargetChoice label={`Area or quality to follow ${block.area}`} value={pick} except={block.area} onChange={setPick} />
      <Button label={`Queue ${pick}`} variant="secondary" disabled={held} onPress={() => onQueue(pick)} />
      <Button label="Let it end" variant="secondary" onPress={onLetItEnd} />
    </Card>
  );
}

/** Offers the focus block a current or coming training phase suggests (#2478). */
export function PhaseSuggestion({
  suggestion: { stretch, block },
  today,
  held,
  onAdd,
  onDismiss,
}: {
  suggestion: PhaseFocusSuggestion;
  today: string;
  held: boolean;
  onAdd: () => void;
  onDismiss: () => void;
}) {
  const { theme } = useTheme();
  const phase = `${stretchLabel(stretch)} phase`;
  return (
    <Card testID={`phase-suggestion-${stretch.id}`}>
      <PromptTitle area={block.area}>{`Your ${phase} ${stretch.startDate <= today ? 'started' : 'starts'} ${shortDate(stretch.startDate)}`}</PromptTitle>
      <Text style={{ fontSize: 16, color: theme.colorText }}>
        A {block.area} focus block would go with it. {focusBlockSummary(block)}
      </Text>
      <Button label={`Add ${block.area} focus block`} disabled={held} onPress={onAdd} />
      <Button label="Don’t suggest for this phase" variant="secondary" onPress={onDismiss} />
    </Card>
  );
}

/** A start date offered by name, such as the next macrocycle's. */
export interface FocusStartOption {
  label: string;
  /** ISO date, from today on. */
  date: string;
}

const ANOTHER_DATE = 'another-date';

/**
 * A new focus block filled in from a Physique finding's area and not saved (#2276), as the web's
 * `NewFocusBlockForm`: the area, its default pool and a start, today, the next macrocycle's or a
 * typed date. It runs a month from its start. Only Save focus block creates it.
 */
export function NewFocusBlockForm({
  area,
  today,
  owned,
  starts,
  startsNote,
  disabled,
  checking,
  failure,
  onArea,
  onSave,
  onCancel,
}: {
  area: FocusTarget;
  today: string;
  owned: readonly EquipmentItem[] | undefined;
  starts: readonly [FocusStartOption, ...FocusStartOption[]];
  startsNote?: string;
  disabled: boolean;
  /** The last Save failed, and the blocks are being re-read to see whether it was stored. */
  checking: boolean;
  /** What to say when the last Save wasn't confirmed, given the start it tried. */
  failure: ((triedStart: string) => string) | null;
  onArea: (area: FocusTarget) => void;
  onSave: (area: FocusTarget, start: string) => void;
  onCancel: () => void;
}) {
  const { theme } = useTheme();
  const [choice, setChoice] = useState<string>(starts[0].label);
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [triedStart, setTriedStart] = useState(today);
  const pool = defaultFocusPool(area, owned);
  const chosenStart = starts.find((option) => option.label === choice)?.date ?? date;
  const end = isIsoDate(chosenStart) && chosenStart >= today ? blockRange({ period: 'monthly', align: 'custom', start: chosenStart }).end : null;

  function save() {
    if (disabled) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(chosenStart) || !isIsoDate(chosenStart) || chosenStart < today) {
      setError('Choose a start date from today on.');
      return;
    }
    setTriedStart(chosenStart);
    onSave(area, chosenStart);
  }

  return (
    <Card testID="new-focus-block">
      <PromptTitle area={area}>{`New ${area} focus block`}</PromptTitle>
      <Text style={{ fontSize: 16, color: theme.colorText }}>
        Filled in from your Physique tab and not saved yet. Check it, then press Save focus block.
      </Text>
      <TargetChoice label="Area or quality" value={area} onChange={onArea} />
      <SegmentedControl
        label="Starts"
        options={[...starts.map((start) => ({ value: start.label, label: `${start.label}, ${shortDate(start.date)}` })), { value: ANOTHER_DATE, label: 'Another date' }]}
        value={choice}
        onChange={(next) => {
          setChoice(next);
          setError(null);
        }}
      />
      {startsNote ? <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{startsNote}</Text> : null}
      {choice === ANOTHER_DATE ? (
        <TextField
          label="Start date (YYYY-MM-DD)"
          value={date}
          keyboardType={dateKeyboard()}
          maxLength={10}
          error={error}
          onChangeText={(value) => {
            setDate(value);
            setError(null);
          }}
        />
      ) : error ? (
        <ErrorText>{error}</ErrorText>
      ) : null}
      <Text style={{ fontSize: 16, color: theme.colorText }}>
        Runs a month from its start{end === null ? '' : `, to ${shortDate(end)}`}, on a calendar of its own. Lifts:{' '}
        {pool.length > 0 ? pool.map((entry) => entry.lift).join(', ') : 'none yet; add them once it is saved'}.
        {owned !== undefined ? ' Picked from the lifts your equipment allows.' : ''}
      </Text>
      <View accessibilityLiveRegion="polite">
        {checking ? <Text style={{ fontSize: 16, color: theme.colorText }}>Checking whether the {area} focus block was saved…</Text> : null}
      </View>
      {failure ? <ErrorText>{failure(triedStart)}</ErrorText> : null}
      <Button label="Save focus block" disabled={disabled} onPress={save} />
      <Button label="Cancel" variant="secondary" onPress={onCancel} />
    </Card>
  );
}
