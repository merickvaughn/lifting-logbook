'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  EquipmentItem,
  FocusBlock,
  FocusPoolEntry,
  FocusTarget,
  LiftMetadataResponse,
  UpdateFocusBlockRequest,
  WeightUnit,
} from '@lifting-logbook/types';
import {
  DEFAULT_FOCUS_DELOAD,
  FOCUS_AREAS,
  FOCUS_DELOADS,
  FOCUS_LIMITS,
  FOCUS_OVERLAPS,
  FOCUS_PROGRESSION_TYPES,
  FOCUS_SELECTIONS,
  isStrengthQuality,
} from '@lifting-logbook/types/values';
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
import Link from 'next/link';
import { Field } from '@/components/form/Field';
import { Seg } from '@/components/form/Seg';
import { Select } from '@/components/form/Select';
import { Stepper } from '@/components/form/Stepper';
import {
  DELOAD_HINTS,
  DELOAD_LABELS,
  FOCUS_PROGRESSION_LABELS,
  OVERLAP_LABELS,
  SELECTION_HINTS,
  SELECTION_LABELS,
  dropUnusedStandIns,
  focusLiftGroups,
  focusLiftOptions,
  focusRuleLines,
  isUsableStart,
  runLabel,
  shortDate,
  suggestDeload,
  type OwnLift,
} from '@lifting-logbook/view-models';
import { focusAreaKey, focusPeriodName, focusTargetOptions } from '@/lib/focusDisplay';
import { sharedWork } from '@lifting-logbook/view-models/focusWorkout';
import ConfirmRemove from './ConfirmRemove';
import FocusPoolRow, { type WaveIncrements } from './FocusPoolRow';
import styles from './focus.module.css';

const { MAX_POOL, MAX_TIMER_SEC } = FOCUS_LIMITS;

/** The dot in an area's colour. */
export function AreaDot({ area }: { area: FocusTarget }) {
  return <span className={`${styles.dot} ${styles[`area${focusAreaKey(area)}`]}`} aria-hidden="true" />;
}

/** How long a start date rests unchanged before it saves by itself. */
const START_SAVE_MS = 800;

/** The id of a focus block's card, which `?block=` scrolls into view (#1078). */
export function focusBlockCardId(id: string): string {
  return `focus-block-card-${id}`;
}

/**
 * One focus block: its header with priority controls (or, under Up next, its Remove), and its
 * editor when open.
 */
export default function FocusBlockCard({
  block,
  today,
  open,
  rank,
  first,
  last,
  sameArea,
  detected,
  programLifts,
  unit,
  waveIncrements,
  owned,
  customLifts,
  muscleOverrides,
  poolSaved = null,
  queued,
  onToggle,
  onMove,
  onPatch,
  onRemove,
}: {
  block: FocusBlock;
  today: string;
  open: boolean;
  /**
   * Its place among the running blocks, from 1. The stored priority also counts queued and ended
   * blocks, so showing it could skip a number (#2454).
   */
  rank: number;
  first: boolean;
  last: boolean;
  /** How many running blocks train this area, this one included. */
  sameArea: number;
  /** This week's planned lifts that train the area, or null while unknown. */
  detected: readonly string[] | null;
  programLifts: readonly string[];
  unit: WeightUnit;
  waveIncrements: WaveIncrements;
  /** The lifter's equipment, which a new target's pool is picked from (#2289); undefined with no saved list. */
  owned: readonly EquipmentItem[] | undefined;
  /** The lifter's own lifts, offered after the catalog's (#2702); archived ones aren't. */
  customLifts?: readonly OwnLift[] | undefined;
  /** The lifter's muscles for the lifts they changed, so a lift is judged as the workout judges it (#2702). */
  muscleOverrides?: readonly LiftMetadataResponse[] | undefined;
  /** A stored change to one of its pool lifts' settings, confirmed under the pool's heading (#2559). */
  poolSaved?: string | null;
  /**
   * For a block under Up next, what its header says after its dates: "queued", or "auto-roll from
   * Shoulders". It has no priority yet, and its Remove sits in the header (#2705).
   */
  queued?: string;
  onToggle: () => void;
  onMove: (delta: -1 | 1) => void;
  onPatch: (patch: UpdateFocusBlockRequest) => void;
  onRemove: () => void;
}) {
  const { area } = block;
  const range = blockRange(block);
  const bodyId = `focus-block-${block.id}`;
  const repeatId = `${bodyId}-repeat`;
  const quality = isStrengthQuality(area);
  const shared = sharedWork(area);
  const unitLabel = block.period === 'quarterly' ? 'quarter' : 'month';
  const forMacrocycle = block.period === 'macrocycle';
  // Auto-roll moves on to another area unless the user picks this one again.
  const nextArea = block.nextArea ?? FOCUS_AREAS.find((other) => other !== area) ?? area;

  const [startDraft, setStartDraft] = useState<string | null>(null);
  // A macrocycle block's start past its end, which wasn't saved: said, not silently undone (#2672).
  const [refusedStart, setRefusedStart] = useState<string | null>(null);
  // Only while it is still a macrocycle block whose end the date is past.
  const pastEnd = forMacrocycle && refusedStart !== null && refusedStart > range.end ? refusedStart : null;
  function commitStart() {
    if (startDraft !== null && startDraft !== block.start && isUsableStart(block, startDraft, today)) {
      onPatch({ start: startDraft });
    }
    // ISO dates compare correctly as strings; `pastEnd` checks it is still past the end.
    setRefusedStart(startDraft !== null && isIsoDate(startDraft) ? startDraft : null);
    setStartDraft(null);
  }
  const usableDraft = startDraft !== null && startDraft !== block.start && isUsableStart(block, startDraft, today);
  /**
   * Saving this date moves the block between the running list and Up next (#2705), taking this
   * card and field away from where they are.
   */
  const draftStatus = usableDraft ? blockStatus({ ...block, start: startDraft }, today) : null;
  const draftLeaves = draftStatus !== null && draftStatus !== blockStatus(block, today);
  const latestCommit = useRef(commitStart);
  useEffect(() => {
    latestCommit.current = commitStart;
  });
  // Saves once the date rests, so a reload without leaving the field keeps it (#2337). A date that
  // takes the card away waits for Enter or blur, since it may be a month typed before its day.
  useEffect(() => {
    if (!usableDraft || draftLeaves) return;
    const timer = setTimeout(() => latestCommit.current(), START_SAVE_MS);
    return () => clearTimeout(timer);
  }, [startDraft, usableDraft, draftLeaves]);

  const toggle = useRef<HTMLButtonElement>(null);
  const poolHeading = useRef<HTMLHeadingElement>(null);
  const deloadSuggestion = suggestDeload(block);
  // Production deploys the web before the API, so for a few minutes an API from before #2234 can
  // send no choice. It plans as No change, so show that rather than an empty control.
  const deload = block.deload ?? DEFAULT_FOCUS_DELOAD;
  const setPool = (pool: FocusPoolEntry[]) => onPatch({ pool });
  // Built once per change, not per pool row: every lift not in the pool, the block's first, judged
  // by the lifter's muscles as the planner judges them (#2702).
  const resolveMuscles = useMemo(() => buildMuscleTargetResolver(muscleOverrides ?? []), [muscleOverrides]);
  const liftChoiceInput = useMemo(
    () => ({ exclude: block.pool.map((entry) => entry.lift), owned, customLifts, resolveMuscles }),
    [block.pool, owned, customLifts, resolveMuscles],
  );
  const liftChoices = useMemo(() => focusLiftOptions(area, liftChoiceInput), [area, liftChoiceInput]);
  // "+ Add lift…" lists the same lifts under headings (#2724); a substitute's list is already a group.
  const liftGroups = useMemo(() => focusLiftGroups(area, liftChoiceInput), [area, liftChoiceInput]);
  const poolFull = block.pool.length >= MAX_POOL;
  // Lifts added on this visit, whose rows say their prescription is a starting point (#2725).
  const [addedHere, setAddedHere] = useState<ReadonlySet<string>>(() => new Set());
  const markAdded = (lift: string) => setAddedHere((before) => new Set(before).add(lift));
  /** Saves a row's change, dropping a stand-in its old substitute added that nothing uses now. */
  const changeRow = (index: number, next: FocusPoolEntry, added?: FocusPoolEntry) => {
    const before = block.pool[index];
    const pool = [...block.pool.map((other, i) => (i === index ? next : other)), ...(added ? [added] : [])];
    setPool(dropUnusedStandIns(pool, [before?.ruleInstead, before?.swapTo], area));
  };
  // A collapsed card still says which lifts sit out when (#2606).
  const ruleLines = open ? [] : focusRuleLines(block, storedIdListing(programLifts));
  const setTimer = (key: keyof FocusBlock['timer'], value: number) =>
    onPatch({ timer: { ...block.timer, [key]: value } });

  let overlapHint = 'Per-lift rules below also apply.';
  if (detected) {
    overlapHint =
      (detected.length > 0 ?
        `This week, ${detected.join(', ')} train ${quality ? 'muscles these lifts do' : shared}.`
      : quality ? 'No lift planned this week shares a primary mover with these lifts on the same day.'
      : `No lift planned this week has ${shared} as a primary mover.`) + ` ${overlapHint}`;
  }

  return (
    <li id={focusBlockCardId(block.id)} className={styles.blockCard}>
      <div className={styles.blockHead}>
        <button
          ref={toggle}
          type="button"
          className={`${styles.blockToggle} focus-ring`}
          aria-expanded={open}
          aria-controls={bodyId}
          aria-describedby={sameArea > 1 ? repeatId : undefined}
          onClick={onToggle}
        >
          <span className={`${styles.toggleIcon} ${open ? styles.toggleIconOpen : ''}`} aria-hidden="true">
            ›
          </span>
          <AreaDot area={area} />
          <span className={styles.blockName}>{area}</span>
          <span className={styles.blockMeta}>
            {queued ? `${rangeLabel(block)} · ${queued}` : `${focusPeriodName(block.period)} · ${rangeLabel(block)}`}
          </span>
        </button>
        {queued ?
          <ConfirmRemove
            label="Remove"
            name={`${area} (${rangeLabel(block)})`}
            buttonName={`Remove ${area} (${rangeLabel(block)})`}
            onConfirm={onRemove}
          />
        : <span className={styles.priority}>
          <span>P{rank}</span>
          <button
            type="button"
            className={`${styles.prioBtn} focus-ring`}
            aria-label={`Raise priority of ${area}`}
            disabled={first}
            onClick={() => onMove(-1)}
          >
            ↑
          </button>
          <button
            type="button"
            className={`${styles.prioBtn} focus-ring`}
            aria-label={`Lower priority of ${area}`}
            disabled={last}
            onClick={() => onMove(1)}
          >
            ↓
          </button>
        </span>
        }
      </div>

      {sameArea > 1 && (
        <p id={repeatId} className={styles.repeatNote}>
          {sameArea} {area} focus blocks are running. This one’s lifts:{' '}
          {block.pool.length > 0 ? block.pool.map((entry) => entry.lift).join(', ') : 'none yet'}. The sets of each block
          count, so a workout can list the same lift more than once.
        </p>
      )}
      {ruleLines.length > 0 && (
        <ul className={styles.ruleLines} aria-label={`${area} sit-out rules`}>
          {ruleLines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}

      <div id={bodyId} className={styles.blockBody} hidden={!open}>
        {open && (
          <>
            {/* Every setting saves as it changes, which nothing else on the page says (#2629). At the
                top, where a new block's card is brought into view. */}
            <p className={`${styles.muted} ${styles.saveNote}`}>Changes save as you make them. Done, at the end, closes the block.</p>
            <Field label="Area or quality">
              <Select<FocusTarget>
                label="Area or quality"
                value={area}
                options={focusTargetOptions()}
                // A new area needs new lifts, and a quality its own way of using them.
                onChange={(next) => onPatch({ area: next, ...focusSettingsFor(next, block, owned) })}
              />
            </Field>
            <Field label="Period" hint={`Runs ${runLabel(range.start, range.end)}`}>
              <Seg
                label="Period"
                // A macrocycle block is made in the next macrocycle's setup; here it can only switch
                // to a month or a quarter (#2672).
                options={[
                  ['quarterly', 'Quarterly'],
                  ['monthly', 'Monthly'],
                  ...(forMacrocycle ? ([['macrocycle', 'For the macrocycle']] as const) : []),
                ]}
                value={block.period}
                onChange={(period) => onPatch({ period })}
              />
            </Field>
            <Field
              label="Starts"
              hint={
                draftLeaves ?
                  `Not saved yet. Press Enter or leave the date to save it; the block then moves to ${draftStatus === 'active' ? 'Active focus blocks' : 'Up next'}.`
                : forMacrocycle ?
                  `Any day up to the macrocycle’s last workout, ${shortDate(range.end)}`
                : block.align === 'calendar' ?
                  `Aligned to calendar ${unitLabel}s`
                : `Runs one ${unitLabel} from this date`
              }
            >
              <div className={styles.row}>
                {!forMacrocycle && (
                  <Seg
                    label="Starts"
                    options={[
                      ['calendar', 'Calendar'],
                      ['custom', 'Custom date'],
                    ]}
                    value={block.align}
                    onChange={(align) => onPatch({ align })}
                  />
                )}
                {block.align === 'custom' && (
                  <input
                    type="date"
                    className={`${styles.dateInput} focus-ring`}
                    aria-label="Start date"
                    max={forMacrocycle ? range.end : undefined}
                    aria-invalid={pastEnd !== null || undefined}
                    aria-describedby={pastEnd !== null ? `${bodyId}-past-end` : undefined}
                    // A date input reports a complete value on every keystroke of the
                    // year ("0002-…", "0020-…"), so the value saves once it rests, or
                    // on blur or Enter, and only when it is a date the block can run from.
                    value={startDraft ?? block.start}
                    onChange={(e) => {
                      setStartDraft(e.target.value);
                      setRefusedStart(null);
                    }}
                    onBlur={commitStart}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return;
                      // A date that moves the block hands focus to its card's toggle in the other
                      // list before this key's keypress, which would then press it shut (#2705).
                      e.preventDefault();
                      e.currentTarget.blur();
                    }}
                  />
                )}
              </div>
              {pastEnd !== null && (
                <p id={`${bodyId}-past-end`} className={styles.alert} role="alert">
                  Not saved: {shortDate(pastEnd)} is after the macrocycle’s last workout, {shortDate(range.end)}.
                  Choose a day up to then.
                </p>
              )}
            </Field>
            <Field
              label="Selection"
              hint={`${SELECTION_HINTS[block.selection]} Can be changed per day on the workout.`}
              stack
            >
              <Seg
                label="Selection"
                options={FOCUS_SELECTIONS.map((selection) => [selection, SELECTION_LABELS[selection]] as const)}
                value={block.selection}
                onChange={(selection) => onPatch({ selection })}
              />
            </Field>
            <Field label={`When planned work trains ${shared}`} hint={overlapHint} stack>
              <Seg
                label={`When planned work trains ${shared}`}
                options={FOCUS_OVERLAPS.map((overlap) => [overlap, OVERLAP_LABELS[overlap]] as const)}
                value={block.overlap}
                onChange={(overlap) => onPatch({ overlap })}
              />
            </Field>
            <Field
              label="In a deload week"
              hint={`${DELOAD_HINTS[deload]} Suggested: ${DELOAD_LABELS[deloadSuggestion.choice]}. ${deloadSuggestion.reason}`}
              stack
            >
              <Seg
                label="In a deload week"
                options={FOCUS_DELOADS.map((deload) => [deload, DELOAD_LABELS[deload]] as const)}
                value={deload}
                onChange={(deload) => onPatch({ deload })}
              />
            </Field>
            <Field
              label="Progression"
              hint={
                block.progression === 'manual' ?
                  'The same sets, reps and weight until you change them. For a hold or a carry, 1 rep is one timed effort, and 0 weight means none added.'
                : undefined
              }
              stack
            >
              <Seg
                label="Progression"
                options={FOCUS_PROGRESSION_TYPES.map((progression) => [progression, FOCUS_PROGRESSION_LABELS[progression]] as const)}
                value={block.progression}
                onChange={(progression) => onPatch({ progression })}
              />
            </Field>

            <h3 ref={poolHeading} tabIndex={-1} className={styles.subTitle}>
              Lift pool
            </h3>
            <ul className={styles.poolList}>
              {block.pool.map((entry, index) => (
                <FocusPoolRow
                  key={entry.lift}
                  block={block}
                  entry={entry}
                  programLifts={programLifts}
                  unit={unit}
                  waveIncrements={waveIncrements}
                  onChange={(next) => changeRow(index, next)}
                  onChangeLift={(next) => setPool(block.pool.map((other) => (other.lift === next.lift ? next : other)))}
                  onAddLift={(next, added) => {
                    markAdded(added.lift);
                    changeRow(index, next, added);
                  }}
                  liftChoices={poolFull ? [] : liftChoices}
                  isNew={addedHere.has(entry.lift)}
                  resolveMuscles={resolveMuscles}
                  onRemove={() => {
                    // Focus was on the lift's own button, which goes with it.
                    poolHeading.current?.focus();
                    // A lift that swapped to the removed one keeps itself instead, and a rule lift
                    // that did the removed one instead goes back to skipping.
                    setPool(
                      block.pool
                        .filter((_, i) => i !== index)
                        .map((other) => {
                          const { ruleInstead, ...rest } = other;
                          const kept = ruleInstead === entry.lift ? rest : other;
                          return kept.swapTo === entry.lift ? { ...kept, swapTo: '' } : kept;
                        }),
                    );
                  }}
                />
              ))}
            </ul>
            {block.pool.length === 0 && (
              <p className={styles.muted}>
                No lifts in the pool yet.
                {/* Says why when the equipment is the reason, which a new pool can't show (#2289). */}
                {owned !== undefined && defaultFocusPool(area, owned).length === 0 && defaultFocusPool(area).length > 0 && (
                  <>
                    {' '}
                    None of the lifts usually picked for {area} fit{' '}
                    <Link href="/settings/equipment">your equipment</Link>; add one below.
                  </>
                )}
              </p>
            )}
            {!poolFull && (
              <div className={`${styles.row} ${styles.addRow}`}>
                <Select
                  label={`Add a lift to the ${area} pool`}
                  value=""
                  // Every lift, the area's or quality's first, then the lifter's own (#2702), under headings (#2724).
                  options={[
                    ['', '+ Add lift…'] as const,
                    ...liftGroups,
                  ]}
                  onChange={(lift) => {
                    // Starts as the block's own lifts would: a quality's reps, no made-up weight for a hold.
                    if (!lift) return;
                    markAdded(lift);
                    setPool([...block.pool, focusPoolEntryFor(lift, area)]);
                  }}
                />
              </div>
            )}
            {/* Always rendered, so a screen reader announces the text when it appears. It sticks to
                the bottom of the screen while the pool is in view, so it shows beside whichever
                control a lifter changed, even on a phone (#2559). */}
            <p role="status" className={styles.poolSaved}>
              {poolSaved}
            </p>

            <h3 className={styles.subTitle}>Timer</h3>
            <div className={styles.timerGrid}>
              <div className={styles.mini}>
                <span aria-hidden="true">Setup</span>
                <Stepper
                  name="Setup time"
                  value={block.timer.prep}
                  step={5}
                  max={MAX_TIMER_SEC}
                  format={formatDuration}
                  onChange={(v) => setTimer('prep', v)}
                />
              </div>
              <div className={styles.mini}>
                <span aria-hidden="true">Set</span>
                <Stepper
                  name="Set time"
                  value={block.timer.set}
                  step={5}
                  max={MAX_TIMER_SEC}
                  format={formatDuration}
                  onChange={(v) => setTimer('set', v)}
                />
              </div>
              <div className={styles.mini}>
                <span aria-hidden="true">Rest</span>
                <Stepper
                  name="Rest time"
                  value={block.timer.rest}
                  step={15}
                  max={MAX_TIMER_SEC}
                  format={formatDuration}
                  onChange={(v) => setTimer('rest', v)}
                />
              </div>
            </div>

            <Field
              label="When it ends"
              hint={
                forMacrocycle ?
                  // A macrocycle block gets no renewal prompt (#2672).
                  'Let it end: the next macrocycle’s setup is where you add what follows. Auto-roll: the next area runs a month from the day after. A summary of volume and PRs is shown either way.'
                : 'A summary of volume and PRs is shown either way.'
              }
            >
              <div className={styles.row}>
                <Seg
                  label="When it ends"
                  options={[
                    ['prompt', forMacrocycle ? 'Let it end' : 'Prompt me'],
                    ['autoroll', 'Auto-roll'],
                  ]}
                  value={block.onEnd}
                  onChange={(onEnd) =>
                    onPatch(
                      onEnd === 'autoroll' ?
                        { onEnd, nextArea: nextArea }
                      : { onEnd, nextArea: null },
                    )
                  }
                />
                {block.onEnd === 'autoroll' && (
                  <Select<FocusTarget>
                    label="Next area or quality"
                    value={nextArea}
                    options={focusTargetOptions(undefined, (next) => `Next: ${next}`)}
                    onChange={(nextArea) => onPatch({ nextArea })}
                  />
                )}
              </div>
            </Field>

            {/* Done ends the card's long Tab walk: it closes the card and goes back to its header (#2526). */}
            <div className={`${styles.row} ${styles.cardEnd}`}>
              {/* A queued block's Remove is in its header already. */}
              {!queued && (
                <ConfirmRemove label="Remove this focus block" name={`${area} (${rangeLabel(block)})`} danger onConfirm={onRemove} />
              )}
              <span className={styles.cardDone}>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnPrimary} focus-ring`}
                  aria-label={`Done with ${area} (${rangeLabel(block)})`}
                  onClick={() => {
                    toggle.current?.focus();
                    onToggle();
                  }}
                >
                  Done
                </button>
              </span>
            </div>
          </>
        )}
      </div>
    </li>
  );
}
