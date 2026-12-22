'use client';

import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { formatWeight, GROUP_KIND_LABELS, groupKindOf } from '@lifting-logbook/core';
import type { FocusTarget, WeightUnit } from '@lifting-logbook/types';
import { focusAreaKey } from '@/lib/focusDisplay';
import { plannedRowIds } from '@/lib/focusWorkout';
import { plannedLiftName, type CustomLiftName } from '@/lib/liftNames';
import { formatPlannedWeight, slotName, type PlannedSet, type WorkoutLiftDetail } from '@lifting-logbook/view-models';
import { useTimerRowState } from '@/components/timer/WorkoutTimerProvider';
import type { TimerRowState } from '@/components/timer/WorkoutTimerProvider';
import { useFocusTimerPause } from '@/components/timer/useFocusTimerPause';
import EquipmentNote from '@/components/equipment/EquipmentSwaps';
import type { SlotEquipment } from '@/lib/loadEquipmentMarker';
import { ComplexMissingMaxes, ComplexSummary } from '@/components/complex/ComplexPlanView';
import styles from './detail.module.css';

/**
 * What the list renders per lift — the shape `loadWorkoutPlan` builds once for
 * this page and the timer route, with the activation movement already narrowed.
 */
export type LiftDetail = WorkoutLiftDetail;

/** A planned lift, by its position in `liftDetails`. */
export interface PlannedLiftRow {
  kind: 'planned';
  id: string;
  liftIndex: number;
  /**
   * The lift's position in the timer's plan — the timer's identity for it. Defaults to
   * `liftIndex`, which it equals unless focus work is queued ahead of or among the
   * planned lifts (#1060).
   */
  timerIndex?: number;
}

/**
 * A focus lift (#1058), already worded by the caller, rendered with the planned
 * row's header and panel.
 */
export interface FocusLiftRow {
  kind: 'focus';
  id: string;
  /** The lift's position in the timer's plan (#1060); without one its sets have no ▶. */
  timerIndex?: number;
  /** As stored; the list shows its name. */
  lift: string;
  /** Collapsed summary, e.g. "3 × 10–12". */
  summary: string;
  /** E.g. "Focus sets · Double progression". */
  groupLabel: string;
  sets: number;
  /** Each set's spec, e.g. "10–12 reps @ 25 lbs". */
  perSet: string;
  /** Each set's own spec, where the sets differ (#2540). */
  setSpecs?: readonly string[];
  hint: string;
  /** The reduced or swapped note, shown under the header. */
  note: string | null;
  /** Shown as a tag when focus lifts are mixed in with planned ones. */
  area: FocusTarget | null;
}

export type LiftListRow = PlannedLiftRow | FocusLiftRow;

/** Lets the lifter reorder rows: drag by the grip, or the ↑ ↓ buttons. */
export interface LiftListReorder {
  /**
   * Returns the row ids in their new order. A superset's or circuit's lifts stay together, so
   * moving one out of its group moves them all (#2462).
   */
  onMove: (from: number, to: number) => readonly string[];
}

interface Props {
  liftDetails: LiftDetail[];
  /** The lifter's custom lifts, to show a lift stored under a custom lift's id by its name (#1780). */
  customLifts?: readonly CustomLiftName[] | undefined;
  macrocycleNum: number;
  workoutNum: number;
  unit: WeightUnit;
  /** The active program; with it, a complex held back by a missing max offers to set it (#1495). */
  program?: string;
  /**
   * What each of `liftDetails` says about equipment and swaps, by position (#2288). Needs an
   * `EquipmentSwapsProvider` around the list when any is marked.
   */
  equipment?: readonly SlotEquipment[] | undefined;
  /**
   * Each of `liftDetails`' logged working sets, by position: their set numbers (#2731). A row of
   * one shows as logged, whatever the timer did.
   */
  loggedSetNums?: readonly (readonly number[])[] | undefined;
  /** What to render, in order. Defaults to every planned lift in plan order. */
  rows?: LiftListRow[];
  reorder?: LiftListReorder;
}

/**
 * A comma a screen reader hears between a row header's parts and nobody sees.
 *
 * The header's name, training max, tag and summary are inline spans set apart by CSS only, so
 * the button's accessible name ran them together: "squatTM: 300 lbs3 warm-up" (#1835).
 */
function NameBreak() {
  return <span className={styles.srOnly}>, </span>;
}

/** A row's position in the timer's plan, or `undefined` when the timer does not queue it. */
function timerIndexOf(row: LiftListRow): number | undefined {
  return row.kind === 'planned' ? (row.timerIndex ?? row.liftIndex) : row.timerIndex;
}

/**
 * One set, planned or focus.
 *
 * Gains a ▶ and active/done styling only inside a `WorkoutTimerProvider`, and
 * only for sets the timer actually queues — a warm-up is not startable while
 * "skip warm-up timers" is on, so it keeps the plain presentation rather than
 * offering a control that would jump somewhere else.
 */
function SetRow({
  name,
  timerIndex,
  setLabel,
  spec,
  timer,
  logged = false,
}: {
  /** The lift as shown, which the ▶'s label names. */
  name: string;
  /** Position of the lift in the timer's plan — the timer's identity for it, not the name. */
  timerIndex: number | undefined;
  setLabel: string;
  spec: string;
  timer: TimerRowState | null;
  /** The set is logged (#2731). */
  logged?: boolean;
}) {
  const setIndex = timer === null || timerIndex === undefined ? null : timer.setIndexOf(timerIndex, setLabel);
  // Starting from a set sends focus to the bar's Pause, as Start timed workout does (#2575).
  const focusPause = useFocusTimerPause(timer?.running ?? false);

  const isActive = timer != null && setIndex != null && timer.activeSetIndex === setIndex;
  // Only the sets the timer ran: a run started at a later set didn't do the ones before it (#2731).
  const timerDone =
    timer != null && setIndex != null && setIndex >= timer.doneFromIndex && setIndex <= timer.doneThroughIndex;

  const className = [
    styles.setRow,
    isActive ? styles.setRowActive : '',
    // A logged set isn't dimmed, so its Logged tag keeps its contrast.
    logged ? styles.setRowLogged
    : timerDone ? styles.setRowDone
    : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    // The current set is said in words, not by its colour alone (#1977), and so is a done one.
    <div className={className} aria-current={isActive ? 'step' : undefined}>
      <span className={styles.setLabel}>{setLabel}</span>
      {isActive && <span className={styles.srOnly}>current set</span>}
      {logged ?
        <span className={styles.loggedTag}>Logged</span>
      : timerDone && <span className={styles.srOnly}>done</span>}
      <span className={styles.setSpec}>{spec}</span>
      {timer != null && setIndex != null && (
        <button
          type="button"
          className={`${styles.setPlay} focus-ring`}
          aria-label={`Start timer at ${name} ${setLabel}`}
          onClick={() => {
            timer.startAtSet(setIndex);
            focusPause();
          }}
        >
          <span aria-hidden="true">▶</span>
        </button>
      )}
    </div>
  );
}

function PlannedPanel({
  detail,
  name,
  timerIndex,
  unit,
  timer,
  program,
  logged,
}: {
  detail: LiftDetail;
  name: string;
  timerIndex: number | undefined;
  unit: WeightUnit;
  timer: TimerRowState | null;
  program: string | undefined;
  /** The lift's logged working sets, by set number (#2731). */
  logged: readonly number[];
}) {
  const { activationMovement: movement, plannedSets, complex } = detail;
  const workSets = plannedSets.filter((s) => s.type === 'work');
  const setRow = (s: PlannedSet) => (
    <SetRow
      key={s.setLabel}
      name={name}
      timerIndex={timerIndex}
      setLabel={s.setLabel}
      spec={`${formatPlannedWeight(s, detail, unit)} × ${s.reps}`}
      timer={timer}
      // Working set N logs as set N. A complex logs a set per lift per round, so its rounds aren't
      // matched to those (as the page's own count leaves them out).
      logged={complex === undefined && s.type === 'work' && logged.includes(workSets.indexOf(s) + 1)}
    />
  );
  const warmUpSets = plannedSets.filter((s) => s.type === 'warmup');
  // Gated on `plannedSets`: with no training max there is nothing to time,
  // so the queue emits no activation for such a lift (its plan entry is
  // kept, empty, to hold its position). Ungated, the block rendered
  // directly above "No sets — set a training max…", promising a countdown
  // that could not happen.
  const activationMovement = plannedSets.length > 0 ? movement : undefined;

  return (
    <>
      {complex && <ComplexSummary complex={complex} tm={detail.tm} unit={unit} />}

      {activationMovement !== undefined && (
        /*
          Read-only: an activation is not a set, so it gets no ▶ — the
          timer reaches it by starting the session, not by starting a
          set. Shown here so the phase the timer counts down has a
          visible home in the plan.
        */
        <div className={styles.setGroup}>
          <span className={styles.setGroupLabel}>Activation</span>
          <div className={styles.setRow}>
            <span className={styles.setLabel}>{activationMovement}</span>
          </div>
        </div>
      )}

      {warmUpSets.length > 0 && (
        <div className={styles.setGroup}>
          <span className={styles.setGroupLabel}>Warm-up</span>
          {warmUpSets.map(setRow)}
        </div>
      )}

      {workSets.length > 0 && (
        <div className={styles.setGroup}>
          <span className={styles.setGroupLabel}>Working Sets</span>
          {workSets.map(setRow)}
        </div>
      )}

      {complex === undefined && plannedSets.length === 0 && (
        <p className={styles.noSets}>No sets — set a training max to see planned weights.</p>
      )}

      {complex !== undefined && complex.missing.length > 0 && (
        program !== undefined ?
          <ComplexMissingMaxes complex={complex} program={program} />
        : <p className={styles.noSets}>No sets — set a training max for {complex.missing.map((m) => m.name).join(', ')}.</p>
      )}
    </>
  );
}

function FocusPanel({ row, name, timer }: { row: FocusLiftRow; name: string; timer: TimerRowState | null }) {
  return (
    <>
      <div className={styles.setGroup}>
        <span className={styles.setGroupLabel}>{row.groupLabel}</span>
        {/* "Set k", as `toTimerLiftPlans` labels a focus lift's sets. */}
        {Array.from({ length: row.sets }, (_, k) => (
          <SetRow
            key={k}
            name={name}
            timerIndex={row.timerIndex}
            setLabel={`Set ${k + 1}`}
            spec={row.setSpecs?.[k] ?? row.perSet}
            timer={timer}
          />
        ))}
      </div>
      <p className={styles.liftHint}>{row.hint}</p>
    </>
  );
}

export default function CollapsibleLiftList({
  liftDetails,
  customLifts,
  macrocycleNum,
  workoutNum,
  unit,
  program,
  equipment,
  loggedSetNums,
  rows,
  reorder,
}: Props) {
  const list: LiftListRow[] =
    rows ??
    plannedRowIds(liftDetails.map((d) => d.lift)).map((id, liftIndex) => ({ kind: 'planned', id, liftIndex }));
  // What to show a stored `lift` as: a row can be stored under a custom lift's id or a catalog id
  // (#1780). The History link keeps the stored `lift`.
  const liftName = useMemo(() => plannedLiftName(liftDetails, customLifts), [liftDetails, customLifts]);
  // "Superset A · 3 rounds" for each planned group of two or more lifts (#1876), by its letter, as
  // the timer runs it: round by round, as many rounds as its lift with the most working sets. A
  // letter only one lift has groups nothing.
  const groupTitles = useMemo(() => {
    const groups = new Map<string, { lifts: number; rounds: number }>();
    for (const d of liftDetails) {
      if (d.group === undefined) continue;
      const g = groups.get(d.group) ?? { lifts: 0, rounds: 0 };
      groups.set(d.group, { lifts: g.lifts + 1, rounds: Math.max(g.rounds, d.workCount) });
    }
    return new Map(
      [...groups]
        .filter(([, g]) => g.lifts > 1)
        .map(([letter, g]) => {
          const name = `${GROUP_KIND_LABELS[groupKindOf(g.lifts)]} ${letter}`;
          return [letter, { name, title: `${name} · ${g.rounds} round${g.rounds === 1 ? '' : 's'}` }];
        }),
    );
  }, [liftDetails]);
  // Keyed by row id, not lift name: the same lift can appear twice in one
  // workout, so ids count occurrences, and a planned row also carries its
  // position, which is the identity the timer uses for it (issue #971).
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [dragging, setDragging] = useState<string | null>(null);
  // After an arrow move: which row and arrow to keep focus on, and what to announce.
  const [moved, setMoved] = useState<{ id: string; direction: 'up' | 'down'; message: string } | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  // Per-instance prefix for the panel ids: a bare positional id would collide
  // the moment a second list rendered on the page and silently break the
  // header's `aria-controls` target.
  const idBase = useId();
  // Null outside a WorkoutTimerProvider — the list renders exactly as it did
  // before the timer existed, which is also how its own tests mount it.
  const timer = useTimerRowState();
  const activeLiftIndex = timer === null ? null : timer.activeLiftIndex;
  const activeRowId =
    activeLiftIndex === null ? undefined : list.find((row) => timerIndexOf(row) === activeLiftIndex)?.id;

  // Reveal the lift the timer just moved to, so the current set is visible
  // without hunting for it. Added to the same set the header toggles, so the
  // lifter can still collapse it afterwards.
  useEffect(() => {
    if (activeRowId === undefined) return;
    setExpanded((prev) => (prev.has(activeRowId) ? prev : new Set(prev).add(activeRowId)));
  }, [activeRowId]);

  // A row moved by its arrow re-renders at its new position. When the arrow
  // just pressed is now disabled (the row reached an end), focus would fall to
  // <body>, so it goes to the row's other arrow instead.
  useEffect(() => {
    if (moved === null || listRef.current === null) return;
    const item = Array.from(listRef.current.querySelectorAll<HTMLElement>('[data-row-id]')).find(
      (el) => el.dataset.rowId === moved.id,
    );
    const pressed = item?.querySelector<HTMLButtonElement>(`[data-move="${moved.direction}"]`);
    const other = item?.querySelector<HTMLButtonElement>(`[data-move="${moved.direction === 'up' ? 'down' : 'up'}"]`);
    (pressed && !pressed.disabled ? pressed : other)?.focus();
  }, [moved]);

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** The superset or circuit `row` is in, by its letter. */
  function groupOf(row: LiftListRow | undefined): string | undefined {
    const letter = row?.kind === 'planned' ? liftDetails[row.liftIndex]?.group : undefined;
    return letter !== undefined && groupTitles.has(letter) ? letter : undefined;
  }

  /** What moving `row` to `to` moves: its whole group when that leaves the group, else the lift. */
  function groupMoved(row: LiftListRow, to: number): string | undefined {
    const letter = groupOf(row);
    return letter === groupOf(list[to]) ? undefined : letter;
  }

  function moveByArrow(onMove: LiftListReorder['onMove'], row: LiftListRow, name: string, from: number, to: number) {
    const letter = groupMoved(row, to);
    const order = onMove(from, to);
    const ids = letter === undefined ? [row.id] : list.filter((r) => groupOf(r) === letter).map((r) => r.id);
    const first = Math.min(...ids.map((id) => order.indexOf(id))) + 1;
    const place = ids.length === 1 ? `position ${first}` : `positions ${first} to ${first + ids.length - 1}`;
    setMoved({
      id: row.id,
      direction: to < from ? 'up' : 'down',
      message: `${moverName(letter, name)} moved to ${place} of ${list.length}`,
    });
  }

  function moverName(letter: string | undefined, name: string): string {
    return (letter !== undefined && groupTitles.get(letter)?.name) || name;
  }

  /** What the planned lift at `liftIndex` stands in for, or needs that the lifter lacks (#2288). */
  function slotNote(liftIndex: number): ReactNode {
    const { mark, replaces, byHand } = equipment?.[liftIndex] ?? {};
    if (mark === undefined) {
      return replaces === undefined ? null : <p className={styles.liftStandsIn}>In place of {liftName(replaces)}.</p>;
    }
    return (
      <div className={styles.liftEquipment}>
        <EquipmentNote
          slot={String(liftIndex)}
          mark={mark}
          name={liftName(mark.lift)}
          stoodIn={!byHand && replaces !== undefined}
          locked={timer?.running ?? false}
          {...(byHand && {
            manageHref: `/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail/manage-lifts`,
          })}
        />
      </div>
    );
  }

  return (
    <>
    <ul className={styles.liftList} ref={listRef}>
      {list.map((row, position) => {
        // `lift` as stored, which the History link is keyed by; `name` as shown.
        let lift: string;
        let name: string;
        let label: ReactNode;
        let summary: string;
        let panel: ReactNode;
        // A complex has no lift history of its own to link to.
        let historyLink = true;
        if (row.kind === 'planned') {
          const detail = liftDetails[row.liftIndex];
          if (detail === undefined) return null;
          lift = detail.lift;
          name = slotName(detail, liftName);
          historyLink = detail.complex === undefined;
          const groupTitle = detail.group === undefined ? undefined : groupTitles.get(detail.group)?.title;
          label = (
            <>
              {detail.tm > 0 && (
                <span className={styles.liftTM}>
                  <NameBreak />
                  Training max: <span className={styles.liftTMValue}>{formatWeight(detail.tm, 'lbs', unit)}</span>
                </span>
              )}
              {groupTitle && (
                <span className={`${styles.areaTag} ${styles.groupTag}`}>
                  <NameBreak />
                  {groupTitle}
                </span>
              )}
            </>
          );
          summary = `${detail.warmUpCount > 0 ? `${detail.warmUpCount} warm-up • ` : ''}${detail.workCount} working`;
          panel = (
            <PlannedPanel
              detail={detail}
              name={name}
              timerIndex={timerIndexOf(row)}
              unit={unit}
              timer={timer}
              program={program}
              logged={loggedSetNums?.[row.liftIndex] ?? []}
            />
          );
        } else {
          lift = row.lift;
          name = liftName(row.lift);
          label =
            row.area !== null ?
              <span className={styles.areaTag} data-area={focusAreaKey(row.area)}>
                <NameBreak />
                {row.area}
              </span>
            : null;
          summary = row.summary;
          panel = <FocusPanel row={row} name={name} timer={timer} />;
        }
        const isExpanded = expanded.has(row.id);
        const panelId = `${idBase}-lift-${position}`;

        // Only the grip starts a drag, so a drag from the header, a History
        // link or selected text can't reorder anything. The whole row is the
        // drop target. `setData` is what lets the drag start in Firefox.
        const dropProps =
          reorder ?
            {
              onDragOver: (e: DragEvent) => e.preventDefault(),
              onDrop: (e: DragEvent) => {
                e.preventDefault();
                const draggedId = dragging ?? e.dataTransfer.getData('text/plain');
                const from = list.findIndex((r) => r.id === draggedId);
                if (from >= 0 && from !== position) reorder.onMove(from, position);
                setDragging(null);
              },
            }
          : {};

        return (
          <li
            key={row.id}
            className={`${styles.liftItem} ${dragging === row.id ? styles.liftItemDragging : ''}`}
            data-row-id={row.id}
            {...dropProps}
          >
            <div className={`${styles.liftItemRow} ${reorder ? styles.liftItemRowMovable : ''}`}>
              {reorder && (
                <span
                  className={styles.grip}
                  aria-hidden="true"
                  title="Drag to reorder"
                  draggable
                  onDragStart={(e) => {
                    setDragging(row.id);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', row.id);
                  }}
                  onDragEnd={() => setDragging(null)}
                >
                  ⠿
                </span>
              )}
              {/* A heading, so a screen reader can move from lift to lift (#2398). */}
              <h3 className={styles.liftItemHeading}>
                <button
                  type="button"
                  className={styles.liftItemHeader}
                  onClick={() => toggle(row.id)}
                  aria-expanded={isExpanded}
                  aria-controls={panelId}
                >
                  <span
                    className={`${styles.liftToggleIcon} ${isExpanded ? styles.liftToggleIconExpanded : ''}`}
                    aria-hidden="true"
                  >
                    ›
                  </span>

                  <span className={styles.liftText}>
                    <span className={styles.liftName}>
                      {name}
                      {label}
                    </span>

                    <span className={styles.liftSummary}>
                      <NameBreak />
                      {summary}
                    </span>
                  </span>
                </button>
              </h3>

              {historyLink && (
                <Link
                  href={`/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail/${encodeURIComponent(lift)}`}
                  className={styles.liftHistoryBtn}
                >
                  📊 History
                </Link>
              )}

              {reorder && (
                <span className={styles.moveBtns}>
                  <button
                    type="button"
                    className={`${styles.moveBtn} focus-ring`}
                    aria-label={`Move ${moverName(groupMoved(row, position - 1), name)} up`}
                    data-move="up"
                    disabled={position === 0}
                    onClick={() => moveByArrow(reorder.onMove, row, name, position, position - 1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className={`${styles.moveBtn} focus-ring`}
                    aria-label={`Move ${moverName(groupMoved(row, position + 1), name)} down`}
                    data-move="down"
                    disabled={position === list.length - 1}
                    onClick={() => moveByArrow(reorder.onMove, row, name, position, position + 1)}
                  >
                    ↓
                  </button>
                </span>
              )}
            </div>

            {row.kind === 'focus' && row.note !== null && <p className={styles.liftNote}>{row.note}</p>}
            {row.kind === 'planned' && slotNote(row.liftIndex)}

            <div
              id={panelId}
              className={`${styles.liftItemContent} ${isExpanded ? styles.liftItemContentVisible : ''}`}
            >
              <div className={styles.liftItemContentInner}>{panel}</div>
            </div>
          </li>
        );
      })}
    </ul>
    {reorder && (
      <p className={styles.srOnly} aria-live="polite">
        {moved?.message ?? ''}
      </p>
    )}
    </>
  );
}
