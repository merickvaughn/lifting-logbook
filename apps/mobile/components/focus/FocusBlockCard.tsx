import {
  blockRange,
  blockStatus,
  buildMuscleTargetResolver,
  defaultFocusPool,
  focusPoolEntryFor,
  focusSettingsFor,
  formatDuration,
  isIsoDate,
  rangeLabel,
  storedIdListing,
} from '@lifting-logbook/core';
import type { FocusBlock, FocusPoolEntry, FocusTarget, UpdateFocusBlockRequest } from '@lifting-logbook/types';
import {
  DEFAULT_FOCUS_DELOAD,
  FOCUS_AREAS,
  FOCUS_DELOADS,
  FOCUS_LIMITS,
  FOCUS_OVERLAPS,
  FOCUS_PROGRESSION_TYPES,
  FOCUS_SELECTIONS,
} from '@lifting-logbook/types/values';
import {
  DELOAD_HINTS,
  DELOAD_LABELS,
  FOCUS_PROGRESSION_LABELS,
  FOCUS_PROGRESSION_SHAPES,
  OVERLAP_LABELS,
  SELECTION_HINTS,
  SELECTION_LABELS,
  changePoolLift,
  joinsPool,
  focusLiftGroups,
  focusLiftOptions,
  focusOnEndHint,
  focusPeriodName,
  focusRuleLines,
  isUsableStart,
  overlapHint,
  removePoolLift,
  runLabel,
  shortDate,
  suggestDeload,
} from '@lifting-logbook/view-models/focus';
import { sharedWork } from '@lifting-logbook/view-models/focusWorkout';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { dateKeyboard } from '../../lib/dateKeyboard';
import type { FocusScreenContext } from '../../lib/useFocusSetup';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { ChoiceSheet } from '../ChoiceSheet';
import { SegmentedControl } from '../SegmentedControl';
import { Stepper } from '../Stepper';
import { TextField } from '../TextField';
import { FocusPoolRow } from './FocusPoolRow';
import { AreaDot, ConfirmRemove, Field, TargetChoice } from './parts';

const { MAX_POOL, MAX_TIMER_SEC } = FOCUS_LIMITS;

type Props = {
  block: FocusBlock;
  today: string;
  open: boolean;
  /** A running block's place among the running blocks, from 1 (#2454), and moving it; none under Up next. */
  priority?: { rank: number; first: boolean; last: boolean; onMove: (delta: -1 | 1) => void };
  /** How many running blocks train this area, this one included. */
  sameArea?: number;
  /** This week's planned lifts that train the area, or null while unknown. */
  detected: readonly string[] | null;
  context: Pick<FocusScreenContext, 'programLifts' | 'owned' | 'unit' | 'waveIncrements' | 'customLifts' | 'muscleOverrides'>;
  /** For a block under Up next: "queued", or "auto-roll from Shoulders". It has no priority yet (#2705). */
  queued?: string;
  /** The last stored change to this block's pool, said under it (#2559); null when there is none. */
  poolSaved?: string | null;
  onToggle: () => void;
  onPatch: (patch: UpdateFocusBlockRequest) => void;
  onRemove: () => void;
};

/**
 * One focus block, as the web's `FocusBlockCard` (#3377): its header with priority controls (or,
 * under Up next, what queued it), and its settings when open, its lift pool among them (#3376).
 * Every setting saves as it changes.
 */
export function FocusBlockCard({
  block,
  today,
  open,
  priority,
  sameArea = 1,
  detected,
  context,
  queued,
  poolSaved = null,
  onToggle,
  onPatch,
  onRemove,
}: Props) {
  const { theme } = useTheme();
  const { area } = block;
  const range = blockRange(block);
  const shared = sharedWork(area);
  const unitLabel = block.period === 'quarterly' ? 'quarter' : 'month';
  const forMacrocycle = block.period === 'macrocycle';
  // Auto-roll moves on to another area unless the lifter picks this one again.
  const nextArea = block.nextArea ?? FOCUS_AREAS.find((other) => other !== area) ?? area;
  const name = `${area} (${rangeLabel(block)})`;
  const deload = block.deload ?? DEFAULT_FOCUS_DELOAD;
  const deloadSuggestion = suggestDeload(block);
  const ruleLines = open ? [] : focusRuleLines(block, storedIdListing(context.programLifts));
  const setTimer = (key: keyof FocusBlock['timer'], value: number) => onPatch({ timer: { ...block.timer, [key]: value } });
  const setPool = (pool: FocusPoolEntry[]) => onPatch({ pool });
  // Built once per change, not per pool row: every lift not in the pool, the block's first, judged
  // by the lifter's muscles as the planner judges them (#2702).
  const { owned, customLifts, muscleOverrides } = context;
  const resolveMuscles = useMemo(() => buildMuscleTargetResolver(muscleOverrides ?? []), [muscleOverrides]);
  const liftChoiceInput = useMemo(
    () => ({ exclude: block.pool.map((entry) => entry.lift), owned, customLifts, resolveMuscles }),
    [block.pool, owned, customLifts, resolveMuscles],
  );
  const liftChoices = useMemo(() => focusLiftOptions(area, liftChoiceInput), [area, liftChoiceInput]);
  const liftGroups = useMemo(() => focusLiftGroups(area, liftChoiceInput), [area, liftChoiceInput]);
  const poolFull = block.pool.length >= MAX_POOL;
  // Lifts added on this visit, whose rows say their prescription is a starting point (#2725).
  const [addedHere, setAddedHere] = useState<ReadonlySet<string>>(() => new Set());
  const markAdded = (lift: string) => setAddedHere((before) => new Set(before).add(lift));

  // The start date is typed, so it saves once it is a whole date the block can run from: on
  // Done typing or on leaving the field. A macrocycle block's start past its end is said, not saved (#2672).
  const [startDraft, setStartDraft] = useState<string | null>(null);
  const [refusedStart, setRefusedStart] = useState<string | null>(null);
  const pastEnd = forMacrocycle && refusedStart !== null && refusedStart > range.end ? refusedStart : null;
  const usableDraft = startDraft !== null && startDraft !== block.start && isUsableStart(block, startDraft, today);
  const draftStatus = usableDraft ? blockStatus({ ...block, start: startDraft }, today) : null;
  const draftLeaves = draftStatus !== null && draftStatus !== blockStatus(block, today);
  function commitStart() {
    if (usableDraft) onPatch({ start: startDraft });
    setRefusedStart(startDraft !== null && isIsoDate(startDraft) ? startDraft : null);
    setStartDraft(null);
  }
  // Done or going back can close the card while the field still has focus, and a press there
  // doesn't blur it first, so a usable date still typed in saves as the card closes (#3383 review).
  const commitOnClose = useRef(commitStart);
  commitOnClose.current = commitStart;
  useEffect(() => {
    if (!open) return;
    return () => commitOnClose.current();
  }, [open]);

  const text = { fontSize: 16, color: theme.colorText } as const;
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;

  return (
    <Card testID={`focus-block-${block.id}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${area}, ${queued ? `${rangeLabel(block)}, ${queued}` : `${focusPeriodName(block.period)}, ${rangeLabel(block)}`}`}
          accessibilityHint={open ? 'Closes its settings' : 'Opens its settings'}
          accessibilityState={{ expanded: open }}
          onPress={onToggle}
          style={{ flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 }}
        >
          <Text importantForAccessibility="no" style={{ fontSize: 18, color: theme.colorTextMuted }}>
            {open ? '⌄' : '›'}
          </Text>
          <AreaDot area={area} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 17, fontWeight: '700', color: theme.colorTextHeading }}>{area}</Text>
            <Text style={muted}>{queued ? `${rangeLabel(block)} · ${queued}` : `${focusPeriodName(block.period)} · ${rangeLabel(block)}`}</Text>
          </View>
        </Pressable>
        {priority ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {/* In words: "P1" wasn't understood (#3517). */}
            <Text accessibilityLabel={`Priority ${priority.rank}`} style={{ ...text, fontWeight: '700' }}>
              Priority {priority.rank}
            </Text>
            <PriorityButton label={`Raise priority of ${area}`} symbol="↑" disabled={priority.first} onPress={() => priority.onMove(-1)} />
            <PriorityButton label={`Lower priority of ${area}`} symbol="↓" disabled={priority.last} onPress={() => priority.onMove(1)} />
          </View>
        ) : null}
      </View>

      {sameArea > 1 ? (
        <Text style={muted}>
          {sameArea} {area} focus blocks are running. This one’s lifts:{' '}
          {block.pool.length > 0 ? block.pool.map((entry) => entry.lift).join(', ') : 'none yet'}. The sets of each block count, so
          a workout can list the same lift more than once.
        </Text>
      ) : null}
      {ruleLines.map((line) => (
        <Text key={line} style={muted}>
          {line}
        </Text>
      ))}
      {queued && !open ? <ConfirmRemove label="Remove" name={name} onConfirm={onRemove} /> : null}

      {open ? (
        <View style={{ gap: 16 }}>
          <Text style={muted}>Changes save as you make them. Done, at the end, closes these settings.</Text>
          <Field label="Area or quality">
            <TargetChoice
              label="Area or quality"
              value={area}
              // A new area needs new lifts, and a quality its own way of using them.
              onChange={(next) => onPatch({ area: next, ...focusSettingsFor(next, block, context.owned) })}
            />
          </Field>
          <Field label="Period" hint={`Runs ${runLabel(range.start, range.end)}`}>
            <SegmentedControl
              label="Period"
              // A macrocycle block is made in the next macrocycle's setup; here it can only switch
              // to a month or a quarter (#2672).
              options={[
                { value: 'quarterly', label: 'Quarterly' },
                { value: 'monthly', label: 'Monthly' },
                ...(forMacrocycle ? [{ value: 'macrocycle' as const, label: 'For the macrocycle' }] : []),
              ]}
              value={block.period}
              onChange={(period) => onPatch({ period })}
            />
          </Field>
          <Field
            label="Starts"
            hint={
              draftLeaves ? `Not saved yet. Press Done to save it; the block then moves to ${draftStatus === 'active' ? 'Active focus blocks' : 'Up next'}.`
              : forMacrocycle ? `Any day up to the macrocycle’s last workout, ${shortDate(range.end)}`
              : block.align === 'calendar' ? `Aligned to calendar ${unitLabel}s`
              : `Runs one ${unitLabel} from this date`
            }
          >
            {forMacrocycle ? null : (
              <SegmentedControl
                label="Starts"
                options={[
                  { value: 'calendar', label: 'Calendar' },
                  { value: 'custom', label: 'Custom date' },
                ]}
                value={block.align}
                onChange={(align) => onPatch({ align })}
              />
            )}
            {block.align === 'custom' ? (
              <TextField
                label="Start date (YYYY-MM-DD)"
                value={startDraft ?? block.start}
                keyboardType={dateKeyboard()}
                maxLength={10}
                returnKeyType="done"
                error={pastEnd === null ? null : `Not saved: ${shortDate(pastEnd)} is after the macrocycle’s last workout, ${shortDate(range.end)}. Choose a day up to then.`}
                onChangeText={(value) => {
                  setStartDraft(value);
                  setRefusedStart(null);
                }}
                onSubmitEditing={commitStart}
                onBlur={commitStart}
              />
            ) : null}
          </Field>
          <Field label="Selection" hint={`${SELECTION_HINTS[block.selection]} Can be changed per day on the workout.`}>
            <SegmentedControl
              label="Selection"
              options={FOCUS_SELECTIONS.map((selection) => ({ value: selection, label: SELECTION_LABELS[selection] }))}
              value={block.selection}
              onChange={(selection) => onPatch({ selection })}
            />
          </Field>
          <Field label={`When planned work trains ${shared}`} hint={overlapHint(area, detected)}>
            <SegmentedControl
              label={`When planned work trains ${shared}`}
              options={FOCUS_OVERLAPS.map((overlap) => ({ value: overlap, label: OVERLAP_LABELS[overlap] }))}
              value={block.overlap}
              onChange={(overlap) => onPatch({ overlap })}
            />
          </Field>
          <Field
            label="In a deload week"
            hint={`${DELOAD_HINTS[deload]} Suggested: ${DELOAD_LABELS[deloadSuggestion.choice]}. ${deloadSuggestion.reason}`}
          >
            <SegmentedControl
              label="In a deload week"
              options={FOCUS_DELOADS.map((choice) => ({ value: choice, label: DELOAD_LABELS[choice] }))}
              value={deload}
              onChange={(choice) => onPatch({ deload: choice })}
            />
          </Field>
          <Field
            label="Progression"
            // What the chosen progression does, since "% of TM" and "RPE" weren't understood (#3517).
            hint={
              block.progression === 'manual' ?
                'The same sets, reps and weight until you change them. For a hold or a carry, 1 rep is one timed effort, and 0 weight means none added.'
              : `${FOCUS_PROGRESSION_SHAPES[block.progression]}.`
            }
          >
            <SegmentedControl
              label="Progression"
              options={FOCUS_PROGRESSION_TYPES.map((progression) => ({ value: progression, label: FOCUS_PROGRESSION_LABELS[progression] }))}
              value={block.progression}
              onChange={(progression) => onPatch({ progression })}
            />
          </Field>

          <View style={{ gap: 8 }}>
            <View testID={`focus-pool-head-${block.id}`} style={{ gap: 8 }}>
              <Text accessibilityRole="header" style={{ fontSize: 17, fontWeight: '700', color: theme.colorTextHeading }}>
                Lift pool
              </Text>
              {/* The status line is at the top of the screen, so the last save of this pool is said here
                  too (#2559), under its heading, in view of the Remove just tapped (#3517). */}
              {poolSaved ? <Text style={{ ...text, fontWeight: '600' }}>{poolSaved}</Text> : null}
            </View>
            {block.pool.map((entry, index) => (
              <FocusPoolRow
                key={entry.lift}
                block={block}
                entry={entry}
                programLifts={context.programLifts}
                unit={context.unit}
                waveIncrements={context.waveIncrements}
                today={today}
                onChange={(next, chosen) => {
                  if (chosen && joinsPool(block.pool, chosen)) markAdded(chosen);
                  setPool(changePoolLift(block, index, next, chosen));
                }}
                onChangeLift={(next) => setPool(block.pool.map((other) => (other.lift === next.lift ? next : other)))}
                liftChoices={poolFull ? [] : liftChoices}
                resolveMuscles={resolveMuscles}
                isNew={addedHere.has(entry.lift)}
                onRemove={() => setPool(removePoolLift(block.pool, index))}
              />
            ))}
            {block.pool.length === 0 ?
              <Text style={text}>
                No lifts in the pool yet.
                {/* Says why when the equipment is the reason, which a new pool can't show (#2289). */}
                {context.owned !== undefined && defaultFocusPool(area, context.owned).length === 0 && defaultFocusPool(area).length > 0 ?
                  ` None of the lifts usually picked for ${area} fit your equipment; add one below.`
                : ''}
              </Text>
            : null}
            {poolFull ?
              <Text style={muted}>The pool is full at {MAX_POOL} lifts. Remove one to add another.</Text>
            : <ChoiceSheet
                label={`Add a lift to the ${area} pool`}
                placeholder="choose one"
                value=""
                // Every lift, the area's or quality's first, then the lifter's own (#2702), under headings (#2724).
                options={liftGroups.flatMap(({ heading, options }) => options.map(([value, label]) => ({ value, label, heading })))}
                onChange={(lift) => {
                  // Starts as the block's own lifts would: a quality's reps, no made-up weight for a hold.
                  markAdded(lift);
                  setPool([...block.pool, focusPoolEntryFor(lift, area)]);
                }}
              />
            }
          </View>

          <View style={{ gap: 8 }}>
            <Text accessibilityRole="header" style={{ fontSize: 17, fontWeight: '700', color: theme.colorTextHeading }}>
              Timer
            </Text>
            <TimerRow label="Setup">
              <Stepper name="Setup time" value={block.timer.prep} step={5} max={MAX_TIMER_SEC} format={formatDuration} onChange={(v) => setTimer('prep', v)} />
            </TimerRow>
            <TimerRow label="Set">
              <Stepper name="Set time" value={block.timer.set} step={5} max={MAX_TIMER_SEC} format={formatDuration} onChange={(v) => setTimer('set', v)} />
            </TimerRow>
            <TimerRow label="Rest">
              <Stepper name="Rest time" value={block.timer.rest} step={15} max={MAX_TIMER_SEC} format={formatDuration} onChange={(v) => setTimer('rest', v)} />
            </TimerRow>
          </View>

          <Field
            label="When it ends"
            hint={focusOnEndHint(forMacrocycle)}
          >
            <SegmentedControl
              label="When it ends"
              options={[
                { value: 'prompt', label: forMacrocycle ? 'Let it end' : 'Prompt me' },
                { value: 'autoroll', label: 'Auto-roll' },
              ]}
              value={block.onEnd}
              onChange={(onEnd) => onPatch(onEnd === 'autoroll' ? { onEnd, nextArea } : { onEnd, nextArea: null })}
            />
            {block.onEnd === 'autoroll' ? (
              <TargetChoice label="Next area or quality" value={nextArea} onChange={(next: FocusTarget) => onPatch({ nextArea: next })} />
            ) : null}
          </Field>

          <ConfirmRemove label={queued ? 'Remove' : 'Remove this focus block'} name={name} onConfirm={onRemove} />
          <Button label="Done" accessibilityLabel={`Done with ${name}`} onPress={onToggle} />
        </View>
      ) : null}
    </Card>
  );
}

function PriorityButton({ label, symbol, disabled, onPress }: { label: string; symbol: string; disabled: boolean; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 48,
        height: 48,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderRadius: 8,
        borderColor: theme.colorBorderStrong,
        // Disabled is drawn like Button's: the alternate surface behind muted text.
        backgroundColor: disabled || pressed ? theme.colorSurfaceAlt : 'transparent',
      })}
    >
      <Text style={{ fontSize: 18, fontWeight: '700', color: disabled ? theme.colorTextMuted : theme.colorText }}>{symbol}</Text>
    </Pressable>
  );
}

function TimerRow({ label, children }: { label: string; children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
      <Text importantForAccessibility="no" style={{ fontSize: 16, color: theme.colorText }}>
        {label}
      </Text>
      {children}
    </View>
  );
}
