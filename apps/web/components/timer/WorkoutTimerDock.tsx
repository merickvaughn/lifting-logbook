'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  END_SESSION_LABEL,
  RESET_PHASE_LABEL,
  groupPlaceLabel,
  isRoundRest,
  phaseSubject,
  phaseLabel,
  phaseSubLabel,
  primaryActionLabel,
  restNamesNextLift,
  restartableSetIndex,
  restartSetLabel,
  workoutProgressLabel,
  signedTime,
} from '@lifting-logbook/core';
import LiveStatus from '@/components/LiveStatus';
import { useFocusTrap } from '@/lib/useFocusTrap';
import type { UseWorkoutTimerResult } from '@/lib/useWorkoutTimer';
import { SkipAndStartIcon, SkipStayPausedIcon, skipAndStartName, skipStayPausedName } from './SkipIcons';
import TimerDial from './TimerDial';
import styles from './WorkoutTimerDock.module.css';

interface Props {
  timer: UseWorkoutTimerResult;
  macrocycleNum: number;
  workoutNum: number;
  /**
   * Where **Timer settings** goes: the Settings tab of the workout's timer page by default. `null` leaves the
   * link out, for a page with no timer page of its own, such as a non-cycle workout (#1571).
   */
  timerHref?: string | null;
}

/**
 * The docked mini-timer, and the full-screen sheet it expands into.
 *
 * Renders nothing until a session is running, so the workout-detail page is
 * unchanged for anyone not using the timer.
 */
export default function WorkoutTimerDock({
  timer,
  macrocycleNum,
  workoutNum,
  timerHref = `/macrocycle/${macrocycleNum}/workout/${workoutNum}/timer?tab=settings`,
}: Props) {
  const { phase, running, paused, remaining, progress, overrun, setOrdinal } = timer;
  const [expanded, setExpanded] = useState(false);
  // Escape hides the stay-paused button's name until focus and the pointer leave it: on a phone it
  // covers the bar's lift line (WCAG 2.2 SC 1.4.13, #2730).
  const [tipDismissed, setTipDismissed] = useState(false);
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

  const sheetRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLElement>(null);
  const shown = running && phase !== null;

  // The dock is fixed over the bottom of the page, so the page makes room for it: the body is
  // padded by the dock's height, which grows when its sub-label wraps, so the last of the page
  // scrolls clear of it (#1923). The page's scroll padding matches, so a control the keyboard
  // focuses is scrolled into view above the dock, not under it (WCAG 2.2 SC 2.4.11). Without a
  // session the page has neither, as before the timer.
  useEffect(() => {
    const dock = dockRef.current;
    if (!shown || !dock) return;
    const body = document.body;
    const root = document.documentElement;
    const pad = () => {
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
      if (sheetRef.current?.contains(focused)) return;
      const rect = focused.getBoundingClientRect();
      const room = parseFloat(getComputedStyle(root).scrollPaddingBottom) || dock.offsetHeight + 8;
      if (rect.top < window.innerHeight && rect.bottom > window.innerHeight - room) {
        focused.scrollIntoView?.({ block: 'nearest' });
      }
    };
    pad();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(pad);
    observer?.observe(dock);
    return () => {
      observer?.disconnect();
      body.style.removeProperty('padding-bottom');
      root.style.removeProperty('--timer-dock-room');
      root.style.removeProperty('scroll-padding-bottom');
    };
  }, [shown]);

  const close = useCallback(() => setExpanded(false), []);

  function open() {
    setExpanded(true);
  }

  // A session that ends while the sheet is open would otherwise leave a
  // full-screen panel with nothing in it.
  useEffect(() => {
    if (!running) setExpanded(false);
  }, [running]);

  // Ending from the bar removes the bar, and focus with it; it goes to the start button, which
  // is on the page either way, as when ending from the sheet (#2013).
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

  useFocusTrap(sheetRef, {
    active: expanded,
    onEscape: close,
    // The opener is a dock control, and the dock unmounts when the session
    // ends, so closing the sheet by ending the session would focus a detached
    // node and drop focus to <body>. Fall back to the start button, which is on
    // the page either way.
    returnFocus: (opener) =>
      opener?.isConnected ? opener : document.querySelector<HTMLElement>('[data-timer-start]'),
  });

  // While the sheet is open, announcements go to a region inside it: some screen readers don't
  // read a live region outside an open modal (#2310). Each region gets only what is said while it
  // is the one in use, so opening or closing the sheet repeats nothing.
  const [pageSays, setPageSays] = useState('');
  const [sheetSays, setSheetSays] = useState('');
  const inSheet = expanded && running;
  const routed = useRef(timer.announcement);
  useEffect(() => {
    if (timer.announcement !== routed.current) {
      routed.current = timer.announcement;
      if (inSheet) setSheetSays(timer.announcement);
      else setPageSays(timer.announcement);
    }
  }, [timer.announcement, inSheet]);
  useEffect(() => {
    if (inSheet) setPageSays('');
    else setSheetSays('');
  }, [inSheet]);

  // Rendered before a session starts, so the region is in the page when the first phase is
  // announced; a live region added along with its text is often not read (#1838).
  const live = (
    <LiveStatus className={styles.srOnly}>{running || timer.finished ? pageSays : ''}</LiveStatus>
  );

  if (!running || !phase) return live;

  // Derived in @lifting-logbook/core (`timer/labels`) so this and the timer page cannot
  // drift — they are two views of one session, and they had already diverged on two controls.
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
      <section ref={dockRef} className={styles.dock} aria-label="Workout timer">
        <div className={styles.dockInner}>
          <button
            type="button"
            className={`${styles.dockRing} focus-ring`}
            aria-label="Expand timer"
            aria-expanded={expanded}
            onClick={open}
          >
            <TimerDial
              size={44}
              stroke={4}
              progress={progress}
              kind={phase.kind}
              overrun={overrun}
            />
            {/* The ring alone didn't say it opens anything (#2730): an "open upward" mark, the
                sheet's "⌄ Back to workout" turned over. The button's name says it in words. */}
            <span className={styles.expandMark} aria-hidden="true" data-expand-mark>
              ⌃
            </span>
          </button>

          {/* Clicking the text opens the sheet too, a bigger target than the ring. It isn't a second
              button: "Expand timer" already does this, and a button's name would be all this text
              run together, which a screen reader instead reads as the bar's content (#2312). */}
          <div className={styles.dockMeta} onClick={open}>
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
        </div>
      </section>

      {expanded && (
        <div
          ref={sheetRef}
          className={styles.sheet}
          role="dialog"
          aria-modal="true"
          aria-label="Workout timer"
        >
          <div className={styles.sheetInner}>
            <LiveStatus className={styles.srOnly}>{sheetSays}</LiveStatus>
            <div className={styles.sheetTop}>
              <button type="button" className={`${styles.sheetCollapse} focus-ring`} onClick={close}>
                ⌄ Back to workout
              </button>
              <span className={styles.sheetProgress}>
                {workoutProgressLabel(phase, setOrdinal)}
              </span>
            </div>

            <TimerDial
              size={240}
              stroke={10}
              progress={progress}
              kind={phase.kind}
              overrun={overrun}
            >
              {/* The sheet's heading, so a screen reader moving by headings lands on the phase (#2207). */}
              <h2 className={styles.bigPhase}>{label}</h2>
              <span role="timer" className={styles.bigTime}>
                {time}
              </span>
              <span className={styles.bigSub}>{sub}</span>
            </TimerDial>

            {/* A rest's "Up next" already names the lift to load, so the lift just finished isn't
                shown beside it, as on the docked bar (#1834, #1882). */}
            <div className={styles.sheetLift}>
              {/* Kept, empty, during such a rest, so the controls below stay put. */}
              <p className={styles.sheetLiftName}>{restNamesNextLift(phase) ? '' : phaseSubject(phase)}</p>
              {groupPlaceLabel(phase) && <p className={styles.sheetLiftSpec}>{groupPlaceLabel(phase)}</p>}
              {/* A round's rest is every lift's, so no one lift's training max (#1876). */}
              <p className={styles.sheetLiftSpec}>
                {isRoundRest(phase) || restNamesNextLift(phase) ? '' : (phase.tm ?? phase.set.spec)}
              </p>
            </div>

            <div className={styles.sheetControls}>
              <button
                type="button"
                className={`${styles.btnSecondary} focus-ring`}
                onClick={timer.togglePause}
              >
                {paused ? 'Resume' : 'Pause'}
              </button>
              {paused && (
                <button
                  type="button"
                  className={`${styles.btnSecondary} focus-ring`}
                  onClick={timer.skipStayPaused}
                  aria-label={stayPausedName}
                >
                  <SkipStayPausedIcon /> Stay paused
                </button>
              )}
              <button
                type="button"
                className={`${styles.btnPrimary} focus-ring`}
                onClick={timer.next}
                aria-label={paused ? skipAndStartName(nextLabel) : undefined}
              >
                {paused && <><SkipAndStartIcon />{' '}</>}{nextLabel}
              </button>
            </div>

            <div className={styles.sheetMicro}>
              <button
                type="button"
                className={`${styles.microBtn} focus-ring`}
                onClick={() => timer.nudge(30)}
              >
                +30s
              </button>
              <button
                type="button"
                className={`${styles.microBtn} focus-ring`}
                onClick={() => timer.nudge(-30)}
              >
                −30s
              </button>
              <button
                type="button"
                className={`${styles.microBtn} focus-ring`}
                onClick={timer.previous}
              >
                Previous
              </button>
              <button
                type="button"
                className={`${styles.microBtn} focus-ring`}
                onClick={timer.reset}
              >
                {RESET_PHASE_LABEL}
              </button>
              {/* Before a lift's first set begins (its activation, its lift change) there is no set to restart. */}
              <button
                type="button"
                className={`${styles.microBtn} focus-ring`}
                onClick={timer.restartSet}
                disabled={restartableSetIndex(phase) === null}
              >
                {restartSetLabel(phase)}
              </button>
              <button type="button" className={`${styles.microBtn} focus-ring`} onClick={timer.end}>
                {END_SESSION_LABEL}
              </button>
            </div>

            {timerHref !== null && (
              <Link href={timerHref} className={styles.sheetLink}>
                {/* The same words as the page's link to the same page (#2313). */}
                Timer settings
              </Link>
            )}
          </div>
        </div>
      )}
    </>
  );
}
