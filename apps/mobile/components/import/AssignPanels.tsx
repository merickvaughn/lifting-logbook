import type { AssignContinueMax, AssignContinueOffer, MacrocycleStatus } from '@lifting-logbook/types';
import { MACROCYCLE_STATUSES } from '@lifting-logbook/types/values';
import { STATUS_LABEL } from '@lifting-logbook/view-models/history';
import {
  confirmOverwrite,
  maxChoice,
  OVERWRITE_SCOPES,
  overwriteSummary,
  RANGE_COUNT_DELAY_MS,
  rangeReady,
  setContinuing,
  setEndLive,
  setMaxChoice,
  setOverwriteKind,
  setOverwriteRange,
  setReplacing,
  type AssignDraft,
  type ContinueMaxChoice,
  type OverwriteCountsLoader,
} from '@lifting-logbook/view-models/import';
import { useEffect, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';

import { useTheme } from '../../theme';
import { Button } from '../Button';
import { ChoiceSheet } from '../ChoiceSheet';
import { dateKeyboard } from '../../lib/dateKeyboard';
import { dateError } from '../../lib/typedDate';
import { TextField } from '../TextField';
import { CheckRow, Hint, RadioRow } from './parts';

/** A boxed group of the Assign step's decisions, under a small capital heading, as on the web. */
export function Panel({ title, testID, children }: { title: string; testID?: string; children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <View testID={testID} style={{ gap: 10, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: theme.colorBorderStrong, backgroundColor: theme.colorSurface }}>
      <Text accessibilityRole="header" style={{ fontSize: 13, fontWeight: '700', letterSpacing: 0.5, color: theme.colorTextMuted }}>
        {title}
      </Text>
      {children}
    </View>
  );
}

/** Body text inside a panel or card. */
export function Body({ children, testID }: { children: ReactNode; testID?: string }) {
  const { theme } = useTheme();
  return (
    <Text testID={testID} style={{ fontSize: 15, lineHeight: 21, color: theme.colorText }}>
      {children}
    </Text>
  );
}

const weightText = (weight: number | null) => (weight === null ? 'none' : `${weight}`);

/**
 * The offer to continue the file's last run as the current macrocycle (#1180), as on the web:
 * continuing ends or removes the program's live macrocycle, which needs the lifter's agreement,
 * and sets each lift's training max as they choose.
 */
export function ContinuePanel({ offer, label, draft, onChange }: { offer: AssignContinueOffer; label: string; draft: AssignDraft; onChange: (next: AssignDraft) => void }) {
  const on = draft.continued !== null;
  const live = offer.live;
  return (
    <Panel title="YOUR CURRENT MACROCYCLE" testID="assign-continue">
      <Hint>{`${label} has workouts left and its last workout was recent. You can continue it in the app as your current macrocycle, or keep it as history.`}</Hint>
      <CheckRow label={`Continue ${label} as my current macrocycle`} checked={on} onChange={(v) => onChange(setContinuing(draft, v))} />
      {on && live ? (
        <CheckRow
          label={
            live.sets === 0
              ? `Remove macrocycle ${live.macrocycleNum}, your current one in this program, which holds no sets. Undoing the import brings it back.`
              : `End macrocycle ${live.macrocycleNum}, your current one in this program, which holds ${live.sets} set${live.sets === 1 ? '' : 's'}. Its sets stay in its history.`
          }
          checked={draft.continued?.endLive ?? false}
          onChange={(v) => onChange(setEndLive(draft, v))}
        />
      ) : null}
      {on ? (
        <View style={{ gap: 12 }}>
          <Body>Training maxes</Body>
          {offer.maxes.map((max) => (
            <ContinueMaxRow key={max.lift} max={max} draft={draft} onChange={onChange} />
          ))}
        </View>
      ) : null}
    </Panel>
  );
}

function ContinueMaxRow({ max, draft, onChange }: { max: AssignContinueMax; draft: AssignDraft; onChange: (next: AssignDraft) => void }) {
  const choice = maxChoice(draft, max);
  // The typed text, so a half-typed number ("2.") isn't rewritten as the lifter types it.
  const [typed, setTyped] = useState(choice.kind === 'value' && choice.weight !== null ? String(choice.weight) : '');
  const missing = choice.kind === 'value' && (choice.weight === null || choice.weight <= 0);
  // A choice the lift can't take (no current max, nothing computed) isn't offered, rather than
  // shown and refusing the tap without saying why.
  const options: Array<{ value: ContinueMaxChoice['kind']; label: string }> = [];
  if (max.current !== null) options.push({ value: 'keep', label: `Keep current (${weightText(max.current)})` });
  if (max.computed !== null) options.push({ value: 'computed', label: `Use computed (${max.computed})` });
  options.push({ value: 'value', label: 'Enter a value' });
  return (
    <View style={{ gap: 8 }}>
      <Body>{max.name}</Body>
      <RadioRow
        label={`Training max for ${max.name}`}
        options={options}
        value={choice.kind}
        onChange={(kind) => {
          // A fresh "Enter a value" starts empty, as the draft's weight does.
          if (kind === 'value') setTyped('');
          onChange(setMaxChoice(draft, max.lift, kind === 'value' ? { kind, weight: null } : { kind }));
        }}
      />
      {choice.kind === 'value' ? (
        <TextField
          label={`New training max for ${max.name}`}
          value={typed}
          keyboardType="decimal-pad"
          error={missing ? 'Enter a training max above 0.' : null}
          onChangeText={(text) => {
            setTyped(text);
            // A comma-decimal keypad types 102,5, as the other weight fields allow.
            const weight = text.trim() === '' ? null : Number(text.trim().replace(',', '.'));
            onChange(setMaxChoice(draft, max.lift, { kind: 'value', weight: weight !== null && Number.isFinite(weight) ? weight : null }));
          }}
        />
      ) : null}
    </View>
  );
}

/**
 * Sets every macrocycle's program or status at once (#1492). A choice applies only on its button,
 * as on the web, so picking from the list rewrites nothing by itself.
 */
export function EveryPanel({
  count,
  programIds,
  name,
  continued,
  note,
  onNote,
  onProgram,
  onStatus,
}: {
  count: number;
  programIds: readonly string[];
  name: (id: string) => string;
  continued: string | null;
  note: string;
  onNote: (note: string) => void;
  onProgram: (program: string) => void;
  onStatus: (status: MacrocycleStatus) => void;
}) {
  const [program, setProgram] = useState('');
  const [status, setStatus] = useState<MacrocycleStatus | ''>('');
  return (
    <Panel title="EVERY MACROCYCLE" testID="assign-every">
      <Hint>{`Set all ${count} at once. This replaces each one’s own program or status, including ones you changed. You can change each one again below.`}</Hint>
      <ChoiceSheet
        label="Program for every macrocycle"
        options={[{ value: '', label: 'Choose a program' }, ...programIds.map((id) => ({ value: id, label: name(id) }))]}
        value={program}
        onChange={setProgram}
      />
      <Button
        label="Apply program to all"
        variant="secondary"
        onPress={() => {
          if (!program) return onNote('Choose a program first.');
          onProgram(program);
          setProgram('');
        }}
      />
      <ChoiceSheet
        label="Status for every macrocycle"
        options={[{ value: '', label: 'Choose a status' }, ...MACROCYCLE_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))]}
        value={status}
        onChange={(v) => setStatus(MACROCYCLE_STATUSES.find((s) => s === v) ?? '')}
      />
      <Button
        label="Apply status to all"
        variant="secondary"
        onPress={() => {
          if (!status) return onNote('Choose a status first.');
          onStatus(status);
          setStatus('');
        }}
      />
      {continued ? <Hint>{`${continued} continues as your current macrocycle, so its status stays In progress.`}</Hint> : null}
      {note ? (
        <View testID="assign-every-note" accessibilityLiveRegion="polite">
          <Body>{note}</Body>
        </View>
      ) : null}
    </Panel>
  );
}

/**
 * The range's first and last day. Only a whole, real day reaches the draft, so a half-typed one is
 * never counted. The typed text lives here, so it goes when the range fields do (Add, or another
 * scope) and comes back as the draft holds it.
 */
function RangeFields({ draft, onChange }: { draft: AssignDraft; onChange: (next: AssignDraft) => void }) {
  const from = draft.overwrite?.from ?? '';
  const to = draft.overwrite?.to ?? '';
  const [typedFrom, setTypedFrom] = useState(from);
  const [typedTo, setTypedTo] = useState(to);
  const typedDay = (text: string) => (text !== '' && dateError(text) === null ? text : '');
  const backwards = typedFrom !== '' && typedTo !== '' && !dateError(typedFrom) && !dateError(typedTo) && typedFrom > typedTo;
  return (
    <View style={{ gap: 8 }}>
      <TextField
        label="From (YYYY-MM-DD)"
        value={typedFrom}
        autoCorrect={false}
        keyboardType={dateKeyboard()}
        error={dateError(typedFrom)}
        onChangeText={(text) => {
          setTypedFrom(text);
          onChange(setOverwriteRange(draft, typedDay(text), to));
        }}
      />
      <TextField
        label="To (YYYY-MM-DD)"
        value={typedTo}
        autoCorrect={false}
        keyboardType={dateKeyboard()}
        error={dateError(typedTo) ?? (backwards ? 'The last day can’t be before the first.' : null)}
        onChangeText={(text) => {
          setTypedTo(text);
          onChange(setOverwriteRange(draft, from, typedDay(text)));
        }}
      />
    </View>
  );
}

/**
 * Adding this import to stored history, the default, or replacing some of it (#1182), as on the
 * web: the lifter sees what the scope removes and confirms it before Preview.
 */
export function OverwritePanel({ draft, onChange, counts }: { draft: AssignDraft; onChange: (next: AssignDraft) => void; counts: OverwriteCountsLoader }) {
  const overwrite = draft.overwrite;
  const ready = overwrite?.kind === 'range' && rangeReady(overwrite);
  const { loadScopes, loadRange } = counts;
  const from = overwrite?.from ?? '';
  const to = overwrite?.to ?? '';
  const uncounted = ready && overwrite.counts === null;
  const unread = !!overwrite && overwrite.scopes === null;
  useEffect(() => {
    if (unread) loadScopes();
  }, [unread, loadScopes]);
  useEffect(() => {
    if (!uncounted) return;
    const timer = setTimeout(() => loadRange(from, to), RANGE_COUNT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [uncounted, from, to, loadRange]);
  const retry = counts.scopes === 'failed' ? loadScopes : uncounted && counts.range === 'failed' ? () => loadRange(from, to) : null;

  return (
    <Panel title="YOUR STORED HISTORY" testID="assign-overwrite">
      <RadioRow
        label="Add to or replace your stored history"
        options={[
          { value: 'add', label: 'Add this import to my stored history' },
          { value: 'replace', label: 'Replace stored history with this import' },
        ]}
        value={overwrite ? 'replace' : 'add'}
        onChange={(v) => onChange(setReplacing(draft, v === 'replace'))}
      />
      {overwrite ? (
        <>
          <Hint>A backup of what’s replaced is kept for 30 days. Undoing this import removes it and puts the backup back.</Hint>
          <Body>What to replace</Body>
          <RadioRow
            label="What to replace"
            options={OVERWRITE_SCOPES.map((scope) => ({
              value: scope.kind,
              label: scope.kind !== 'range' && overwrite.scopes ? `${scope.label}: ${overwriteSummary(overwrite.scopes[scope.kind])}` : scope.label,
            }))}
            value={overwrite.kind}
            onChange={(kind) => onChange(setOverwriteKind(draft, kind))}
          />
          <Hint>{OVERWRITE_SCOPES.find((s) => s.kind === overwrite.kind)?.detail}</Hint>
          {overwrite.kind === 'range' ? <RangeFields draft={draft} onChange={onChange} /> : null}
          <View testID="overwrite-counts" accessibilityLiveRegion="polite">
            <Body>
              {overwrite.counts
                ? overwriteSummary(overwrite.counts)
                : overwrite.kind !== 'range'
                  ? counts.scopes === 'failed'
                    ? 'We couldn’t count what your stored history holds.'
                    : 'Counting what your stored history holds…'
                  : !rangeReady(overwrite)
                    ? 'Enter the first and last day to replace.'
                    : counts.range === 'failed'
                      ? 'We couldn’t count what this range holds.'
                      : 'Counting what this range holds…'}
            </Body>
          </View>
          {retry ? <Button label="Count again" variant="secondary" onPress={retry} /> : null}
          {overwrite.counts ? (
            <CheckRow label="Replace this stored history" checked={overwrite.confirmed} onChange={(v) => onChange(confirmOverwrite(draft, v))} />
          ) : null}
        </>
      ) : null}
    </Panel>
  );
}
