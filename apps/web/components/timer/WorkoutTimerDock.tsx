'use client';

import { useEffect, useRef, useState } from 'react';
import {
  END_SESSION_LABEL,
  phaseSubject,
  phaseLabel,
  phaseSubLabel,
  primaryActionLabel,
  workoutProgressLabel,
  signedTime,
} from '@lifting-logbook/core';
import LiveStatus from '@/components/LiveStatus';
import type { UseWorkoutTimerResult } from '@/lib/useWorkoutTimer';
import SessionQueue from './SessionQueue';
import { SkipAndStartIcon, SkipStayPausedIcon, skipAndStartName, skipStayPausedName } from './SkipIcons';
import TimerDial from './TimerDial';
import styles from './WorkoutTimerDock.module.css';

interface Props {
  timer: UseWorkoutTimerResult;
  /** Opens the timer sheet on its countdown. */
  onOpen: () => void;
  /** Whether the sheet is open, for the expand button's state. */
  sheetOpen: boolean;
  /** What the page's live region says (#1838); the sheet has its own while it is open (#2310). */
  says: string;
  /**
   * On a wide screen, a column beside the page's content rather than a bar along its foot (#3067):
   * for a page whose content is narrow enough to leave the room, such as the logger.
   */
  column?: boolean;
}

/**
 * The docked timer: a bar along the foot of the page, or on a wide screen a column beside it, with
 * the dial, the phase and time, and the run's main controls. The dial opens the timer sheet, which
 * has every control, the queue and the settings.
 *
 * Renders nothing until a session is running, so a page is unchanged for anyone not using the timer.
 */
export default function WorkoutTimerDock({ timer, onOpen, sheetOpen, says, column = false }: Props) {
  const { phase, running, paused, remaining, progress, overrun, setOrdinal, sessionProgress } = timer;
  // Escape hides the stay-paused button's name until focus and the pointer leave it: on a phone it
  // covers the bar's lift line (WCAG 2.2 SC 1.4.13, #2730).
  const [tipDismissed, setTipDismissed] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  // Shown on hover too, while focus may be elsewhere, so Escape is heard from the whole page then.
  const [tipHovered, setTipHovered] = useState(false);
  useEffect(() => {
    if (!tipHovered) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTipDismissed(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [tipHovered]);
  // The button goes when the run resumes, with no mouseleave or blur, so both reset with it.
  useEffect(() => {
    if (paused) return;
    setTipHovered(false);
    setTipDismissed(false);
  }, [paused]);

  const dockRef = useRef<HTMLElement>(null);
  const shown = running && phase !== null;

  // A bar is fixed over the foot of the page, so the page makes room for it: the body is padded by
  // the bar's height, which grows when its sub-label wraps, so the last of the page scrolls clear
  // of it (#1923). The page's scroll padding matches, so a control the keyboard focuses is scrolled
  // into view above the bar, not under it (WCAG 2.2 SC 2.4.11). A column beside the content covers
  // none of it, so the page keeps neither (#3067). Without a session the page has neither, as
  // before the timer.
  useEffect(() => {
    const dock = dockRef.current;
    if (!shown || !dock) return;
    const body = document.body;
    const root = document.documentElement;
    const clear = () => {
      body.style.removeProperty('padding-bottom');
      root.style.removeProperty('--timer-dock-room');
      root.style.removeProperty('scroll-padding-bottom');
    };
    const pad = () => {
      // The stylesheet says which the dock is at this width (`--dock-column`).
      if (getComputedStyle(dock).getPropertyValue('--dock-column').trim() === '1') {
        clear();
        return;
      }
      body.style.setProperty('padding-bottom', `${dock.offsetHeight}px`);
      // Plus room for the focus ring, drawn 4px outside a control (`.focus-ring`), and a little air,
      // and for a bar of the page's own fixed above the dock: the logger's bottom strip, which
      // sits on the dock by its height (#2709).
      root.style.setProperty('--timer-dock-room', `${dock.offsetHeight}px`);
      root.style.setProperty('scroll-padding-bottom', `calc(${dock.offsetHeight + 8}px + var(--bottom-strip-room, 0px))`);
      // The dock can appear (or grow) over the control that has focus, such as a set's ▶ that
      // started the timer, so that control is scrolled clear. Measured against where the dock
      // settles, since it slides in. A control wholly below the screen isn't covered, so the page
      // isn't pulled back to it when a lifter has scrolled away and the dock grows.
      const focused = document.activeElement;
      if (!(focused instanceof HTMLElement) || focused === body || dock.contains(focused)) return;
      if (focused.closest('[role="dialog"]')) return;
      const rect = focused.getBoundingClientRect();
      const room = parseFloat(getComputedStyle(root).scrollPaddingBottom) || dock.offsetHeight + 8;
      if (rect.top < window.innerHeight && rect.bottom > window.innerHeight - room) {
        focused.scrollIntoView?.({ block: 'nearest' });
      }
    };
    pad();
    // A bar becoming a column, or back, changes the dock's size too, so this hears both.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(pad);
    observer?.observe(dock);
    return () => {
      observer?.disconnect();
      clear();
    };
  }, [shown]);

  // Ending from the bar removes the bar, and focus with it; it goes to the start button, which
  // is on the page either way (#2013).
  const endedFromBar = useRef(false);
  useEffect(() => {
    if (running || !endedFromBar.current) return;
    endedFromBar.current = false;
    document.querySelector<HTMLElement>('[data-timer-start]')?.focus();
  }, [running]);

  function endFromBar() {
    endedFromBar.current = true;
    timer.end();
  }

  // Rendered before a session starts, so the region is in the page when the first phase is
  // announced; a live region added along with its text is often not read (#1838).
  const live = <LiveStatus className={styles.srOnly}>{running || timer.finished ? says : ''}</LiveStatus>;

  if (!running || !phase) return live;

  // Derived in @lifting-logbook/core (`timer/labels`) so this and the sheet cannot drift: they are
  // two views of one session.
  const time = signedTime(remaining, overrun);
  const label = phaseLabel(phase, paused);
  const sub = phaseSubLabel(phase);
  const nextLabel = primaryActionLabel(true, phase, overrun);
  const stayPausedName = skipStayPausedName(primaryActionLabel(true, phase, false));

  return (
    <>
      {live}
      {/* A named region, so a lifter moving by landmarks finds the bar, which comes after all the
          page's content in reading order (#2312). */}
      <section ref={dockRef} className={`${styles.dock} ${column ? styles.dockColumn : ''}`} aria-label="Workout timer">
        {/* How far through the session the run is (#3067), along the bar's top edge. The column's
            line names it in words. */}
        <div className={styles.progressTrack} aria-hidden="true">
          <div className={styles.progressFill} style={{ width: `${Math.round(sessionProgress * 100)}%` }} />
        </div>
        <div className={styles.dockInner}>
          {/* Where the run is, in words, in the column only: the bar has its line along the top. */}
          {column && <p className={styles.dockProgress}>{workoutProgressLabel(phase, setOrdinal)}</p>}
          <button
            type="button"
            className={`${styles.dockRing} focus-ring`}
            aria-label="Expand timer"
            aria-expanded={sheetOpen}
            // Where focus goes when the sheet closes and its opener has gone (#3067).
            data-timer-expand
            onClick={() => onOpen()}
          >
            <TimerDial size={160} stroke={10} progress={progress} kind={phase.kind} overrun={overrun} fluid />
            {/* The ring alone didn't say it opens anything (#2730): an "open upward" mark, the
                sheet's "⌄ Back to workout" turned over. The button's name says it in words. */}
            <span className={styles.expandMark} aria-hidden="true" data-expand-mark>
              ⌃
            </span>
          </button>

          {/* Clicking the text opens the sheet too, a bigger target than the ring. It isn't a second
              button: "Expand timer" already does this, and a button's name would be all this text
              run together, which a screen reader instead reads as the bar's content (#2312). */}
          <div className={styles.dockMeta} onClick={() => onOpen()}>
            <span className={styles.dockPhase}>
              {label}
              {/* A grouped round beside the phase, kept short so a phone's narrow bar fits it, so the
                  round shows without opening the sheet, which names the group too (#1876). */}
              {phase.groupTitle && phase.round ? ` · Round ${phase.round} of ${phase.rounds}` : ''}
            </span>
            <span role="timer" className={styles.dockTime}>
              {time}
            </span>
            <span className={styles.dockSub}>
              {/* A rest's sub-label already names the next set's lift (#1834). */}
              {phase.kind === 'rest' && phase.next ? sub : `${phaseSubject(phase)} — ${sub}`}
            </span>
          </div>

          {/* When a rest ends, for this workout only (#2886): on, a rest that runs out starts the
              next set; off, it keeps counting. The saved setting in Timer settings is left alone.
              Just before End timer; on a phone, whose button row has no room for it while paused,
              it ends the top row, beside the time, above End timer (the owner's choice). */}
          <button
            type="button"
            role="switch"
            aria-checked={timer.autoNextSet}
            className={`${styles.dockSwitch} focus-ring`}
            onClick={() => timer.setAutoNextSet(!timer.autoNextSet)}
          >
            <span
              className={`${styles.switchTrack} ${timer.autoNextSet ? styles.switchTrackOn : ''}`}
              aria-hidden="true"
            />
            <span className={styles.switchLabel}>Auto next set</span>
          </button>

          <div className={styles.dockBtns}>
            {/* Ending lives on the bar too, so stopping for the day doesn't mean finding the
                expand button first (#2013). First, away from the primary action: it asks nothing. */}
            <button
              type="button"
              className={`${styles.dockBtn} ${styles.dockBtnEnd} focus-ring`}
              onClick={endFromBar}
            >
              {END_SESSION_LABEL}
            </button>
            {/* While paused, skipping can keep the pause too (#2397). The bar has no room for words
                on a phone, so the icon alone, named, with its name shown above it on hover and on
                keyboard focus (#2730); a `title` showed on hover only. It comes before Pause, in
                the space End timer leaves, so showing it moves neither Pause nor the main button
                under a finger (#2805). */}
            {paused && (
              <button
                type="button"
                className={`${styles.dockBtn} ${styles.dockBtnIcon} focus-ring`}
                onClick={timer.skipStayPaused}
                aria-label={stayPausedName}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setTipDismissed(true);
                }}
                onBlur={() => setTipDismissed(false)}
                onMouseEnter={() => setTipHovered(true)}
                onMouseLeave={() => {
                  setTipHovered(false);
                  setTipDismissed(false);
                }}
              >
                <SkipStayPausedIcon />
                <span
                  className={`${styles.tip} ${tipDismissed ? styles.tipDismissed : ''}`}
                  aria-hidden="true"
                  data-tip
                >
                  {stayPausedName}
                </span>
              </button>
            )}
            {/* `data-timer-pause`: where Start timed workout sends focus, so the bar is a key press
                away rather than the rest of the page (#2541). */}
            <button
              type="button"
              className={`${styles.dockBtn} ${styles.dockBtnPause} focus-ring`}
              data-timer-pause
              onClick={timer.togglePause}
            >
              {paused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              className={`${styles.dockBtn} ${styles.dockBtnPrimary} focus-ring`}
              onClick={timer.next}
              aria-label={paused ? skipAndStartName(nextLabel) : undefined}
            >
              {paused && <><SkipAndStartIcon />{' '}</>}{nextLabel}
            </button>
          </div>

          {/* The session queue (#3067), in the column only: the bar has no room for it, and the
              sheet shows it on any screen. Built only while open, as a phone hides the column. */}
          {column && (
            <details className={styles.dockQueue} onToggle={(e) => setQueueOpen(e.currentTarget.open)}>
              <summary className="focus-ring">Session queue</summary>
              {queueOpen && <SessionQueue queue={timer.queue} running={running} activeIdx={timer.run?.idx ?? -1} />}
            </details>
          )}
        </div>
      </section>
    </>
  );
}
