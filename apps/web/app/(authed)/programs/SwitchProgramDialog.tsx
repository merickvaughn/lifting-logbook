'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { getScheduleWorkoutsPerWeek } from '@lifting-logbook/core';
import type { UserWorkoutSchedule } from '@lifting-logbook/types';
import { useFocusTrap } from '@/lib/useFocusTrap';
import { switchProgram } from './actions';
import styles from './programs.module.css';

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function formatSchedule(schedule: UserWorkoutSchedule): string {
  if (schedule.type === 'fixed' && schedule.days) {
    return schedule.days.map((d) => DAY_NAMES[d]).join(' / ');
  }
  if (schedule.type === 'rotating' && schedule.weeks) {
    return schedule.weeks
      .map((week, i) => `Week ${i + 1}: ${week.map((d) => DAY_NAMES[d]).join('/')}`)
      .join(' · ');
  }
  return 'Custom schedule';
}

type Props = {
  programId: string;
  programName: string;
  currentProgramId: string | null;
  workoutSchedule: UserWorkoutSchedule | null;
  onClose: () => void;
};

export default function SwitchProgramDialog({
  programId,
  programName,
  currentProgramId,
  workoutSchedule,
  onClose,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<'confirm' | 'schedule-info'>('confirm');
  const [macrocycleNum, setMacrocycleNum] = useState<number | null>(null);
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  // Cancel on the confirm step, Close on the schedule step: the safe choice takes focus.
  const dismissRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const closingRef = useRef(false);

  // Declared before the trap, so it reads the opener before the trap moves focus in. Read
  // once: React's development Strict Mode runs effects twice, and by the second run focus
  // is already on Cancel.
  useEffect(() => {
    if (openerRef.current) return;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, []);

  useFocusTrap(dialogRef, {
    active: true,
    onEscape: () => {
      if (!isPending) handleClose();
    },
    initialFocusRef: dismissRef,
  });

  // The parent unmounts the dialog to close it, and the trap hands focus back only on a
  // close it sees, so this does it. Declared after the trap, so its cleanup runs after the
  // trap has stopped pulling focus in. Only a close returns focus: leaving for the
  // macrocycle page doesn't.
  useEffect(
    () => () => {
      const opener = openerRef.current;
      if (closingRef.current && opener?.isConnected) opener.focus();
    },
    [],
  );

  // The confirm step's buttons are gone once the schedule step shows.
  useEffect(() => {
    if (step === 'schedule-info') dismissRef.current?.focus();
  }, [step]);

  // The buttons were disabled while the switch ran, which drops focus to the page; a
  // failure leaves the dialog open, so bring focus back to Cancel.
  useEffect(() => {
    if (error && !isPending) dismissRef.current?.focus();
  }, [error, isPending]);

  function handleConfirm() {
    // A retry starts clean, and the buttons disable while it runs, so focus moves to the
    // dialog itself rather than falling to the page behind it.
    setError(null);
    dialogRef.current?.focus();
    startTransition(async () => {
      try {
        const result = await switchProgram(programId);
        if (workoutSchedule) {
          setMacrocycleNum(result.macrocycleNum);
          setStep('schedule-info');
        } else {
          router.push(`/macrocycle/${result.macrocycleNum}`);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to switch program.');
      }
    });
  }

  function handleGoToMacrocycle() {
    if (macrocycleNum !== null) {
      router.push(`/macrocycle/${macrocycleNum}`);
    }
  }

  function handleClose() {
    setStep('confirm');
    setMacrocycleNum(null);
    setError(null);
    closingRef.current = true;
    onClose();
  }

  const currentLabel = currentProgramId ? `your current program` : 'your dashboard';
  const workoutsPerWeek =
    step === 'schedule-info' && workoutSchedule
      ? getScheduleWorkoutsPerWeek(workoutSchedule)
      : null;

  return (
    <div
      className={styles.dialogOverlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div className={styles.dialog} ref={dialogRef} tabIndex={-1}>
        {step === 'schedule-info' && workoutSchedule && macrocycleNum !== null ? (
          <>
            <p id={titleId} className={styles.dialogTitle}>Schedule applied to {programName}</p>
            <div className={styles.scheduleInfoBody}>
              <p className={styles.scheduleInfoText}>
                Workout dates have been distributed using your schedule.
              </p>
              <div className={styles.scheduleSummary}>
                <span className={styles.scheduleDetail}>{formatSchedule(workoutSchedule)}</span>
                <span className={styles.scheduleDetail}>
                  {workoutsPerWeek} workout{workoutsPerWeek !== 1 ? 's' : ''}/week
                </span>
              </div>
            </div>
            <div className={styles.dialogActions}>
              <button type="button" ref={dismissRef} className={styles.btnSecondary} onClick={handleClose}>
                Close
              </button>
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={handleGoToMacrocycle}
              >
                Go to Macrocycle
              </button>
            </div>
          </>
        ) : (
          <>
            <p id={titleId} className={styles.dialogTitle}>Switch to {programName}?</p>
            <p className={styles.dialogBody}>
              {programName} will become your active program. Your existing lift history and
              training maxes for {currentLabel} are preserved and remain accessible.
            </p>
            {error && <p role="alert" className={styles.errorNote}>{error}</p>}
            <div className={styles.dialogActions}>
              <button type="button" ref={dismissRef} className={styles.btnSecondary} onClick={handleClose} disabled={isPending}>
                Cancel
              </button>
              <button type="button" className={styles.btnPrimary} onClick={handleConfirm} disabled={isPending}>
                {isPending ? 'Switching…' : 'Confirm Switch'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
