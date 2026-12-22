import { IMPORT_STEP_LABELS, ImportStep, importStepLabel } from './importSteps';

// The header named the import Done after it was undone (#2209).
describe('importStepLabel', () => {
  it('names the last step Undone once the import is undone', () => {
    expect(importStepLabel(ImportStep.DONE, true)).toBe('Undone');
  });

  it('keeps Done until then', () => {
    expect(importStepLabel(ImportStep.DONE, false)).toBe(IMPORT_STEP_LABELS[ImportStep.DONE]);
  });

  it('leaves every other step its own label, undone or not', () => {
    for (const step of Object.values(ImportStep).filter((s) => s !== ImportStep.DONE)) {
      expect(importStepLabel(step, true)).toBe(IMPORT_STEP_LABELS[step]);
      expect(importStepLabel(step, false)).toBe(IMPORT_STEP_LABELS[step]);
    }
  });
});
