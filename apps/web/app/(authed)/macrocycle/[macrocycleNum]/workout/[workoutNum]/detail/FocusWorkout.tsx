'use client';

import { useEffect, useId, useMemo, useRef, useState, useTransition, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type {
  FocusDayPlanResponse,
  FocusDayState,
  FocusPlacement,
  FocusPlanGroupResponse,
  FocusSelection,
  WeightUnit,
} from '@lifting-logbook/types';
import {
  FOCUS_SELECTIONS,
} from '@lifting-logbook/types/values';
import { GROUP_KIND_LABELS, groupKindOf, rangeLabel } from '@lifting-logbook/core';
import { FOCUS_STYLE_LABELS, focusLiftGroups, offTargetText, outsidePoolText } from '@lifting-logbook/view-models';
import { SelectOptions } from '@/components/form/Select';
import { saveFocusDayState } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import {
  FOCUS_PROGRESSION_LABEL,
  FOCUS_SELECTION_LABEL,
  deloadGroupNote,
  deloadNote,
  describePrescription,
  focusRowIds,
  groupOverlapNote,
  insteadNote,
  interleavedOrder,
  moveRow,
  overlapNote,
  plannedRowGroups,
  plannedRowIds,
  plannedSeconds,
  skipReason,
  timerHint,
  toMinutes,
  workoutOrder,
} from '@lifting-logbook/view-models/focusWorkout';
import { focusAreaKey } from '@/lib/focusDisplay';
import { plannedLiftName, type CustomLiftName } from '@/lib/liftNames';
import type { SlotEquipment } from '@/lib/loadEquipmentMarker';
import { useTimerRowState } from '@/components/timer/WorkoutTimerProvider';
import SetPlayHint from './SetPlayHint';
import CollapsibleLiftList, { type FocusLiftRow, type LiftDetail, type LiftListRow } from './CollapsibleLiftList';
import styles from './detail.module.css';

interface Props {
  program: string;
  macrocycleNum: number;
  /** The macrocycle's stable id, sent with each save (#1198). */
  macrocycleId?: string | undefined;
  workoutNum: number;
  week: number;
  unit: WeightUnit;
  liftDetails: LiftDetail[];
  /** The lifter's custom lifts, to show a lift stored under a custom lift's id by its name (#1780). */
  customLifts?: readonly CustomLiftName[] | undefined;
  /** What each planned lift says about equipment and swaps, by position (#2288). */
  equipment?: readonly SlotEquipment[] | undefined;
  /** Each planned lift's logged working sets, by position (#2731). */
  loggedSetNums?: readonly (readonly number[])[] | undefined;
  plan: FocusDayPlanResponse;
}

const PLACEMENTS: readonly [FocusPlacement, string][] = [
  ['before', 'Before'],
  ['after', 'After'],
  ['interleave', 'Interleave'],
];

/** The visible label of a block's selection dropdown (#2711), which its accessible name starts with. */
const SELECTION_LABEL_TEXT = 'How lifts are chosen today';

/** One focus block's lifts today, as list rows, without the area tag. */
function focusRows(
  group: FocusPlanGroupResponse,
  unit: WeightUnit,
  timerIndexById: ReadonlyMap<string, number>,
  liftName: (lift: string) => string,
): FocusLiftRow[] {
  const { block } = group;
  const ids = focusRowIds(
    block.id,
    group.items.map((item) => item.lift),
  );
  return group.items.map((item, index) => {
    const rx = describePrescription(item.prescription, unit, group.deload !== null);
    const id = ids[index] ?? '';
    const timerIndex = timerIndexById.get(id);
    return {
      kind: 'focus',
      id,
      ...(timerIndex !== undefined && { timerIndex }),
      lift: item.lift,
      summary: rx.summary,
      groupLabel: `Focus sets · ${item.prescription.progression === 'style' ? FOCUS_STYLE_LABELS[item.prescription.style] : FOCUS_PROGRESSION_LABEL[block.progression]}`,
      sets: item.sets,
      perSet: rx.perSet,
      ...(rx.setSpecs && { setSpecs: rx.setSpecs }),
      hint: `${rx.hint} ${timerHint(block.timer)}`,
      // `workoutOrder` leaves out a focus lift already on the day's list under the same
      // name, so it has no place in the timer's queue and isn't logged separately.
      note:
        [
          insteadNote(item, group, liftName),
          overlapNote(item, group, liftName),
          deloadNote(item),
          // Any lift can be picked; one that doesn't suit the block is said, not refused (#2702).
          item.offTarget ? offTargetText(liftName(item.lift), block.area) : null,
          // A lift picked from outside the pool is planned today, but nothing records it (#2702).
          block.pool.some((entry) => entry.lift === item.lift) ? null : outsidePoolText(liftName(item.lift)),
        ]
          .filter((n) => n !== null)
          .join('. ') ||
        (timerIndex === undefined ? 'Already on today’s list, so it runs there.' : null),
      area: null,
    };
  });
}

/**
 * Focus work on the workout details page (#1058): the summary against the daily focus
 * guide, the over-guide advice, each focus block's choices for today, and where focus
 * work sits relative to the planned lifts.
 *
 * The plan is computed by the API from the saved day state, so a change that alters which
 * lifts run (a mode, a pick, a trim) is saved and the page refreshed. Placement, order and
 * "keep everything" only change the layout and apply at once; placement and order then
 * refresh too, because the timer queues lifts in that order (#1060).
 *
 * Each row's place in the timer queue comes from `plan.dayState`, the state the server
 * built the queue from, not the local state: until the refresh lands, a row reordered
 * here still starts the timer at its own sets in the queue as it stands.
 */
/** Why no lift goes between a group's lifts, given each grouped lift's letter (#2462). */
function groupsStayTogether(letters: readonly string[]): string {
  const names = [...new Set(letters)].map(
    (letter) => `${GROUP_KIND_LABELS[groupKindOf(letters.filter((l) => l === letter).length)]} ${letter}`,
  );
  if (names.length === 0) return '';
  const one = names.length === 1;
  return ` ${names.join(' and ')} ${one ? 'stays' : 'each stay'} together, so other lifts go before or after ${one ? 'it' : 'them'}.`;
}

export default function FocusWorkout({
  program,
  macrocycleNum,
  macrocycleId,
  workoutNum,
  week,
  unit,
  liftDetails,
  customLifts,
  equipment,
  loggedSetNums,
  plan,
}: Props) {
  const router = useRouter();
  const ids = useId();
  const [state, setState] = useState<FocusDayState>(plan.dayState);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [saving, setSaving] = useState(0);
  const [draggingModule, setDraggingModule] = useState<'planned' | 'focus' | null>(null);
  const placementRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // Saves run one at a time, in the order they were made, each carrying the whole state
  // at that point. Only the latest one decides what the page shows when it settles: an
  // earlier failure is already folded into a later save, so it reverts nothing.
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const latestSave = useRef(0);
  // The last state the API accepted, which a failed latest save reverts to.
  const saved = useRef<FocusDayState>(plan.dayState);
  // Set by any change to which lifts run, or to the order the timer queues them in; the
  // page re-plans once the queue drains.
  const needsReplan = useRef(false);
  // A selection change says what it did once the re-planned day arrives (#2761): the block and
  // the option chosen, held until then. A failed save drops it; the alert says what happened.
  // Said under that block's dropdown, where the lifter is looking.
  const [status, setStatus] = useState<{ blockId: string; text: string } | null>(null);
  const announce = useRef<{ blockId: string; choice: string } | null>(null);

  useEffect(() => {
    const pendingAnnounce = announce.current;
    if (pendingAnnounce === null) return;
    announce.current = null;
    const group = plan.groups.find((g) => g.block.id === pendingAnnounce.blockId);
    if (group === undefined) return;
    const lifts = group.items.length;
    const sets = group.items.reduce((sum, item) => sum + item.sets, 0);
    setStatus({
      blockId: pendingAnnounce.blockId,
      text:
        `${group.block.area}: ${pendingAnnounce.choice}. ${lifts} ${lifts === 1 ? 'lift' : 'lifts'}, ${sets} ${sets === 1 ? 'set' : 'sets'}. ` +
        `Focus work is now ${plan.sets} sets · ${toMinutes(plan.seconds)} min.`,
    });
  }, [plan]);

  function save(next: FocusDayState, replan: boolean) {
    const seq = ++latestSave.current;
    if (replan) needsReplan.current = true;
    setState(next);
    setError(null);
    setStatus(null);
    setSaving((n) => n + 1);
    saveQueue.current = saveQueue.current.then(async () => {
      try {
        saved.current = await saveFocusDayState(program, workoutNum, next, macrocycleId);
      } catch (e) {
        logClientError('saveFocusDayState', e, { program, macrocycleNum, workoutNum });
        if (followMovedMacrocycle(e)) return;
        if (seq === latestSave.current) {
          announce.current = null;
          setState(saved.current);
          setError(writeFailureMessage(e, 'Couldn’t save your focus work changes. Please try again.'));
        }
      } finally {
        setSaving((n) => n - 1);
        if (seq === latestSave.current && needsReplan.current) {
          needsReplan.current = false;
          startTransition(() => router.refresh());
        }
      }
    });
  }

  // Controls that change which lifts run wait for the plan to catch up, so a second click
  // can't act on advice or chips the first one already changed.
  const busy = pending || saving > 0;
  // Every change here re-plans the day, and the re-planned queue can put another lift at
  // the running set's position, which ends the run (#1060). So they wait for the timer.
  const timerRunning = useTimerRowState()?.running ?? false;
  const locked = busy || timerRunning;

  // What to show a stored `lift` as (#1780), as `CollapsibleLiftList` lists it. Saves keep the
  // stored `lift`, which the plan matches picks and trims on.
  const liftName = useMemo(() => plannedLiftName(liftDetails, customLifts), [liftDetails, customLifts]);

  const allPlannedSets = liftDetails.flatMap((d) => d.plannedSets);
  const plannedSetCount = allPlannedSets.length;
  const plannedSec = plannedSeconds(allPlannedSets);
  const { budget, groups, suggestion } = plan;
  // The same rule core's planFocusDay uses for `over`, so the colors agree with the advice.
  const overSets = plan.sets > budget.sets;
  const overMinutes = plan.seconds / 60 > budget.minutes;
  const trimmedLifts = groups.flatMap((group) => group.trimmed);
  const suggestionGroup = suggestion ? groups.find((g) => g.block.id === suggestion.blockId) : undefined;
  const timerIndexById = new Map(
    workoutOrder(
      liftDetails,
      groups,
      plan.dayState,
    ).map((entry, index) => [entry.id, index]),
  );
  const rowsByGroup = new Map(groups.map((group) => [group.block.id, focusRows(group, unit, timerIndexById, liftName)]));

  const plannedIds = plannedRowIds(liftDetails.map((d) => d.lift));
  const plannedRows: LiftListRow[] = plannedIds.map((id, liftIndex) => {
    const timerIndex = timerIndexById.get(id);
    return { kind: 'planned', id, liftIndex, ...(timerIndex !== undefined && { timerIndex }) };
  });
  const groupOf = plannedRowGroups(liftDetails);
  const interleave = state.placement === 'interleave';

  function setMode(blockId: string, mode: FocusSelection | undefined) {
    const modes = { ...state.modes };
    if (mode === undefined) delete modes[blockId];
    else modes[blockId] = mode;
    const block = groups.find((g) => g.block.id === blockId)?.block;
    // Worded as the dropdown's options are.
    const choice =
      mode !== undefined ? `${FOCUS_SELECTION_LABEL[mode]} today`
      : block !== undefined ? `Focus block default (${FOCUS_SELECTION_LABEL[block.selection]})`
      : 'Focus block default';
    save({ ...state, modes }, true);
    announce.current = { blockId, choice };
  }

  function togglePick(blockId: string, lift: string) {
    const current = state.picks[blockId] ?? [];
    const picks = current.includes(lift) ? current.filter((l) => l !== lift) : [...current, lift];
    save({ ...state, picks: { ...state.picks, [blockId]: picks } }, true);
  }

  function trimSuggestion() {
    if (!suggestion) return;
    const current = state.trims[suggestion.blockId] ?? [];
    if (current.includes(suggestion.lift)) return;
    save({ ...state, trims: { ...state.trims, [suggestion.blockId]: [...current, suggestion.lift] } }, true);
  }

  /** Arrow keys move through the placements, as in a native radio group. */
  function onPlacementKey(e: KeyboardEvent, index: number) {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const nextIndex = (index + step + PLACEMENTS.length) % PLACEMENTS.length;
    const next = PLACEMENTS[nextIndex];
    if (!next) return;
    save({ ...state, placement: next[0] }, true);
    placementRefs.current[nextIndex]?.focus();
  }

  // Only the ⠿ grip starts a module drag, so a drag from a link, a control or selected
  // text inside the module can't flip the placement. `setData` lets the drag start in
  // Firefox.
  function moduleGrip(module: 'planned' | 'focus') {
    return (
      <span
        className={styles.grip}
        aria-hidden="true"
        title="Drag to move"
        draggable
        onDragStart={(e) => {
          setDraggingModule(module);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', module);
        }}
        onDragEnd={() => setDraggingModule(null)}
      >
        ⠿
      </span>
    );
  }

  function moduleDropProps(module: 'planned' | 'focus') {
    return {
      onDragOver: (e: DragEvent) => e.preventDefault(),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        if (draggingModule !== null && draggingModule !== module) {
          save({ ...state, placement: state.placement === 'before' ? 'after' : 'before' }, true);
        }
        setDraggingModule(null);
      },
    };
  }

  /** `rank` counts today's focus blocks, as their cards on the focus page do (#2454). */
  function groupControls(group: FocusPlanGroupResponse, rank: number): ReactNode {
    const { block } = group;
    const override = state.modes[block.id] ?? '';
    const picks = state.picks[block.id] ?? [];
    const suggested = group.suggestions.map((entry) => entry.lift);
    const overlapText = groupOverlapNote(group, liftName);
    const deloadText = deloadGroupNote(group);
    return (
      <div className={styles.fgHead}>
        <div className={styles.fgTop}>
          <span className={styles.dot} data-area={focusAreaKey(block.area)} aria-hidden="true" />
          <h3 className={styles.fgName}>{block.area}</h3>
          <span className={styles.fgMeta}>
            {rangeLabel(block)} · priority {rank}
          </span>
          {/* A visible label, which the accessible name starts with (#2711, WCAG 2.5.3). */}
          <label className={styles.selLabel}>
            <span aria-hidden="true">{SELECTION_LABEL_TEXT}</span>
            <select
              className={styles.sel}
              aria-label={`${SELECTION_LABEL_TEXT} for ${block.area}`}
              value={override}
              disabled={locked}
              onChange={(e) => setMode(block.id, FOCUS_SELECTIONS.find((mode) => mode === e.target.value))}
            >
              <option value="">Focus block default ({FOCUS_SELECTION_LABEL[block.selection]})</option>
              {FOCUS_SELECTIONS.map((mode) => (
                <option key={mode} value={mode}>
                  {FOCUS_SELECTION_LABEL[mode]} today
                </option>
              ))}
            </select>
          </label>
        </div>
        {/* Always in the page, so a screen reader hears what is written into it (#2761). */}
        <p className={styles.focusStatus} role="status">
          {status?.blockId === block.id ? status.text : ''}
        </p>
        {overlapText && <p className={styles.fgNote}>{overlapText}</p>}
        {deloadText && <p className={styles.fgNote}>{deloadText}</p>}
        {/* A Skip deload plans nothing, so there is nothing to pick. */}
        {group.mode === 'pick' && group.deload !== 'skip' && (
          <div className={styles.pickRow}>
            {/* Says the chips toggle, and that none picked plans nothing, which the usability test asked (#2702). */}
            <span className={styles.fieldHint}>
              {picks.length === 0 ? 'Nothing picked yet. Tap a lift to do it today:' : 'Today (tap to add or remove):'}
            </span>
            {/* Picking replaces the planner's choice; say how to get it back (#2725). */}
            {picks.length === 0 && (
              <span className={styles.fieldHint}>
                {block.selection === 'pick'
                  ? 'This block is set to I pick, so the planner chooses nothing. Choose another option above for today, or change the block on Programs → Focus.'
                  : `To let the planner choose instead, set ${SELECTION_LABEL_TEXT.toLowerCase()} back to Focus block default.`}
              </span>
            )}
            {/* The pool's lifts, then any other lift picked today (#2702). */}
            {[...suggested, ...picks.filter((lift) => !suggested.includes(lift))].map((lift) => {
              const on = picks.includes(lift);
              return (
                <button
                  // By lift, so unpicking one keeps focus on the chip that was pressed.
                  key={lift}
                  type="button"
                  className={`${styles.chip} ${on ? styles.chipOn : ''} focus-ring`}
                  aria-pressed={on}
                  disabled={locked}
                  onClick={() => togglePick(block.id, lift)}
                >
                  {on ? '✓ ' : '+ '}
                  {liftName(lift)}
                </button>
              );
            })}
            {/* Any lift can be picked, not just the pool's (#2702): the area's first, then the rest. */}
            <select
              className={styles.sel}
              aria-label={`Pick another lift for ${block.area} today`}
              value=""
              disabled={locked}
              onChange={(e) => {
                if (e.target.value) togglePick(block.id, e.target.value);
              }}
            >
              <option value="">Another lift…</option>
              {/* Under headings, so the block's lifts and the rest don't read as one list (#2724). */}
              <SelectOptions
                options={focusLiftGroups(block.area, {
                  // A pool lift the planner chooses by its own setting isn't offered: one its rule keeps
                  // out today would plan nothing, or its substitute. Off and "Only in its place" lifts are.
                  exclude: [
                    ...block.pool.filter((entry) => entry.include !== 'off' && entry.include !== 'swap').map((entry) => entry.lift),
                    ...suggested,
                    ...picks,
                    ...group.items.map((item) => item.lift),
                  ],
                  customLifts,
                })}
              />
            </select>
          </div>
        )}
        {group.skipped.map((skip, index) => (
          <p key={`s:${index}`} className={styles.skipRow}>
            <s>{liftName(skip.lift)}</s> skipped: {skipReason(skip, block.area, liftName)}
          </p>
        ))}
        {group.trimmed.map((lift, index) => (
          <p key={`t:${index}`} className={styles.skipRow}>
            <s>{liftName(lift)}</s> trimmed for today
          </p>
        ))}
      </div>
    );
  }

  const listProps = { liftDetails, customLifts, macrocycleNum, workoutNum, unit, program, equipment, loggedSetNums };

  /** The heading's id is `${ids}-${key}`, which the module's `aria-labelledby` names. */
  function moduleHead(
    key: string,
    grip: 'planned' | 'focus' | null,
    title: string,
    sub: string | null,
    meta: ReactNode,
  ) {
    return (
      <div className={styles.moduleHead}>
        {grip !== null && !timerRunning && moduleGrip(grip)}
        <div className={styles.moduleTitle}>
          <h2 id={`${ids}-${key}`} className={styles.moduleHeading}>
            {title}
          </h2>
          {sub !== null && <span className={styles.moduleSub}>{sub}</span>}
        </div>
        {meta}
      </div>
    );
  }

  const plannedModule = (
    <section
      key="planned"
      aria-labelledby={`${ids}-planned`}
      className={`${styles.module} ${draggingModule === 'planned' ? styles.moduleDragging : ''}`}
      {...moduleDropProps('planned')}
    >
      {moduleHead(
        'planned',
        'planned',
        'Planned',
        `Week ${week}`,
        <span className={styles.moduleMeta}>
          {plannedSetCount} sets · {toMinutes(plannedSec)} min
        </span>,
      )}
      <CollapsibleLiftList {...listProps} rows={plannedRows} />
    </section>
  );

  const focusModule = (
    <section
      key="focus"
      aria-labelledby={`${ids}-focus`}
      className={`${styles.module} ${draggingModule === 'focus' ? styles.moduleDragging : ''}`}
      {...moduleDropProps('focus')}
    >
      {moduleHead(
        'focus',
        'focus',
        'Focus work',
        'Independent of the program · own timer per focus block',
        <span className={styles.moduleMeta}>
          {plan.sets} sets · {toMinutes(plan.seconds)} min
        </span>,
      )}
      {groups.map((group, index) => {
        const rows = rowsByGroup.get(group.block.id) ?? [];
        return (
          <div key={group.block.id} className={styles.focusGroup}>
            {groupControls(group, index + 1)}
            {rows.length > 0 && <CollapsibleLiftList {...listProps} rows={rows} />}
          </div>
        );
      })}
    </section>
  );

  function interleavedModules() {
    // Interleaved, a focus lift carries its area so it reads apart from planned lifts.
    const focus = groups.flatMap((group) =>
      (rowsByGroup.get(group.block.id) ?? []).map((row) => ({ ...row, area: group.block.area })),
    );
    const byId = new Map<string, LiftListRow>([...plannedRows, ...focus].map((row) => [row.id, row]));
    const order = interleavedOrder(
      plannedIds,
      focus.map((row) => row.id),
      state.order,
      groupOf,
    );
    const rows = order.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
    return (
      <>
        <section aria-labelledby={`${ids}-order`} className={styles.module}>
          {moduleHead(
            'order',
            null,
            'Today’s order',
            `Planned and focus lifts mixed; drag or use the arrows to reorder.${groupsStayTogether([...groupOf.values()])}`,
            state.order && (
              <button
                type="button"
                className={styles.linkBtn}
                disabled={timerRunning}
                onClick={() => save({ ...state, order: null }, true)}
              >
                Reset order
              </button>
            ),
          )}
          <CollapsibleLiftList
            {...listProps}
            rows={rows}
            {...(!timerRunning && {
              reorder: {
                onMove: (from: number, to: number) => {
                  const next = moveRow(order, from, to, groupOf);
                  save({ ...state, order: next }, true);
                  return next;
                },
              },
            })}
          />
        </section>
        <section aria-labelledby={`${ids}-controls`} className={styles.module}>
          {moduleHead('controls', null, 'Focus controls for today', null, null)}
          {groups.map((group, index) => (
            <div key={group.block.id} className={styles.focusGroup}>
              {groupControls(group, index + 1)}
            </div>
          ))}
        </section>
      </>
    );
  }

  return (
    <div aria-busy={busy}>
      <section className={styles.summarySection}>
        <h2 className={styles.summaryTitle}>Workout Summary</h2>
        <div className={styles.summaryGrid}>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>Planned</span>
            <span className={styles.summaryValue}>{plannedSetCount} sets</span>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>Focus</span>
            <span className={`${styles.summaryValue} ${overSets ? styles.warnText : ''}`}>
              {plan.sets} sets <span className={styles.summaryOf}>/ {budget.sets} guide</span>
            </span>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>Estimated time</span>
            <span className={styles.summaryValue}>{toMinutes(plannedSec + plan.seconds)} min</span>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>Focus time</span>
            <span className={`${styles.summaryValue} ${overMinutes ? styles.warnText : ''}`}>
              {toMinutes(plan.seconds)} min <span className={styles.summaryOf}>/ {budget.minutes} guide</span>
            </span>
          </div>
        </div>
      </section>

      {plan.over && suggestion && suggestionGroup && !state.dismissed && (
        <div className={styles.advice} role="region" aria-label="Focus guide advice">
          <p className={styles.adviceTitle}>Over your daily focus guide</p>
          <p className={styles.adviceBody}>
            {plan.sets} of {budget.sets} sets, {toMinutes(plan.seconds)} of {budget.minutes} min.{' '}
            {suggestionGroup.block.area} is your lowest priority; trimming {liftName(suggestion.lift)} brings today to{' '}
            {suggestion.sets} sets, {toMinutes(suggestion.seconds)} min.
          </p>
          <div className={styles.promptBtns}>
            <button
              type="button"
              className={`${styles.btnSm} ${styles.btnSmPrimary} focus-ring`}
              disabled={locked}
              onClick={trimSuggestion}
            >
              Trim {liftName(suggestion.lift)}
            </button>
            <button
              type="button"
              className={`${styles.btnSm} ${styles.btnSmGhost} focus-ring`}
              onClick={() => save({ ...state, dismissed: true }, false)}
            >
              Keep everything
            </button>
          </div>
        </div>
      )}
      {plan.over && state.dismissed && (
        <p className={styles.quiet}>
          Over the guide; keeping everything.{' '}
          <button type="button" className={styles.linkBtn} onClick={() => save({ ...state, dismissed: false }, false)}>
            Show suggestion
          </button>
        </p>
      )}
      {trimmedLifts.length > 0 && (
        <p className={styles.quiet}>
          Trimmed today: {trimmedLifts.map(liftName).join(', ')}.{' '}
          <button
            type="button"
            className={styles.linkBtn}
            disabled={locked}
            onClick={() => save({ ...state, trims: {} }, true)}
          >
            Undo
          </button>
        </p>
      )}
      {error && (
        <p className={styles.focusError} role="alert">
          {error}
        </p>
      )}

      <SetPlayHint />

      <div className={styles.field}>
        <div className={styles.fieldMeta}>
          <span className={styles.fieldLabel} id={`${ids}-placement`}>
            Focus work placement
          </span>
          <span className={styles.fieldHint}>Drag modules or lifts by ⠿, or use the arrows, to reorder</span>
        </div>
        <div className={styles.seg} role="radiogroup" aria-labelledby={`${ids}-placement`}>
          {PLACEMENTS.map(([value, label], index) => (
            <button
              key={value}
              ref={(el) => {
                placementRefs.current[index] = el;
              }}
              type="button"
              role="radio"
              aria-checked={state.placement === value}
              tabIndex={state.placement === value ? 0 : -1}
              className={`${styles.segBtn} ${state.placement === value ? styles.segBtnOn : ''} focus-ring`}
              disabled={timerRunning}
              onClick={() => save({ ...state, placement: value }, true)}
              onKeyDown={(e) => onPlacementKey(e, index)}
            >
              {label}
            </button>
          ))}
        </div>
        {timerRunning && (
          <p className={styles.fieldHint}>Focus work changes wait until the timer ends, since they reorder its queue.</p>
        )}
      </div>

      {interleave ?
        interleavedModules()
      : state.placement === 'before' ?
        [focusModule, plannedModule]
      : [plannedModule, focusModule]}

      <p className={styles.quiet}>
        Focus blocks are set up under <Link href="/programs/focus">Programs → Focus</Link>.
      </p>
    </div>
  );
}
