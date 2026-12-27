'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  END_SESSION_LABEL,
  RESET_PHASE_LABEL,
  RESTART_SET_LABEL,
  formatDuration,
  groupPlaceLabel,
  isRoundRest,
  phaseSubject,
  phaseSubLabel,
  primaryActionLabel,
  restNamesNextLift,
  restartableSetIndex,
  restartSetLabel,
  workoutProgressLabel,
  queueRowDetail,
  queueSummary,
  signedTime,
} from '@lifting-logbook/core';
import type { TimerLiftPlan } from '@lifting-logbook/core';
import {
  SkipAndStartIcon,
  SkipStayPausedIcon,
  skipAndStartName,
  skipStayPausedName,
} from '@/components/timer/SkipIcons';
import TimerDial from '@/components/timer/TimerDial';
import type { TimerGrouping } from '@/lib/timerPlan';
import { useDayGroupedLifts } from '@/lib/useDayGroupedLifts';
import {
  START_LOGGING_LABEL,
  TIMER_LOGS_NOTHING_LEAD,
  WORKOUT_FINISHED_LABEL,
  playStartChime,
  useWorkoutTimer,
} from '@/lib/useWorkoutTimer';
import { usePublishWorkoutInProgress } from '@/lib/workoutInProgress';
import { rovingKeyDown } from '@/lib/rovingKeys';
import TimerSettingsPanel from './TimerSettingsPanel';
import styles from './timer.module.css';

interface Props {
  lifts: TimerLiftPlan[];
  /** How the workout's lifts group (#1744), with the day's pairings kept on the device. */
  grouping?: TimerGrouping;
  program: string;
  macrocycleNum: number;
  /** The macrocycle's stable id, which keys the persisted run (#1198). */
  macrocycleId?: string | undefined;
  workoutNum: number;
  week: number;
}

type Tab = 'live' | 'settings';

export default function WorkoutTimerView({
  lifts: planned,
  grouping,
  program,
  macrocycleNum,
  macrocycleId,
  workoutNum,
  week,
}: Props) {
  // The Timer settings links name their tab in the address (#2399); anything else opens the timer.
  // Read here, not in the page: Back reuses the page as it was first rendered.
  const tab: Tab = useSearchParams().get('tab') === 'settings' ? 'settings' : 'live';
  // Each tab keeps its own scroll position, so going back to Settings returns to
  // the row being edited rather than the top (#1882).
  const tabScroll = useRef<Partial<Record<Tab, number>>>({});
  const switchTab = (next: Tab) => {
    if (next === tab) return;
    tabScroll.current[tab] = window.scrollY;
    // Next's `useSearchParams` follows this, so a reload or Back returns to the tab (#2399).
    window.history.replaceState(null, '', next === 'settings' ? '?tab=settings' : window.location.pathname);
  };
  const shownTab = useRef(tab);
  useLayoutEffect(() => {
    if (shownTab.current === tab) return;
    shownTab.current = tab;
    // A tab not yet scrolled opens at its top, so the Settings tab's run line, low on the page,
    // leads back to the countdown rather than to the queue at the same depth (#2496).
    window.scrollTo(0, tabScroll.current[tab] ?? 0);
  }, [tab]);

  // Stable identity so the hook's mount effect does not re-run every render.
  const workout = useMemo(
    () => ({ program, macrocycleNum, workoutNum, ...(macrocycleId !== undefined && { macrocycleId }) }),
    [program, macrocycleNum, workoutNum, macrocycleId],
  );

  const lifts = useDayGroupedLifts(planned, grouping, workout);
  const timer = useWorkoutTimer(lifts, workout);
  // The bar returns to the countdown, whichever tab the lifter left.
  usePublishWorkoutInProgress(
    timer,
    workout,
    `Workout ${workoutNum} · Week ${week}`,
    `/macrocycle/${macrocycleNum}/workout/${workoutNum}/timer`,
  );
  const {
    effectiveLifts,
    queue,
    phase,
    running,
    paused,
    remaining,
    progress,
    overrun,
    setOrdinal,
    sessionProgress,
    settings,
  } = timer;

  const summary = useMemo(() => queueSummary(queue), [queue]);
  const workoutHref = `/macrocycle/${macrocycleNum}/workout/${workoutNum}`;

  // Once the session is over nothing is next, so the dial and the line under it show no phase (#2146).
  const firstPhase = timer.finished ? null : (queue[0] ?? null);
  // Derived in @lifting-logbook/core (`timer/labels`) so this and the detail-page dock cannot drift.
  const timeLabel =
    running ? signedTime(remaining, overrun) : formatDuration(firstPhase?.dur ?? 0);

  // The Settings tab's line, worded as the in-progress bar's time (#2496).
  const liveTimeLabel = paused ? 'Paused' : `${timeLabel} ${overrun ? 'over' : 'left'}`;

  const subLabel =
    phase == null ?
      // A running workout may still be loading, so don't offer to start one.
      !timer.hydrated ? '\u{a0}'
      : timer.finished ? WORKOUT_FINISHED_LABEL
      : queue.length > 0 ? 'Tap start to begin'
      : 'Nothing scheduled'
    : phaseSubLabel(phase);

  // The phase's countdown (#1584): the number grows and takes the accent color,
  // matching the audible ticks.
  const countdown = phase ? settings.behavior.sounds[phase.kind].countdown : 0;
  const counting = running && remaining > 0 && remaining <= countdown;

  // The 200ms tick re-renders this whole component, so building 40-60 list items
  // inline would reconstruct and diff them five times a second for a list whose
  // only change is which single row is marked current.
  const activeIdx = timer.run?.idx ?? -1;
  const queueList = useMemo(
    () => (
      <ol className={styles.queue}>
        {queue.map((item, i) => {
          const state =
            !running ? ''
            : i < activeIdx ? styles.queueRowDone
            : i === activeIdx ? styles.queueRowCurrent
            : '';
          return (
            <li key={`${item.kind}-${i}`} className={`${styles.queueRow} ${state}`}>
              <span className={styles.queueLabel}>
                <span className={styles.queueKind} data-testid="queue-kind">
                  {/* The phase's own name, as the dial and the docked bar show it (#1921). */}
                  {item.label}
                </span>
                <span>
                  {phaseSubject(item)}
                  {queueRowDetail(item)}
                  {item.kind !== 'rest' && groupPlaceLabel(item) ? ` · ${groupPlaceLabel(item)}` : ''}
                </span>
              </span>
              <span className={styles.queueDur} data-testid="queue-dur">
                {formatDuration(item.dur)}
              </span>
            </li>
          );
        })}
      </ol>
    ),
    [queue, running, activeIdx],
  );

  // Held here, not in the panel, which unmounts with its tab (#1839).
  const [openLift, setOpenLift] = useState<string | null>(null);

  const settingsPanel = useMemo(
    () => (
      <TimerSettingsPanel
        settings={settings}
        onChange={timer.updateSettings}
        lifts={effectiveLifts}
        openLift={openLift}
        onOpenLift={setOpenLift}
        workoutAutoNextSet={timer.autoNextSet}
        notification={timer.notification}
      />
    ),
    [settings, timer.updateSettings, effectiveLifts, openLift, timer.autoNextSet, timer.notification],
  );

  const primaryLabel = timer.finished ? 'Start again' : primaryActionLabel(running, phase, overrun);

  function handlePrimary() {
    if (!running) playStartChime(settings);
    timer.next();
  }

  return (
    <div className={styles.container}>
      <div className={styles.topBar}>
        <Link href={`${workoutHref}/detail`} className={styles.backLink}>
          ‹ Workout {workoutNum} · Week {week}
        </Link>
        <div className={styles.tabs} role="tablist" aria-label="Timer views" onKeyDown={(e) => rovingKeyDown(e, 'tab')}>
          <button
            type="button"
            role="tab"
            id="timer-tab-live"
            aria-selected={tab === 'live'}
            tabIndex={tab === 'live' ? 0 : -1}
            aria-controls="timer-panel-live"
            className={`${styles.tab} ${tab === 'live' ? styles.tabActive : ''} focus-ring`}
            onClick={() => switchTab('live')}
          >
            Timer
          </button>
          <button
            type="button"
            role="tab"
            id="timer-tab-settings"
            aria-selected={tab === 'settings'}
            tabIndex={tab === 'settings' ? 0 : -1}
            aria-controls="timer-panel-settings"
            className={`${styles.tab} ${tab === 'settings' ? styles.tabActive : ''} focus-ring`}
            onClick={() => switchTab('settings')}
          >
            Settings
          </button>
        </div>
      </div>

      {/*
        Phase transitions only. The countdown itself is a role="timer" below,
        which is a live region with an implicit aria-live="off" — announcing
        every 200ms tick would make the page unusable with a screen reader.
      */}
      <p aria-live="polite" className={styles.srOnly}>
        {timer.announcement}
      </p>

      <section
        role="tabpanel"
        id="timer-panel-live"
        aria-labelledby="timer-tab-live"
        hidden={tab !== 'live'}
      >
        <div className={styles.sessionHead}>
          <h1 className={styles.sessionName}>
            Workout {workoutNum} · Week {week}
          </h1>
          <p className={styles.sessionMeta}>
            {running ?
              // No finished lift after "… sets done", where it read as that lift's count (#1882).
              // A lift's own rest already names its lift ("After Squat Set 3", #2731).
              `${workoutProgressLabel(phase, setOrdinal)}${phase && !restNamesNextLift(phase) && !(phase.kind === 'rest' && !isRoundRest(phase) && phase.stageRest !== true) ? ` · ${phaseSubject(phase)}` : ''}`
            : queue.length > 0 ?
              `${summary.sets} timed sets · ${formatDuration(summary.totalSeconds)} estimated`
            : 'Not started'}
          </p>
          <div className={styles.progressTrack}>
            <div
              className={styles.progressFill}
              style={{ width: `${timer.finished ? 100 : Math.round(sessionProgress * 100)}%` }}
            />
          </div>
        </div>

        <div className={styles.dialRow}>
          <TimerDial
            size={260}
            stroke={10}
            progress={running ? progress : 0}
            kind={phase?.kind ?? null}
            overrun={overrun}
          >
            <span className={styles.phaseLabel}>
              {!timer.hydrated ? 'Loading' : !running ? (timer.finished ? 'Done' : 'Ready') : `${paused ? 'Paused · ' : ''}${phase?.label ?? ''}`}
            </span>
            <span
              role="timer"
              className={`${styles.dialTime} ${counting ? styles.dialTimeCounting : ''}`}
            >
              {timeLabel}
            </span>
            <span className={styles.dialSub}>{subLabel}</span>
          </TimerDial>
        </div>

        {/* A rest's "Up next" already names the lift to load, so the lift just finished isn't shown
            beside it; the lines stay, empty, so the controls don't move (#1882). */}
        <div className={styles.liftLine}>
          {/* The finished screen's two lines are as tall as a lift's, so Skip doesn't move as it ends. */}
          {timer.finished && <p className={styles.liftLineSpec}>{TIMER_LOGS_NOTHING_LEAD}</p>}
          <p className={styles.liftLineName}>
            {timer.finished ?
              <Link href={workoutHref} className="focus-ring">
                {START_LOGGING_LABEL}
              </Link>
            : phase ?
              restNamesNextLift(phase) ? '' : phaseSubject(phase)
            : firstPhase ? phaseSubject(firstPhase)
            : '—'}
          </p>
          {groupPlaceLabel(phase ?? firstPhase ?? {}) && (
            <p className={styles.liftLineSpec}>{groupPlaceLabel(phase ?? firstPhase ?? {})}</p>
          )}
          {/* A round's rest is every lift's, so no one lift's training max (#1876). */}
          {!timer.finished && (
            <p className={styles.liftLineSpec}>{phase && (isRoundRest(phase) || restNamesNextLift(phase)) ? '' : (phase?.tm ?? firstPhase?.tm ?? '')}</p>
          )}
        </div>

        <div className={styles.controls}>
          <button
            type="button"
            className={`${styles.btnSecondary} focus-ring`}
            onClick={timer.togglePause}
            disabled={!running}
          >
            {paused ? 'Resume' : 'Pause'}
          </button>
          {/* While paused, skipping can keep the pause too (#2397). */}
          {paused && phase && (
            <button
              type="button"
              className={`${styles.btnSecondary} focus-ring`}
              onClick={timer.skipStayPaused}
              aria-label={skipStayPausedName(primaryActionLabel(true, phase, false))}
            >
              <SkipStayPausedIcon /> Stay paused
            </button>
          )}
          <button
            type="button"
            className={`${styles.btnPrimary} focus-ring`}
            onClick={handlePrimary}
            disabled={!timer.hydrated || queue.length === 0}
            aria-label={paused ? skipAndStartName(primaryLabel) : undefined}
          >
            {paused && <><SkipAndStartIcon />{' '}</>}{primaryLabel}
          </button>
        </div>

        <div className={styles.microRow}>
          <button
            type="button"
            className={`${styles.microBtn} focus-ring`}
            onClick={() => timer.nudge(30)}
            disabled={!running}
          >
            +30s
          </button>
          <button
            type="button"
            className={`${styles.microBtn} focus-ring`}
            onClick={() => timer.nudge(-30)}
            disabled={!running}
          >
            −30s
          </button>
          <button
            type="button"
            className={`${styles.microBtn} focus-ring`}
            onClick={timer.previous}
            disabled={!running}
          >
            Previous
          </button>
          <button
            type="button"
            className={`${styles.microBtn} focus-ring`}
            onClick={timer.reset}
            disabled={!running}
          >
            {RESET_PHASE_LABEL}
          </button>
          {/* Before a lift's first set begins (its activation, its lift change) there is no set to restart. */}
          <button
            type="button"
            className={`${styles.microBtn} focus-ring`}
            onClick={timer.restartSet}
            disabled={!running || restartableSetIndex(phase) === null}
          >
            {running ? restartSetLabel(phase) : RESTART_SET_LABEL}
          </button>
          <button
            type="button"
            className={`${styles.microBtn} focus-ring`}
            onClick={timer.end}
            disabled={!running}
          >
            {END_SESSION_LABEL}
          </button>
        </div>

        <h2 className={styles.sectionTitle}>Session queue</h2>
        {queue.length === 0 ?
          <p className={styles.emptyQueue}>
            No timed sets — set a training max to see planned weights.
          </p>
        : queueList
        }

        <p className={styles.persistNote}>
          Timers run on the clock, not the screen — lock your phone mid-rest and it keeps counting.
        </p>
      </section>

      <section
        role="tabpanel"
        id="timer-panel-settings"
        aria-labelledby="timer-tab-settings"
        hidden={tab !== 'settings'}
      >
        {/*
          Mounted only while its tab is active, AND memoized. The two guards do
          different jobs: `tab === 'settings'` controls mounting, but a mounted
          panel still reconciles on every 200ms tick — ~40 steppers plus a row per
          lift — because this component re-renders five times a second during a
          run, and the wake lock means the browser never throttles it. Same
          technique and same reason as `queueList` above. All the props are
          referentially stable across ticks (`settings` and `openLift` are state,
          `setOpenLift` its setter, `updateSettings` a useCallback over `effectiveLifts` only,
          `effectiveLifts` is the hook's own memo over
          `lifts` — a page prop — and a run's pinned classifications, neither of
          which a tick touches), so the memo actually holds rather than
          recomputing anyway. `effectiveLifts`, not `lifts`, deliberately — the
          panel resolves each lift's "Rest follows …" label from
          `lift.classification`, and reading the raw page prop here would let
          this panel disagree with the queue/dial above about a lift a live
          run has pinned differently (issue #966).
        */}
        {/* Not before the saved settings load, or the defaults would show first (#2399). */}
        {tab === 'settings' && timer.hydrated && settingsPanel}
        {/* The run's phase and time left, as the bar on other pages shows them (#2496). Outside
            `settingsPanel`, so each tick redraws this line, not the panel. After it, and pinned
            to the bottom of the screen, so it stays in view beside the field being changed. */}
        {tab === 'settings' && running && phase && (
          <button
            type="button"
            className={`${styles.settingsLive} focus-ring`}
            onClick={() => switchTab('live')}
            aria-label={`Back to the timer, ${phase.label} · ${phaseSubject(phase)}, ${liveTimeLabel}`}
          >
            <span className={styles.settingsLiveLabel}>In progress</span>
            <span className={styles.settingsLivePhase}>
              {phase.label} · {phaseSubject(phase)}
            </span>
            <span className={styles.settingsLiveTime}>{liveTimeLabel}</span>
            <span className={styles.settingsLiveBack} aria-hidden="true">
              →
            </span>
          </button>
        )}
      </section>
    </div>
  );
}
