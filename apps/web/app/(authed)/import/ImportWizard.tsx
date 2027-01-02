'use client';

import { useEffect, useRef } from 'react';
import type { CustomLiftResponse } from '@lifting-logbook/types';
import { ImportStep, importStepLabel } from '@lifting-logbook/view-models/import';
import { Wizard, WizardHeaderLine } from '@/components/wizard/Wizard';
import { ImportActions } from './ImportActions';
import { AnalyzingStep } from './steps/AnalyzingStep';
import { AssignNotice, AssignPanel } from './steps/AssignPanel';
import { ClassifyStep } from './steps/ClassifyStep';
import { DoneStep } from './steps/DoneStep';
import { MapColumnsStep } from './steps/MapColumnsStep';
import { PreviewStep } from './steps/PreviewStep';
import { ReviewStep } from './steps/ReviewStep';
import { SourceStep } from './steps/SourceStep';
import type { WizardProps } from './wizard/types';
import { useImportWizard } from './wizard/useImportWizard';
import styles from './import.module.css';

/**
 * The import wizard: choose a file, see what it is, map its columns, review its rows, group them
 * into macrocycles, preview and commit. Its state is a reducer in
 * `@lifting-logbook/view-models/import` (#991); each step is its own component under `steps/`.
 */
export function ImportWizard({
  programs,
  programsLoadFailed = false,
  customLifts,
  unit = 'lbs',
}: Pick<WizardProps, 'programs'> &
  Partial<Omit<WizardProps, 'programs'>> & {
    /**
     * The user's custom lifts, for the Review step's ambiguous-row remap datalist (#911). Required,
     * not optional with a `[]` default: silently omitting it is indistinguishable from "this user
     * has no custom lifts" and reproduces the bug this prop exists to fix, so every caller must
     * make an explicit choice, even if that choice is `[]`.
     */
    customLifts: CustomLiftResponse[];
  }) {
  const w = useImportWizard({ programs, programsLoadFailed, unit }, customLifts);
  const { state, model } = w;
  const { step, preview, commitResult } = state;
  const { destination, currentTab } = model;

  // Each new step, and each new tab, opens at the wizard's top, so the step count and tab name show
  // too, and its heading takes focus so a screen reader reads it out (#3506). Not on the first
  // render: the page opening mustn't move focus. Analyzing has no heading, but counts as a step, so
  // a failed analysis that goes back gives focus to the heading it returns to. A step that has
  // already placed focus keeps it, as Assign does on its suggestions question (#1174).
  const bodyRef = useRef<HTMLDivElement>(null);
  const shownStep = useRef(`${step}:${state.tabIndex}`);
  useEffect(() => {
    const key = `${step}:${state.tabIndex}`;
    if (shownStep.current === key) return;
    shownStep.current = key;
    const body = bodyRef.current;
    // jsdom has no scrollIntoView.
    body?.closest('main')?.scrollIntoView?.({ block: 'start' });
    const heading = body?.querySelector<HTMLElement>('h2');
    if (!heading || body?.contains(document.activeElement)) return;
    heading.tabIndex = -1;
    heading.focus();
  }, [step, state.tabIndex]);

  return (
    <Wizard
      title="Import a file"
      progressLabel="Import progress"
      wide
      steps={model.steps.map((s) => importStepLabel(s, state.undoResult !== null))}
      current={model.steps.indexOf(step)}
      // No total until the file's kind is settled, so it never changes once shown (#3373).
      showTotal={model.stepCount.total !== null}
      headerExtra={
        currentTab && (
          <WizardHeaderLine>
            Tab {state.tabIndex + 1} of {state.tabQueue.length}: {currentTab.name}
          </WizardHeaderLine>
        )
      }
      actions={<ImportActions w={w} />}
    >
      <div ref={bodyRef} className={styles.stepBody}>
      {step === ImportStep.SOURCE && <SourceStep w={w} />}

      {step === ImportStep.ANALYZING && <AnalyzingStep />}

      {step === ImportStep.CLASSIFY && preview && <ClassifyStep w={w} preview={preview} />}

      {step === ImportStep.MAP_COLUMNS && preview && destination && (
        <MapColumnsStep w={w} preview={preview} destination={destination} />
      )}

      {step === ImportStep.REVIEW && preview && <ReviewStep w={w} preview={preview} />}

      <AssignNotice w={w} />
      {step === ImportStep.ASSIGN && <AssignPanel w={w} />}

      {step === ImportStep.PREVIEW && model.previewBody && <PreviewStep w={w} />}

      {step === ImportStep.DONE && commitResult && <DoneStep w={w} commitResult={commitResult} />}
      </div>
    </Wizard>
  );
}
