import type { GoogleSheetTab, ImportKind, ImportPreviewResponse } from '@lifting-logbook/types';
import { ALL_IMPORT_KINDS } from './importSteps';
import { previewKey, type TabPreviews } from './importWizardState';
import {
  anyTabPreviewLoading,
  initialTabKind,
  nextTabToPreview,
  tabPreviewColumns,
  tabPreviewKeys,
  tabPreviewsPending,
  toggleTabChoice,
  uncheckedTabReason,
} from './sheetTabs';

// Only the best tab of each default kind starts checked, and the other gave no reason (#3462).
// spec: requirement-373
describe('uncheckedTabReason', () => {
  function sheetTab(name: string, type: ImportKind | null, confidence: number): GoogleSheetTab {
    return {
      name,
      rowCount: 3,
      classification: { type, confidence, bucket: 'high', reasons: [], alternatives: [] },
      suggestedKind: type ?? 'lift-records',
      csv: 'a,b\n1,2',
      skipReason: null,
    };
  }
  const best = sheetTab('TM 2025', 'training-maxes', 0.9);
  const second = sheetTab('TM 2024', 'training-maxes', 0.7);

  it('says another tab of the same kind was picked first, naming it', () => {
    expect(uncheckedTabReason(second, [best, second])).toBe(
      'Starts unchecked: TM 2025 was picked for Training Maxes. Check this one to import it too.',
    );
  });

  it('gives no reason for a tab that starts checked', () => {
    expect(uncheckedTabReason(best, [best, second])).toBeNull();
  });

  it('says why a program tab, a goals tab and an unrecognised tab start unchecked', () => {
    const program = sheetTab('Plan', 'program-spec', 0.9);
    const goals = sheetTab('Goals', 'strength-goals', 0.9);
    const unknown = sheetTab('Notes', null, 0.2);
    const tabs = [best, program, goals, unknown];
    expect(uncheckedTabReason(program, tabs)).toBe('Starts unchecked: importing a program tab rewrites the program.');
    expect(uncheckedTabReason(goals, tabs)).toBe('Starts unchecked: only lift history and training maxes start checked.');
    expect(uncheckedTabReason(unknown, tabs)).toBe('Starts unchecked: we couldn’t tell for sure what this tab holds.');
  });

  it('gives no reason for a tab that can’t be imported', () => {
    const blank = { ...sheetTab('Blank', null, 0), csv: null };
    expect(uncheckedTabReason(blank, [blank])).toBeNull();
  });
});

// The Google Sheets tab overview's rules, shared by the web and the phone (#3417).

function tab(name: string, suggestedKind: ImportKind | null): Pick<GoogleSheetTab, 'name' | 'suggestedKind'> {
  return { name, suggestedKind };
}

const READY: TabPreviews[string] = { status: 'ready', res: {} as ImportPreviewResponse };

describe('initialTabKind', () => {
  it('offers the detected kind when the program takes it', () => {
    expect(initialTabKind(tab('Maxes', 'training-maxes'), ['lift-records', 'training-maxes'])).toBe('training-maxes');
  });

  it("falls back to the program's first kind when it can't take the detected one", () => {
    expect(initialTabKind(tab('Plan', 'program-spec'), ['lift-records', 'training-maxes'])).toBe('lift-records');
  });

  it('keeps the detected kind when the program takes nothing', () => {
    expect(initialTabKind(tab('Maxes', 'training-maxes'), [])).toBe('training-maxes');
  });

  it('treats a tab with no suggestion as lift history', () => {
    expect(initialTabKind(tab('Log', null), ['training-maxes', 'lift-records'])).toBe('lift-records');
  });
});

describe('anyTabPreviewLoading', () => {
  it('is true only while a preview is loading', () => {
    expect(anyTabPreviewLoading({})).toBe(false);
    expect(anyTabPreviewLoading({ a: READY, b: { status: 'error', message: 'x' } })).toBe(false);
    expect(anyTabPreviewLoading({ a: READY, b: { status: 'loading' } })).toBe(true);
  });
});

describe('tabPreviewsPending', () => {
  const logKey = previewKey(1, 'prog-1', 'Log', 'lift-records');
  const maxesKey = previewKey(1, 'prog-1', 'Maxes', 'training-maxes');
  const choices = { Log: 'lift-records', Maxes: 'training-maxes' } as const;

  // The usability test of #3417 caught "Import N tabs" on for a render between one preview
  // settling and the next starting, when nothing was loading yet.
  it('is pending while a checked tab has no preview yet, even with none loading', () => {
    expect(tabPreviewsPending(choices, { [logKey]: READY }, 1, 'prog-1')).toBe(true);
  });

  it('is pending while a preview loads', () => {
    expect(tabPreviewsPending(choices, { [logKey]: READY, [maxesKey]: { status: 'loading' } }, 1, 'prog-1')).toBe(true);
  });

  it('is settled once every checked tab has a ready or failed preview under its kind', () => {
    expect(tabPreviewsPending(choices, { [logKey]: READY, [maxesKey]: { status: 'error', message: 'x' } }, 1, 'prog-1')).toBe(false);
    expect(tabPreviewsPending({}, {}, 1, 'prog-1')).toBe(false);
  });

  it("counts a preview only under the tab's chosen kind, workbook and program", () => {
    const previews = { [logKey]: READY, [maxesKey]: READY };
    expect(tabPreviewsPending({ Log: 'training-maxes' }, previews, 1, 'prog-1')).toBe(true);
    expect(tabPreviewsPending(choices, previews, 2, 'prog-1')).toBe(true);
    expect(tabPreviewsPending(choices, previews, 1, 'prog-2')).toBe(true);
  });
});

describe('nextTabToPreview', () => {
  const tabs = [tab('Log', 'lift-records'), tab('Maxes', 'training-maxes')];
  const logKey = previewKey(1, 'prog-1', 'Log', 'lift-records');
  const maxesKey = previewKey(1, 'prog-1', 'Maxes', 'training-maxes');
  const choices = { Log: 'lift-records', Maxes: 'training-maxes' } as const;

  it('picks the first checked tab with no preview under its chosen kind', () => {
    expect(nextTabToPreview(tabs, choices, {}, 1, 'prog-1')).toEqual({ key: logKey, tab: tabs[0], kind: 'lift-records' });
    expect(nextTabToPreview(tabs, choices, { [logKey]: READY }, 1, 'prog-1')).toEqual({ key: maxesKey, tab: tabs[1], kind: 'training-maxes' });
  });

  it('waits while any preview is loading, so requests go one at a time', () => {
    expect(nextTabToPreview(tabs, choices, { [logKey]: { status: 'loading' } }, 1, 'prog-1')).toBeNull();
  });

  it('does not refetch a failed preview on its own', () => {
    expect(nextTabToPreview(tabs, { Log: 'lift-records' }, { [logKey]: { status: 'error', message: 'x' } }, 1, 'prog-1')).toBeNull();
  });

  it('is done once every checked tab has a preview', () => {
    expect(nextTabToPreview(tabs, choices, { [logKey]: READY, [maxesKey]: READY }, 1, 'prog-1')).toBeNull();
  });

  it('fetches afresh for another kind, workbook or program', () => {
    const previews = { [logKey]: READY };
    expect(nextTabToPreview(tabs, { Log: 'training-maxes' }, previews, 1, 'prog-1')?.kind).toBe('training-maxes');
    expect(nextTabToPreview(tabs, { Log: 'lift-records' }, previews, 2, 'prog-1')?.key).toBe(previewKey(2, 'prog-1', 'Log', 'lift-records'));
    expect(nextTabToPreview(tabs, { Log: 'lift-records' }, previews, 1, 'prog-2')?.key).toBe(previewKey(1, 'prog-2', 'Log', 'lift-records'));
  });

  it('stops at a choice whose tab is gone, as the apps always have', () => {
    expect(nextTabToPreview(tabs, { Gone: 'lift-records' }, {}, 1, 'prog-1')).toBeNull();
  });
});

describe('tabPreviewKeys', () => {
  it("lists the tab's key under every kind", () => {
    const keys = tabPreviewKeys(1, 'prog-1', 'Log');
    expect(keys).toHaveLength(ALL_IMPORT_KINDS.length);
    expect(keys).toContain(previewKey(1, 'prog-1', 'Log', 'lift-records'));
    expect(keys).toContain(previewKey(1, 'prog-1', 'Log', 'training-maxes'));
  });
});

describe('toggleTabChoice', () => {
  it('checks a tab under its initial kind, leaving the others', () => {
    const before = { Log: 'lift-records' } as const;
    const after = toggleTabChoice(before, tab('Maxes', 'training-maxes'), true, ['lift-records', 'training-maxes']);
    expect(after).toEqual({ Log: 'lift-records', Maxes: 'training-maxes' });
    expect(before).toEqual({ Log: 'lift-records' });
  });

  it('unchecks a tab', () => {
    expect(toggleTabChoice({ Log: 'lift-records', Maxes: 'training-maxes' }, tab('Log', 'lift-records'), false, ['lift-records'])).toEqual({
      Maxes: 'training-maxes',
    });
  });
});

describe('tabPreviewColumns', () => {
  it('counts matched columns and required fields no column matched', () => {
    const { matched, missing, summary } = tabPreviewColumns({
      columnMappings: [
        { sourceHeader: 'Lift', destinationField: 'lift', confidence: 1, required: true },
        { sourceHeader: 'Weight', destinationField: 'weight', confidence: 0.9, required: true },
        { sourceHeader: null, destinationField: 'date', confidence: 0, required: true },
        { sourceHeader: null, destinationField: 'notes', confidence: 0, required: false },
      ],
    } as Pick<ImportPreviewResponse, 'columnMappings'>);
    expect(matched.map((m) => m.sourceHeader)).toEqual(['Lift', 'Weight']);
    expect(missing.map((m) => m.destinationField)).toEqual(['date']);
    expect(summary).toBe('2 columns matched, 1 required missing');
  });

  it('says one column, and leaves out missing when none are', () => {
    expect(
      tabPreviewColumns({
        columnMappings: [{ sourceHeader: 'Lift', destinationField: 'lift', confidence: 1, required: true }],
      } as Pick<ImportPreviewResponse, 'columnMappings'>).summary,
    ).toBe('1 column matched');
    expect(tabPreviewColumns({ columnMappings: [] }).summary).toBe('0 columns matched');
  });
});
