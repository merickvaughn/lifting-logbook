import { ApiClientError } from '@lifting-logbook/api-client';
import { defaultFocusPool } from '@lifting-logbook/core';
import type {
  BodyWeightResponse,
  EquipmentItem,
  FocusBlockResponse,
  FocusPeriod,
  FocusTarget,
  PhaseStretchResponse,
  StrengthGoalResponse,
  TrainingMaxResponse,
  TrainingPhase,
  WeightUnit,
} from '@lifting-logbook/types';
import { FOCUS_TARGETS, TRAINING_PHASES } from '@lifting-logbook/types/values';
import {
  CHOOSE_START_DATE_FIRST,
  FOCUS_FORM_INTRO,
  FOCUS_STEP_INTRO,
  GOALS_NO_LIFTS,
  GOALS_STEP_INTRO,
  GOALS_WAIT_FOR_MAXES,
  NO_FOCUS_BLOCKS,
  PHASE_STEP_INTRO,
  focusBlockLines,
  focusBlockRequest,
  focusLengthChoices,
  focusListHeading,
  focusNotSavedText,
  focusRunsText,
  focusSaveAgainText,
  focusSavedText,
  focusStartOptions,
  focusStartProblem,
  focusUnconfirmedText,
  phaseBeginOutcome,
  phaseEndsHint,
  phaseInTheWayText,
  phaseText,
  pickedFocusLength,
  prefilledFocusBlock,
  shortDate,
  suggestedArea,
  trainingPhaseOn,
  triedBlockStored,
  type FocusLength,
  type StartingMax,
  type UnconfirmedBlock,
} from '@lifting-logbook/view-models';
import { TRAINING_PHASE_LABELS, stretchInTheWay } from '@lifting-logbook/view-models/phases';
import { formatDay } from '@lifting-logbook/view-models/scheduleSettings';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { type Read } from '../../lib/useRead';
import { FOCUS_BLOCK_CREATE, forgetIdempotencyKey, idempotencyKeyFor } from '../../lib/idempotencyKeys';
import { useTheme, type Theme } from '../../theme';
import { Button } from '../Button';
import { ChoiceSheet } from '../ChoiceSheet';
import { RadioOption } from '../RadioOption';
import { LiftGoalCards } from '../strengthGoals/LiftGoalCards';
import { TextField } from '../TextField';
import { dateKeyboard } from '../../lib/dateKeyboard';

/**
 * The next macrocycle's training phase, focus blocks and strength goals steps on the phone (#3451),
 * as the web's `PhaseStep`, `FocusStep` and `GoalsStep`: each saves on its own, not at Start. What
 * they say and what an answer means are the web's rules (`nextMacrocycleSteps` in view-models).
 */

/** What every step gets from the screen (#3451 review): Back, the busy flag that holds Back while a
 * save runs, as the web's `StepCard` does, and the way to the screen where the rest is changed,
 * after which the screen reads the step's lists again. */
export interface StepNav {
  onBack: () => void;
  /** A save is running: Back and the links to other screens wait, so no read starts under it. */
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  openScreen: (path: '/settings/phases' | '/settings/strength-goals' | '/programs/focus') => void;
}

/** Tells the screen while `busy` holds, and that it no longer does when the step closes. */
function useBusy(nav: StepNav, busy: boolean) {
  const { onBusyChange } = nav;
  useEffect(() => {
    onBusyChange(busy);
  }, [busy, onBusyChange]);
  useEffect(() => () => onBusyChange(false), [onBusyChange]);
}

/** A read's data once there, else "Loading…" or what failed with Try again. */
export function WhenRead<T>({ read, what, children }: { read: Pick<Read<T>, 'data' | 'failed' | 'retry'>; what: string; children: (data: T) => ReactNode }) {
  const styles = useStepStyles();
  if (read.data !== null) return <>{children(read.data)}</>;
  if (read.failed) {
    return (
      <View style={styles.inline}>
        <Text accessibilityRole="alert" style={styles.error}>
          {what} couldn’t be loaded.
        </Text>
        <Button label="Try again" variant="secondary" onPress={read.retry} />
      </View>
    );
  }
  return <Text style={styles.muted}>Loading…</Text>;
}

/** The step's heading, its body, the Settings screen where the rest is changed, and Back to review. */
function StepFrame({ title, children, more, nav }: { title: string; children: ReactNode; more: ReactNode; nav: StepNav }) {
  const styles = useStepStyles();
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        {title}
      </Text>
      {children}
      {more}
      <Button label="Back to review" disabled={nav.busy} onPress={nav.onBack} />
    </View>
  );
}

// --- Training phase ---------------------------------------------------------------------------

export function PhaseStep({ read, startDate, nav }: { read: Read<PhaseStretchResponse[]>; startDate: string; nav: StepNav }) {
  const styles = useStepStyles();
  const client = useApiClient();
  const [chosen, setChosen] = useState<TrainingPhase | ''>('');
  // The list can change while a phase is chosen: one that has begun since isn't a choice any more.
  const phase = read.data && trainingPhaseOn(read.data, startDate)?.phase === chosen ? '' : chosen;
  const [saving, setSaving] = useState(false);
  const [failure, setError] = useState<string | null>(null);
  const error = phase === '' ? null : failure;
  const [status, setStatus] = useState('');
  const day = startDate ? formatDay(startDate) : '';
  useBusy(nav, saving);

  async function begin(stretches: PhaseStretchResponse[]) {
    if (phase === '') return;
    setSaving(true);
    setError(null);
    setStatus('');
    const result = await client.createPhaseStretch({ setting: 'training', phase, startDate, endDate: null }).catch((err: unknown) => {
      console.warn('[macrocycle] createPhaseStretch failed', err);
      return null;
    });
    // The list is read again whatever the answer: an add can end an open phase, a refusal means
    // this list is out of date, and a lost answer can follow a phase that was stored.
    const fresh = await client.fetchPhaseStretches().catch((err: unknown) => {
      console.warn('[macrocycle] phase read after the save failed', err);
      return null;
    });
    setSaving(false);
    if (fresh) read.setData(fresh);
    const outcome = phaseBeginOutcome({ stretches, result, fresh, phase, startDate, formatDay });
    if (outcome.kind === 'error') {
      setError(outcome.message);
      return;
    }
    if (!fresh) read.setData(outcome.stretches);
    setChosen('');
    setStatus(outcome.status);
  }

  return (
    <StepFrame
      title="Training phase"
      nav={nav}
      more={
        <>
          <Text accessibilityLiveRegion="polite" style={styles.body}>
            {status}
          </Text>
          <Text style={styles.body}>Change a phase’s dates or delete one on Settings → Phases.</Text>
          <Button label="Open Settings → Phases" variant="secondary" disabled={nav.busy} onPress={() => nav.openScreen('/settings/phases')} />
        </>
      }
    >
      <Text style={styles.body}>{PHASE_STEP_INTRO}</Text>
      {startDate === '' ? (
        <Text style={styles.body}>{CHOOSE_START_DATE_FIRST}</Text>
      ) : (
        <WhenRead read={read} what="Your training phases">
          {(stretches) => {
            const current = trainingPhaseOn(stretches, startDate);
            const inTheWay = stretchInTheWay(stretches, 'training', { startDate, endDate: null });
            return (
              <View style={styles.section}>
                <Text style={styles.body}>
                  On {day}: <Text style={styles.strong}>{current ? phaseText(current, formatDay) : 'no training phase'}</Text>
                </Text>
                <View accessibilityRole="radiogroup" accessibilityLabel={`Begin a training phase on ${day}`} style={styles.group}>
                  <Text style={styles.label}>Begin a training phase on {day}</Text>
                  {TRAINING_PHASES.filter((p) => p !== current?.phase).map((p) => (
                    <RadioOption
                      key={p}
                      label={TRAINING_PHASE_LABELS[p]}
                      checked={phase === p}
                      disabled={saving}
                      onPress={() => {
                        setChosen(p);
                        setError(null);
                        setStatus('');
                      }}
                    />
                  ))}
                  {current && current.endDate === null && phase !== '' ? <Text style={styles.muted}>{phaseEndsHint(current)}</Text> : null}
                </View>
                {inTheWay && !error ? <Text style={styles.body}>{phaseInTheWayText(inTheWay, day, formatDay)}</Text> : null}
                {error ? (
                  <Text accessibilityRole="alert" style={styles.error}>
                    {error}
                  </Text>
                ) : null}
                <Button label={saving ? 'Saving…' : 'Begin phase'} disabled={saving || phase === ''} onPress={() => void begin(stretches)} />
              </View>
            );
          }}
        </WhenRead>
      )}
    </StepFrame>
  );
}

// --- Focus blocks -----------------------------------------------------------------------------

/** A save with no answer, and the idempotency key it was sent with, so Check again can forget it. */
export type PendingBlock = UnconfirmedBlock & { key: unknown };

/** The choice that shows the date field, beside the named starts. */
const ANOTHER_DATE = 'another-date';
const AREA_OPTIONS = FOCUS_TARGETS.map((t) => ({ value: t, label: t }));

export function FocusStep({
  read,
  owned,
  today,
  startDate,
  lastDay,
  unconfirmed,
  onUnconfirmed,
  nav,
}: {
  read: Read<FocusBlockResponse[]>;
  /**
   * The lifter's equipment, which a new block's lifts are picked from (#2289): null while it is
   * read, so no block is made from every lift before the answer, as the web and Add Lift wait;
   * `items` is undefined with no saved list or a failed read, and then every lift counts.
   */
  owned: { items: readonly EquipmentItem[] | undefined } | null;
  today: string;
  /** The macrocycle's start date, or '' while the date field is empty. */
  startDate: string;
  /** Its last workout day; null when the program plans no workouts. */
  lastDay: string | null;
  /** Kept by the screen, so leaving this step doesn't let the block be saved twice. */
  unconfirmed: PendingBlock | null;
  onUnconfirmed: (block: PendingBlock | null) => void;
  nav: StepNav;
}) {
  const styles = useStepStyles();
  const client = useApiClient();
  const [area, setArea] = useState<FocusTarget | null>(null);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  // The last save failed, and the list read since shows it wasn't stored.
  const [notSaved, setNotSaved] = useState(false);
  const [status, setStatus] = useState('');
  useBusy(nav, saving || checking);

  function close() {
    setArea(null);
    setNotSaved(false);
  }

  /** Reads the blocks again to see whether `tried` was stored, before another can be sent. */
  async function check(tried: UnconfirmedBlock, key: unknown) {
    setChecking(true);
    try {
      const fresh = await client.fetchFocusBlocks(today);
      read.setData(fresh);
      onUnconfirmed(null);
      if (triedBlockStored(fresh, tried)) {
        // Stored: a key kept for a retry would later return this block, even once it is deleted.
        forgetIdempotencyKey(key);
        setStatus(focusSavedText(tried.area, tried.start, formatDay));
        close();
      } else if (area === null) {
        setStatus(focusNotSavedText(tried.area));
      } else {
        setNotSaved(true);
      }
    } catch (err) {
      console.warn('[macrocycle] focus block read after the save failed', err);
    } finally {
      setChecking(false);
    }
  }

  async function save(blocks: FocusBlockResponse[], items: readonly EquipmentItem[] | undefined, chosen: FocusTarget, start: string, length: FocusLength) {
    const request = focusBlockRequest(prefilledFocusBlock(chosen, start, today, items), length, startDate);
    const key = [FOCUS_BLOCK_CREATE, request];
    setSaving(true);
    setNotSaved(false);
    setStatus('');
    try {
      const created = await client.createFocusBlock(request, today, idempotencyKeyFor(key));
      forgetIdempotencyKey(key);
      // A repeat of a create that was stored without an answer returns the block already listed (#2404).
      read.setData([...blocks.filter((b) => b.id !== created.id), created]);
      setStatus(focusSavedText(chosen, start, formatDay));
      close();
    } catch (err) {
      console.warn('[macrocycle] createFocusBlock failed', { area: chosen }, err);
      // A failed create keeps its key for the retry, unless the API refused the key itself.
      if (err instanceof ApiClientError && err.status === 422) forgetIdempotencyKey(key);
      const tried = { area: chosen, start, knownIds: blocks.map((b) => b.id) };
      onUnconfirmed({ ...tried, key });
      await check(tried, key);
    } finally {
      setSaving(false);
    }
  }

  return (
    <StepFrame
      title="Focus blocks"
      nav={nav}
      more={
        <>
          <Text accessibilityLiveRegion="polite" style={styles.body}>
            {status}
          </Text>
          <Text style={styles.body}>Change a block’s period, deload, progression or timer on Programs → Focus.</Text>
          <Button label="Open Programs → Focus" variant="secondary" disabled={nav.busy} onPress={() => nav.openScreen('/programs/focus')} />
        </>
      }
    >
      <Text style={styles.body}>{FOCUS_STEP_INTRO}</Text>
      {startDate === '' ? (
        <Text style={styles.body}>{CHOOSE_START_DATE_FIRST}</Text>
      ) : (
        <WhenRead read={read} what="Your focus blocks">
          {(blocks) => (
            <View style={styles.section}>
              <Text style={styles.label}>{focusListHeading(startDate, lastDay, formatDay)}</Text>
              <FocusBlockLines blocks={blocks} startDate={startDate} lastDay={lastDay} />
              {owned === null ? (
                <Text style={styles.muted}>Loading your equipment…</Text>
              ) : area === null ? (
                <Button
                  label="Add a focus block"
                  variant="secondary"
                  disabled={unconfirmed !== null}
                  onPress={() => {
                    setStatus('');
                    setArea(suggestedArea(blocks, startDate > today ? startDate : today));
                  }}
                />
              ) : (
                <NewFocusBlock
                  area={area}
                  today={today}
                  owned={owned.items}
                  startDate={startDate}
                  lastDay={lastDay}
                  disabled={saving || unconfirmed !== null}
                  checking={checking}
                  holdCancel={saving || checking}
                  failure={notSaved ? focusSaveAgainText(area) : null}
                  onArea={(next) => {
                    setArea(next);
                    setNotSaved(false);
                  }}
                  onSave={(chosen, start, length) => void save(blocks, owned.items, chosen, start, length)}
                  onCancel={close}
                />
              )}
              {unconfirmed && !saving ? (
                <View style={styles.inline}>
                  {!checking ? (
                    <Text accessibilityRole="alert" style={styles.error}>
                      {focusUnconfirmedText(unconfirmed.area)}
                    </Text>
                  ) : null}
                  <Button label={checking ? 'Checking…' : 'Check again'} variant="secondary" disabled={checking} onPress={() => void check(unconfirmed, unconfirmed.key)} />
                </View>
              ) : null}
            </View>
          )}
        </WhenRead>
      )}
    </StepFrame>
  );
}

/** The blocks that run during the macrocycle, each with where it stands on the start date. */
export function FocusBlockLines({ blocks, startDate, lastDay }: { blocks: readonly FocusBlockResponse[]; startDate: string; lastDay: string | null }) {
  const styles = useStepStyles();
  const lines = focusBlockLines(blocks, startDate, lastDay, formatDay);
  if (lines.length === 0) return <Text style={styles.value}>{NO_FOCUS_BLOCKS}</Text>;
  return (
    <View style={styles.list}>
      {lines.map((line) => (
        <Text key={line.id} style={styles.value}>
          {line.text}
          <Text style={styles.muted}> ({line.when})</Text>
        </Text>
      ))}
    </View>
  );
}

/** A new focus block, filled in and not saved, as the web's `NewFocusBlockForm` offers it for the macrocycle. */
function NewFocusBlock({
  area,
  today,
  owned,
  startDate,
  lastDay,
  disabled,
  checking,
  holdCancel,
  failure,
  onArea,
  onSave,
  onCancel,
}: {
  area: FocusTarget;
  today: string;
  owned: readonly EquipmentItem[] | undefined;
  startDate: string;
  lastDay: string | null;
  disabled: boolean;
  checking: boolean;
  holdCancel: boolean;
  failure: string | null;
  onArea: (area: FocusTarget) => void;
  onSave: (area: FocusTarget, start: string, length: FocusLength) => void;
  onCancel: () => void;
}) {
  const styles = useStepStyles();
  const starts = focusStartOptions(startDate, today);
  const [choice, setChoice] = useState<string>(starts[0].label);
  const [length, setLength] = useState<FocusPeriod>('quarterly');
  const picked = pickedFocusLength(length, lastDay);
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const pool = defaultFocusPool(area, owned);
  const chosenStart = starts.find((option) => option.label === choice)?.date ?? date;

  function save() {
    if (disabled) return;
    const problem = focusStartProblem(chosenStart, today, picked);
    if (problem !== null) {
      setError(problem);
      return;
    }
    onSave(area, chosenStart, picked);
  }

  return (
    <View style={styles.section} testID="new-focus-block">
      <Text accessibilityRole="header" style={styles.subheading}>
        New {area} focus block
      </Text>
      <Text style={styles.body}>{FOCUS_FORM_INTRO}</Text>
      <ChoiceSheet
        label="Area or quality"
        options={AREA_OPTIONS}
        value={area}
        disabled={disabled}
        onChange={(value) => {
          const target = FOCUS_TARGETS.find((t) => t === value);
          if (target) onArea(target);
        }}
      />
      <View accessibilityRole="radiogroup" accessibilityLabel="Starts" style={styles.group}>
        <Text style={styles.label}>Starts</Text>
        {starts.map((start) => (
          <RadioOption
            key={start.label}
            label={`${start.label}, ${shortDate(start.date)}`}
            checked={choice === start.label}
            onPress={() => {
              setChoice(start.label);
              setError(null);
            }}
          />
        ))}
        <RadioOption
          label="Another date"
          checked={choice === ANOTHER_DATE}
          onPress={() => {
            setChoice(ANOTHER_DATE);
            setError(null);
          }}
        />
        {choice === ANOTHER_DATE ? (
          <TextField
            label="Start date"
            value={date}
            placeholder="YYYY-MM-DD"
            keyboardType={dateKeyboard()}
            onChangeText={(text) => {
              setDate(text);
              setError(null);
            }}
          />
        ) : null}
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel="Length" style={styles.group}>
        <Text style={styles.label}>Length</Text>
        {focusLengthChoices(chosenStart, today, lastDay).map(([value, label]) => (
          <RadioOption
            key={value}
            label={label}
            checked={picked.period === value}
            onPress={() => {
              setLength(value);
              setError(null);
            }}
          />
        ))}
      </View>
      <Text style={styles.body}>
        {focusRunsText(picked, chosenStart, today, lastDay)} Lifts:{' '}
        {pool.length > 0 ? pool.map((entry) => entry.lift).join(', ') : 'none yet; add them once it is saved'}.
        {owned !== undefined ? ' Picked from the lifts your equipment allows.' : ''}
      </Text>
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      {checking ? (
        <Text accessibilityLiveRegion="polite" style={styles.body}>
          Checking whether the {area} focus block was saved…
        </Text>
      ) : null}
      {failure ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {failure}
        </Text>
      ) : null}
      <Button label="Save focus block" disabled={disabled} onPress={save} />
      <Button label="Cancel" variant="secondary" disabled={holdCancel} onPress={onCancel} />
    </View>
  );
}

// --- Strength goals ---------------------------------------------------------------------------

export function GoalsStep({
  program,
  programName,
  read,
  bodyWeight,
  maxes,
  unit,
  nav,
}: {
  program: string;
  programName: string;
  read: Read<StrengthGoalResponse[]>;
  bodyWeight: BodyWeightResponse | null;
  /** Null until the training maxes have loaded. */
  maxes: StartingMax[] | null;
  unit: WeightUnit;
  nav: StepNav;
}) {
  const styles = useStepStyles();
  // A goal save can't be held by this step's state, so the cards say when one is running.
  const [saving, setSaving] = useState(false);
  useBusy(nav, saving);
  return (
    <StepFrame
      title={`Strength goals for ${programName}`}
      nav={nav}
      more={
        <>
          <Text style={styles.body}>Record your body weight, or see goals for other lifts, on Settings → Strength Goals.</Text>
          <Button
            label="Open Settings → Strength Goals"
            variant="secondary"
            disabled={nav.busy}
            onPress={() => nav.openScreen('/settings/strength-goals')}
          />
        </>
      }
    >
      <Text style={styles.body}>{GOALS_STEP_INTRO}</Text>
      {maxes === null ? (
        <Text style={styles.body}>{GOALS_WAIT_FOR_MAXES}</Text>
      ) : maxes.length === 0 ? (
        <Text style={styles.body}>{GOALS_NO_LIFTS}</Text>
      ) : (
        <WhenRead read={read} what="Your strength goals">
          {(goals) => (
            <GoalCards program={program} maxes={maxes} goals={goals} bodyWeight={bodyWeight} unit={unit} onGoals={read.setData} onBusyChange={setSaving} />
          )}
        </WhenRead>
      )}
    </StepFrame>
  );
}

/** The goal cards of Settings → Strength Goals, for the lifts the program starts with a max. */
function GoalCards({
  program,
  maxes,
  goals,
  bodyWeight,
  unit,
  onGoals,
  onBusyChange,
}: {
  program: string;
  maxes: StartingMax[];
  goals: StrengthGoalResponse[];
  bodyWeight: BodyWeightResponse | null;
  unit: WeightUnit;
  onGoals: (goals: StrengthGoalResponse[]) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  // The goals stored now, kept as saves land. The ref holds the latest list before React
  // re-renders, so a save resuming after its `await` builds on any change another made.
  const goalsRef = useRef(goals);
  goalsRef.current = goals;
  const cardMaxes: TrainingMaxResponse[] = maxes.flatMap((m) =>
    m.weight === null ? [] : [{ lift: m.lift, weight: m.weight, unit: 'lbs' as const, dateUpdated: '' }],
  );
  const names = new Map(maxes.map((m) => [m.lift, m.name]));
  return (
    <LiftGoalCards
      program={program}
      maxes={cardMaxes}
      unit={unit}
      bodyWeight={bodyWeight}
      goals={goals}
      updateGoals={(update) => {
        goalsRef.current = update(goalsRef.current);
        onGoals(goalsRef.current);
        return goalsRef.current;
      }}
      nameOf={(lift) => names.get(lift) ?? lift}
      // Nothing else on this screen saves while a goal card is open, so no card is ever locked.
      locked={false}
      onBusyChange={onBusyChange}
    />
  );
}

function useStepStyles() {
  const { theme } = useTheme();
  return useMemo(() => makeStyles(theme), [theme]);
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    section: { gap: 12, alignSelf: 'stretch' },
    heading: { fontSize: 20, fontWeight: '700', color: theme.colorText },
    subheading: { fontSize: 18, fontWeight: '700', color: theme.colorText },
    body: { fontSize: 16, color: theme.colorText },
    strong: { fontWeight: '700' },
    value: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    label: { fontSize: 14, fontWeight: '600', color: theme.colorTextMuted },
    error: { fontSize: 14, color: theme.colorErrorText },
    inline: { gap: 6 },
    group: { gap: 6 },
    list: { gap: 4 },
  });
}
