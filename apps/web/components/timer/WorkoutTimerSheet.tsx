'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  queueSummary,
  signedTime,
} from '@lifting-logbook/core';
import LiveStatus from '@/components/LiveStatus';
import { useFocusTrap } from '@/lib/useFocusTrap';
import { LOG_YOUR_SETS_LABEL, TIMER_LOGS_NOTHING, WORKOUT_FINISHED_LABEL } from '@lifting-logbook/view-models/timer';
import { playStartChime } from '@/lib/useWorkoutTimer';
import type { UseWorkoutTimerResult } from '@/lib/useWorkoutTimer';
import { rovingKeyDown } from '@/lib/rovingKeys';
import SessionQueue from './SessionQueue';
import { SkipAndStartIcon, SkipStayPausedIcon, skipAndStartName, skipStayPausedName } from './SkipIcons';
import TimerDial from './TimerDial';
import TimerSettingsPanel from './TimerSettingsPanel';
import styles from './WorkoutTimerSheet.module.css';

/** The sheet's two tabs: the countdown, and the timer's settings. */
export type TimerSheetTab = 'live' | 'settings';

interface Props {
  timer: UseWorkoutTimerResult;
  /** The workout, as the sheet's heading names it: "Workout 3 · Week 1". */
  title: string;
  tab: TimerSheetTab;
  onTab: (tab: TimerSheetTab) => void;
  onClose: () => void;
  /** What the sheet's own live region says: some screen readers don't read one outside an open modal (#2310). */
  says: string;
}

/**
 * The full timer, over the workout screen (#3067): the dial, every control, the session's progress
 * and queue, and the timer's settings on a tab of their own. It was the timer page until the
 * logger and the timer became one screen; the dock opens it, and so do the Timer settings links.
 *
 * A modal dialog: the sets stay behind it, and closing it returns to the set being logged.
 */
export default function WorkoutTimerSheet({ timer, title, tab, onTab, onClose, says }: Props) {
  const sheetRef = useRef<HTMLDivElement>(null);
  // Each tab keeps its own scroll position, so going back to Settings returns to the row being
  // edited rather than the top (#1882).
  const tabScroll = useRef<Partial<Record<TimerSheetTab, number>>>({});
  const switchTab = (next: TimerSheetTab) => {
    if (next === tab) return;
    tabScroll.current[tab] = sheetRef.current?.scrollTop ?? 0;
    onTab(next);
  };
  const shownTab = useRef(tab);
  useLayoutEffect(() => {
    if (shownTab.current === tab) return;
    shownTab.current = tab;
    // A tab not yet scrolled opens at its top, so the Settings tab's run line, low on the sheet,
    // leads back to the countdown rather than to the queue at the same depth (#2496).
    sheetRef.current?.scrollTo?.(0, tabScroll.current[tab] ?? 0);
  }, [tab]);

  // Focus goes back to the opener on close through `WorkoutTimerProvider`, since the sheet unmounts.
  useFocusTrap(sheetRef, { active: true, onEscape: onClose });

  // The sheet scrolls on its own, so the page under it doesn't: one scrollbar, not two.
  useEffect(() => {
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => {
      root.style.overflow = before;
    };
  }, []);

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

  // Once the session is over nothing is next, so the dial and the line under it show no phase (#2146).
  const firstPhase = timer.finished ? null : (queue[0] ?? null);
  // Derived in @lifting-logbook/core (`timer/labels`) so this and the dock cannot drift.
  const timeLabel = running ? signedTime(remaining, overrun) : formatDuration(firstPhase?.dur ?? 0);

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

  // The phase's countdown (#1584): the number grows and takes the accent color, matching the
  // audible ticks.
  const countdown = phase ? settings.behavior.sounds[phase.kind].countdown : 0;
  const counting = running && remaining > 0 && remaining <= countdown;

  // Held here, not in the panel, which unmounts with its tab (#1839).
  const [openLift, setOpenLift] = useState<string | null>(null);

  // Memoized: a mounted panel still reconciles on every 200ms tick — about 40 steppers plus a row
  // per lift — because this sheet re-renders five times a second during a run. Every prop is
  // stable across ticks, so the memo holds. `effectiveLifts`, not the page's lifts: the panel
  // resolves each lift's "Rest follows …" label from its classification, which a live run pins
  // (#966).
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

  // A run that ends leaves the sheet open, ready to start again (#3067), but disables the control
  // that ended it, which drops focus to the page. It goes to the start, in the sheet.
  const primaryRef = useRef<HTMLButtonElement>(null);
  const wasRunning = useRef(running);
  useEffect(() => {
    const ended = wasRunning.current && !running;
    wasRunning.current = running;
    if (!ended) return;
    const focused = document.activeElement;
    if (focused === null || focused === document.body || (focused instanceof HTMLButtonElement && focused.disabled)) {
      primaryRef.current?.focus();
    }
  }, [running]);

  function handlePrimary() {
    if (!running) playStartChime(settings);
    timer.next();
  }

  return (
    <div ref={sheetRef} className={styles.sheet} role="dialog" aria-modal="true" aria-label="Workout timer">
      <div className={styles.container}>
        <LiveStatus className={styles.srOnly}>{says}</LiveStatus>
        <div className={styles.topBar}>
          <button type="button" className={`${styles.backLink} focus-ring`} onClick={onClose}>
            ⌄ Back to workout
          </button>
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

        <section role="tabpanel" id="timer-panel-live" aria-labelledby="timer-tab-live" hidden={tab !== 'live'}>
          <div className={styles.sessionHead}>
            <p className={styles.sessionName}>{title}</p>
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
            <TimerDial size={260} stroke={10} progress={running ? progress : 0} kind={phase?.kind ?? null} overrun={overrun}>
              {/* The sheet's heading, so a screen reader moving by headings lands on the phase (#2207). */}
              <h2 className={styles.phaseLabel}>
                {!timer.hydrated ? 'Loading' : !running ? (timer.finished ? 'Done' : 'Ready') : `${paused ? 'Paused · ' : ''}${phase?.label ?? ''}`}
              </h2>
              <span role="timer" className={`${styles.dialTime} ${counting ? styles.dialTimeCounting : ''}`}>
                {timeLabel}
              </span>
              <span className={styles.dialSub}>{subLabel}</span>
            </TimerDial>
          </div>

          {/* A rest's "Up next" already names the lift to load, so the lift just finished isn't shown
              beside it; the lines stay, empty, so the controls don't move (#1882). */}
          <div className={styles.liftLine}>
            {/* The finished screen's two lines are as tall as a lift's, so Skip doesn't move as it
                ends. The timer recorded nothing, and the sets to log are behind the sheet (#1977). */}
            {timer.finished && <p className={styles.liftLineSpec}>{TIMER_LOGS_NOTHING}.</p>}
            <p className={styles.liftLineName}>
              {timer.finished ?
                <button type="button" className={`${styles.logSets} focus-ring`} onClick={onClose}>
                  {LOG_YOUR_SETS_LABEL}
                </button>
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
              <p className={styles.liftLineSpec}>
                {phase && (isRoundRest(phase) || restNamesNextLift(phase)) ? '' : (phase?.tm ?? firstPhase?.tm ?? '')}
              </p>
            )}
          </div>

          <div className={styles.controls}>
            <button type="button" className={`${styles.btnSecondary} focus-ring`} onClick={timer.togglePause} disabled={!running}>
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
              ref={primaryRef}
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
            <button type="button" className={`${styles.microBtn} focus-ring`} onClick={() => timer.nudge(30)} disabled={!running}>
              +30s
            </button>
            <button type="button" className={`${styles.microBtn} focus-ring`} onClick={() => timer.nudge(-30)} disabled={!running}>
              −30s
            </button>
            <button type="button" className={`${styles.microBtn} focus-ring`} onClick={timer.previous} disabled={!running}>
              Previous
            </button>
            <button type="button" className={`${styles.microBtn} focus-ring`} onClick={timer.reset} disabled={!running}>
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
            <button type="button" className={`${styles.microBtn} focus-ring`} onClick={timer.end} disabled={!running}>
              {END_SESSION_LABEL}
            </button>
          </div>

          <h2 className={styles.sectionTitle}>Session queue</h2>
          <SessionQueue queue={queue} running={running} activeIdx={timer.run?.idx ?? -1} />
        </section>

        <section role="tabpanel" id="timer-panel-settings" aria-labelledby="timer-tab-settings" hidden={tab !== 'settings'}>
          {/* Mounted only while its tab is shown, and not before the saved settings load, or the
              defaults would show first (#2399). */}
          {tab === 'settings' && timer.hydrated && settingsPanel}
          {/* The run's phase and time left, as the bar on other pages shows them (#2496). Outside
              `settingsPanel`, so each tick redraws this line, not the panel. Pinned to the bottom of
              the sheet, so it stays in view beside the field being changed. */}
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
    </div>
  );
}
