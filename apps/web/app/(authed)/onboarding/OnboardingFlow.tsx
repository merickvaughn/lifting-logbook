'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState, useTransition } from 'react';
import { Wizard } from '@/components/wizard/Wizard';
import styles from './onboarding.module.css';
import {
  getSeedLiftsByProgramId,
  isWeightOnly,
  valuesAreTrainingMax,
  type DiscoveryMethod,
  type LiftRow,
} from './lib';
import { estimateOneRepMax, floorToIncrement, trainingMaxFromOneRepMax } from '@lifting-logbook/core';
import type { EquipmentItem } from '@lifting-logbook/types';
import { PROGRAMS, type Experience } from '@lifting-logbook/view-models';
import { putEquipment } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { StepMethod } from './steps/StepMethod';
import { StepLifts } from './steps/StepLifts';
import { StepImport } from './steps/StepImport';
import { StepConfirm } from './steps/StepConfirm';
import { StepProgram } from './steps/StepProgram';
import { createFirstMacrocycle } from './actions';
import { StepEquipment } from './steps/StepEquipment';

const STEPS = [
  { id: 'method', label: 'Choose Method' },
  { id: 'equipment', label: 'Your Equipment' },
  { id: 'program', label: 'Choose Program' },
  { id: 'lifts', label: 'Enter Lifts' },
  { id: 'confirm', label: 'Confirm Maxes' },
] as const;

/** The program step opens on the first tier with a program to pick, not an empty one (#1859). */
export const FIRST_TIER: Experience =
  (['beginner', 'intermediate', 'advanced'] as const).find((tier) =>
    PROGRAMS.some((p) => p.experience === tier && p.available),
  ) ?? 'beginner';

export function OnboardingFlow({
  catalog,
  equipment: savedEquipment,
}: {
  catalog: string[];
  /** The saved equipment list, null for none; undefined leaves out the equipment step (#2287). */
  equipment: EquipmentItem[] | null | undefined;
}) {
  const router = useRouter();
  const [steps] = useState(() => STEPS.filter((s) => s.id !== 'equipment' || savedEquipment !== undefined));
  const [step, setStep] = useState(0);
  const at = steps[step]?.id;
  const [equipment, setEquipment] = useState<EquipmentItem[] | null>(savedEquipment ?? null);
  const [savingEquipment, setSavingEquipment] = useState(false);
  const [equipmentError, setEquipmentError] = useState<string | null>(null);
  const [method, setMethod] = useState<DiscoveryMethod>('estimate');
  const [lifts, setLifts] = useState<LiftRow[]>([]);
  const [experience, setExperience] = useState<Experience>(FIRST_TIER);
  const [selectedProgramId, setSelectedProgramId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [macrocycleError, setMacrocycleError] = useState<string | null>(null);

  // `manual` (1RM) and `tm` (training max) both capture a single weight per lift
  // with no reps; the estimate/test methods capture a weight × reps set.
  const weightOnly = isWeightOnly(method);

  const canAdvanceFromLifts =
    lifts.length > 0 &&
    lifts.every((row) => {
      if (weightOnly) return Number(row.weight) > 0;
      return Number(row.weight) > 0 && Number(row.reps) > 0;
    });

  // Each row resolves to a 1RM (for display) and the training max actually
  // persisted. `estimate`/`test` estimate the 1RM from a set; `manual` takes the
  // entered 1RM; all three derive the TM at 90%. `tm`/`import` skip that
  // derivation — the entered/imported value *is* the training max, so `oneRm` is
  // N/A (null): there is no 1RM to show, and the null forces every read site to
  // handle the absence.
  const computedMaxes = useMemo(() => {
    return lifts.map((row) => {
      const w = Number(row.weight);
      const r = Number(row.reps);
      if (valuesAreTrainingMax(method)) {
        return { lift: row.lift, oneRm: null, trainingMax: w };
      }
      const oneRm = method === 'manual' ? floorToIncrement(w) : estimateOneRepMax(w, r);
      return { lift: row.lift, oneRm, trainingMax: trainingMaxFromOneRepMax(oneRm) };
    });
  }, [lifts, method]);

  function updateLift(index: number, field: keyof Omit<LiftRow, 'lift'>, value: string) {
    setLifts((prev) =>
      prev.map((row, i) => (i === index ? { ...row, [field]: value } : row)),
    );
  }

  function addLift(lift: string) {
    setLifts((prev) =>
      prev.some((row) => row.lift === lift)
        ? prev
        : [...prev, { lift, weight: '', reps: '' }],
    );
  }

  function removeLift(index: number) {
    setLifts((prev) => prev.filter((_, i) => i !== index));
  }

  // Import replaces seeded rows — the user's file takes priority over program defaults.
  function handleImported(rows: LiftRow[]) {
    setLifts(rows);
  }

  const goNext = useCallback(() => {
    setStep((s) => Math.min(s + 1, steps.length - 1));
  }, [steps]);

  async function saveEquipment() {
    setEquipmentError(null);
    setSavingEquipment(true);
    try {
      await putEquipment({ equipment });
      // Back to this page later would otherwise reuse Next's copy of it, with the old list (#1773).
      router.refresh();
      goNext();
    } catch (err) {
      logClientError('putEquipment', err);
      setEquipmentError('Couldn’t save your equipment. Try again, or skip this and set it later in Settings.');
    } finally {
      setSavingEquipment(false);
    }
  }

  function goBack() {
    setStep((s) => Math.max(s - 1, 0));
  }

  // Seeds lifts only on first arrival (lifts.length === 0) — preserves manual
  // edits and retains the prior program's lifts when the user goes Back and
  // re-selects (no affordance; the import path always overwrites instead).
  const handleProgramAdvance = useCallback(() => {
    if (selectedProgramId && lifts.length === 0) {
      const seeded = getSeedLiftsByProgramId(selectedProgramId);
      if (seeded.length > 0) setLifts(seeded);
    }
    goNext();
  }, [selectedProgramId, lifts, goNext]);

  function handleConfirm() {
    if (!selectedProgramId) return;
    setMacrocycleError(null);
    const maxes = computedMaxes
      .filter((m) => m.trainingMax > 0)
      .map((m) => ({ lift: m.lift, trainingMax: m.trainingMax }));
    startTransition(async () => {
      const result = await createFirstMacrocycle(selectedProgramId, maxes);
      if (result && !result.ok) {
        setMacrocycleError(result.error);
      }
    });
  }

  return (
    <Wizard
      title="Get Started"
      progressLabel="Onboarding progress"
      steps={steps.map((s) => s.label)}
      current={step}
      actions={
        <>
          {at !== 'method' && (
            <button
              type="button"
              className={styles.btnSecondary}
              onClick={goBack}
              disabled={isPending || savingEquipment}
            >
              Back
            </button>
          )}
          {at === 'method' && (
            <button type="button" className={styles.btnPrimary} onClick={goNext}>
              Next
            </button>
          )}
          {at === 'equipment' && (
            <>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => {
                  setEquipmentError(null);
                  goNext();
                }}
                disabled={savingEquipment}
              >
                Skip
              </button>
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={saveEquipment}
                disabled={savingEquipment}
              >
                {savingEquipment ? 'Saving…' : 'Save and continue'}
              </button>
            </>
          )}
          {at === 'lifts' && (
            <button
              type="button"
              className={styles.btnPrimary}
              onClick={goNext}
              disabled={!canAdvanceFromLifts}
            >
              Next
            </button>
          )}
        </>
      }
    >
      {at === 'method' && <StepMethod method={method} onSelect={setMethod} />}
      {at === 'equipment' && (
        <StepEquipment
          value={equipment}
          onChange={setEquipment}
          saving={savingEquipment}
          error={equipmentError}
        />
      )}
      {at === 'program' && (
        <StepProgram
          experience={experience}
          selectedProgramId={selectedProgramId}
          onExperienceChange={(level) => {
            setExperience(level);
            setSelectedProgramId(null);
          }}
          onSelectProgram={(id) => {
            setSelectedProgramId(id);
          }}
          onClearSelection={() => setSelectedProgramId(null)}
          onAdvance={handleProgramAdvance}
        />
      )}
      {at === 'lifts' &&
        (method === 'import' ? (
          <StepImport onImported={handleImported} />
        ) : (
          <StepLifts
            method={method}
            lifts={lifts}
            catalog={catalog}
            onChange={updateLift}
            onAdd={addLift}
            onRemove={removeLift}
          />
        ))}
      {at === 'confirm' && (
        <StepConfirm
          maxes={computedMaxes}
          method={method}
          onConfirm={handleConfirm}
          isPending={isPending}
          macrocycleError={macrocycleError}
        />
      )}
    </Wizard>
  );
}
