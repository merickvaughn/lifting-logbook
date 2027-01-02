import {
  IMPORT_STEP_LABELS,
  ImportStep,
  importStepCount,
  importStepLabel,
  importTargetLabel,
  previousImportStep,
  visibleImportSteps,
} from './importSteps';

// The step counter's total changed from 7 to 8 once Assign was known, and a Google Sheets tab
// skipped from Step 1 to Step 4 past the Classify it never shows (#3373, #3462).
// spec: requirement-373
describe('the step counter', () => {
  it('leaves Classify out of a Google Sheets run, so its numbers have no gap', () => {
    expect(visibleImportSteps(false, true)).not.toContain(ImportStep.CLASSIFY);
    expect(visibleImportSteps(true, true)).toEqual([
      ImportStep.SOURCE,
      ImportStep.ANALYZING,
      ImportStep.MAP_COLUMNS,
      ImportStep.REVIEW,
      ImportStep.ASSIGN,
      ImportStep.PREVIEW,
      ImportStep.DONE,
    ]);
    expect(visibleImportSteps(false)).toContain(ImportStep.CLASSIFY);
  });

  it('numbers each step of a Google Sheets run one after the other', () => {
    const steps = visibleImportSteps(false, true);
    expect(steps.map((s) => importStepCount(steps, s).number)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('gives no total until the file’s kind is settled, then one that includes Assign', () => {
    const before = visibleImportSteps(false);
    for (const step of [ImportStep.SOURCE, ImportStep.ANALYZING, ImportStep.CLASSIFY]) {
      expect(importStepCount(before, step).total).toBeNull();
    }
    const after = visibleImportSteps(true);
    expect(importStepCount(after, ImportStep.MAP_COLUMNS)).toEqual({ number: 4, total: 8 });
    expect(importStepCount(after, ImportStep.DONE)).toEqual({ number: 8, total: 8 });
  });

  it('goes back from a Google Sheets tab’s Map columns to the tab overview, past Analyzing', () => {
    expect(previousImportStep(ImportStep.MAP_COLUMNS, false, true)).toBe(ImportStep.SOURCE);
    expect(previousImportStep(ImportStep.REVIEW, false, true)).toBe(ImportStep.MAP_COLUMNS);
    // A file run keeps Classify.
    expect(previousImportStep(ImportStep.MAP_COLUMNS, false)).toBe(ImportStep.CLASSIFY);
    expect(previousImportStep(ImportStep.CLASSIFY, false)).toBe(ImportStep.SOURCE);
    expect(previousImportStep(ImportStep.PREVIEW, true)).toBe(ImportStep.ASSIGN);
  });
});

// The picker called the active program "(template)" while History called it "(active)" (#3373).
describe('importTargetLabel', () => {
  it('labels the active program as active, even when it is a template', () => {
    expect(importTargetLabel({ id: '5-3-1', name: '5/3/1', isTemplate: true, isActive: true })).toBe('5/3/1 (active)');
    expect(importTargetLabel({ id: 'a', name: 'Mine', isActive: true })).toBe('Mine (active)');
  });

  it('labels any other template as a template, and a custom program by its name', () => {
    expect(importTargetLabel({ id: '5-3-1', name: '5/3/1', isTemplate: true })).toBe('5/3/1 (template)');
    expect(importTargetLabel({ id: 'b', name: 'Other' })).toBe('Other');
  });
});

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
