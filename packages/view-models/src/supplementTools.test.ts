import { DEFAULT_EXPORT_COLUMNS, SUPPLEMENT_EXPORT_COLUMNS, supplementExportRows, toCsv, toTsv } from '@lifting-logbook/core';
import { parseCsvText } from '@lifting-logbook/core/csv';
import { daySaveFailure, daySettingsBody, daySettingsProblem, typedClockTime } from './supplementDays';
import { exportCsvText, exportFileName, storedExportColumns, unfilledNote } from './supplementExport';
import {
  DelimitedTextError,
  decideSheetRow,
  fileChoiceOf,
  fileDecisionOf,
  importMayHaveSaved,
  importSaveFailure,
  isTabSeparated,
  ITEM_GONE,
  parseDelimitedText,
} from './supplementImport';
import { item, STACK } from './supplementsTestStack.test-support';
import { refusalMessage } from './writeFailure';

// spec: requirement-298
describe('Edit days (#3307)', () => {
  const row = (name: string, sessionTime = '') => ({ id: name || 'x', name, sessionTime });

  it('takes a time typed with one hour digit, as the API wants it', () => {
    expect(typedClockTime(' 7:30 ')).toBe('07:30');
    expect(typedClockTime('17:30')).toBe('17:30');
    expect(typedClockTime('7.30')).toBe('7.30');
  });

  it('checks names first, then times, then the cutoff', () => {
    expect(daySettingsProblem([row(' ')], '')).toBe('Every day type needs a name.');
    expect(daySettingsProblem([row('Gym', '25:00')], '14:00')).toBe(
      'The session time for Gym isn’t a 24-hour time like 07:30. Leave it empty for a day without a session.',
    );
    expect(daySettingsProblem([row('Gym', '7:30')], '')).toBe('Set a caffeine cutoff time.');
    expect(daySettingsProblem([row('Gym')], '2pm')).toBe('The caffeine cutoff isn’t a 24-hour time like 14:00.');
    expect(daySettingsProblem([row('Gym', '7:30'), row('Rest')], '14:00')).toBeUndefined();
  });

  it('sends trimmed names, padded times, and no time for a day without a session', () => {
    expect(daySettingsBody([row(' Gym ', '7:30'), row('Rest')], '9:00')).toEqual({
      dayTypes: [
        { id: ' Gym ', name: 'Gym', sessionTime: '07:30' },
        { id: 'Rest', name: 'Rest' },
      ],
      caffeineCutoff: '09:00',
    });
  });

  it('shows the API’s reason for a refusal, else that nothing typed was lost', () => {
    expect(daySaveFailure(Object.assign(new Error('Gym still has workout doses.'), { status: 400 }))).toBe('Gym still has workout doses.');
    // Any refusal (a 4xx) says why; a server error's text isn't written for the lifter.
    expect(daySaveFailure(Object.assign(new Error('Day type not found.'), { status: 404 }))).toBe('Day type not found.');
    expect(daySaveFailure(Object.assign(new Error('Internal server error'), { status: 500 }))).toBe(
      'Couldn’t save the day types. What you entered is still here; try again.',
    );
    expect(daySaveFailure(new Error('Network request failed'))).toBe(
      'Couldn’t save the day types. What you entered is still here; try again.',
    );
  });
});

describe('Export (#3307)', () => {
  it('starts from the minimum set when nothing is stored or what’s stored isn’t JSON', () => {
    expect(storedExportColumns(null)).toEqual(DEFAULT_EXPORT_COLUMNS);
    expect(storedExportColumns('{')).toEqual(DEFAULT_EXPORT_COLUMNS);
    expect(storedExportColumns('["purpose","product","gone"]')).toEqual(['product', 'purpose']);
  });

  it('writes the CSV with a byte-order mark, under the day’s name', () => {
    const text = exportCsvText(STACK, SUPPLEMENT_EXPORT_COLUMNS);
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text.slice(1)).toBe(toCsv(supplementExportRows(STACK, SUPPLEMENT_EXPORT_COLUMNS)));
    expect(exportFileName('2026-12-30')).toBe('supplements-2026-12-30.csv');
  });

  it('names the buttons it’s given in the unfilled note', () => {
    expect(unfilledNote(['Manufacturer'], 'Share as text', 'the CSV file')).toBe(
      'No item has Manufacturer filled in. Share as text leaves it out; the CSV file keep it as an empty column.',
    );
  });
});

describe('Import (#3307)', () => {
  it('says to check the stack only when the request may have reached the API', () => {
    const lost = new Error('Network request failed');
    const refused = Object.assign(new Error('Too many rows.'), { status: 400 });
    expect(importSaveFailure(lost, false, false)).toBe('Couldn’t import. Nothing was saved.');
    expect(importSaveFailure(refused, true, false)).toBe('Couldn’t import. Nothing was saved. Too many rows.');
    // The API names a gone item only by id: the lifter gets what happened and what to do instead.
    const gone = Object.assign(new Error('No supplement item eeed6592'), { status: 404 });
    expect(importSaveFailure(gone, true, true)).toBe(ITEM_GONE);
    expect(importSaveFailure(gone, true, true)).not.toContain('eeed6592');
    expect(importMayHaveSaved(gone, true)).toBe(false);
    // A 404 on an import that updates nothing (a sheet, or a wrong address) isn't a gone item.
    expect(importSaveFailure(gone, true, false)).toBe('Couldn’t import. Nothing was saved. No supplement item eeed6592');
    // A refusal with no message still saved nothing, so it doesn't say to check or keep Import off.
    const bare404 = Object.assign(new Error(''), { status: 404 });
    expect(importMayHaveSaved(bare404, true)).toBe(false);
    expect(importSaveFailure(bare404, true, true)).toBe(ITEM_GONE);
    expect(importSaveFailure(Object.assign(new Error(''), { status: 400 }), true, false)).toBe('Couldn’t import. Nothing was saved.');
    expect(importSaveFailure(lost, true, false)).toBe(
      'Couldn’t tell whether the import saved: no answer came back. Check your supplements before importing again.',
    );
    // Only a request sent and not refused may have saved, so only it reloads the list and keeps Import off.
    expect(importMayHaveSaved(lost, true)).toBe(true);
    expect(importMayHaveSaved(Object.assign(new Error('Bad gateway'), { status: 502 }), true)).toBe(true);
    expect(importMayHaveSaved(refused, true)).toBe(false);
    expect(importMayHaveSaved(lost, false)).toBe(false);
  });

  it('reads only a 4xx with a message as a refusal', () => {
    expect(refusalMessage(Object.assign(new Error('Too many rows.'), { status: 422 }))).toBe('Too many rows.');
    expect(refusalMessage(Object.assign(new Error(''), { status: 400 }))).toBeUndefined();
    expect(refusalMessage(Object.assign(new Error('Bad gateway'), { status: 502 }))).toBeUndefined();
    expect(refusalMessage({ status: 400, message: 'not an Error' })).toBeUndefined();
  });

  it('sends a row merging into one now skipped back to Active', () => {
    const rows = [{ duplicateOf: undefined }, { duplicateOf: 0 }] as unknown as Parameters<typeof decideSheetRow>[1];
    expect(decideSheetRow(['active', 'merge'], rows, 0, 'skip')).toEqual(['skip', 'active']);
  });

  it('shows Add as new for a matched row added, and takes the file’s status for it', () => {
    const matched = { match: { id: 'g', name: 'Glycine' }, status: 'pending' } as unknown as Parameters<typeof fileChoiceOf>[0];
    expect(fileChoiceOf(matched, 'pending')).toBe('add');
    expect(fileChoiceOf(matched, 'update')).toBe('update');
    expect(fileDecisionOf(matched, 'add')).toBe('pending');
  });

  describe('reading CSV', () => {
    // The reader against csv-parse, which the web used before it, on what the export writes and what
    // a hand edit or a spreadsheet copy can hold, so a file reads as it always has.
    const stack = { ...STACK, items: [...STACK.items, item('q', 'Quote "test", with comma', { shortNote: 'line one\nline two' })] };
    const exported = supplementExportRows(stack, SUPPLEMENT_EXPORT_COLUMNS);
    const corpus: [string, string][] = [
      ['the export’s CSV', exportCsvText(stack, SUPPLEMENT_EXPORT_COLUMNS)],
      ['a spreadsheet copy', toTsv(exported)],
      ['short and long rows, blank lines, CR line ends', 'Product,Purpose\r\n\r\nGlycine\r\nZinc,Sleep,extra\r\n'],
      ['an empty quoted field', 'Product,Purpose\n"",x\n"Zinc",""\n'],
      ['no final line end', 'Product\nZinc'],
    ];
    it.each(corpus)('reads %s as csv-parse does', (_, text) => {
      const web = parseCsvText(text, { bom: true, relaxColumnCount: true, ...(isTabSeparated(text) ? { delimiter: '\t' } : {}) });
      expect(parseDelimitedText(text)).toEqual(web);
    });

    it('ends a row at every line end, where csv-parse keeps to the first kind it sees', () => {
      // A hand-edited export can mix line ends; read the way it looks, it keeps its three rows.
      expect(parseDelimitedText('Product\r\nZinc\nGlycine\rMagnesium\r\n')).toEqual([['Product'], ['Zinc'], ['Glycine'], ['Magnesium']]);
    });

    it('takes a tab on the first line as a spreadsheet copy, and a comma file otherwise', () => {
      expect(isTabSeparated('Product\tPurpose\nZinc,Sleep')).toBe(true);
      expect(isTabSeparated('Product,Purpose\nZinc\tSleep')).toBe(false);
    });

    it.each([
      ['a quote left open', 'Product\n"Zinc\n', /quote opened on line 2 isn't closed/],
      ['a quote in a field', 'Product\nZi"nc\n', /line 2 has a quote in the middle of a field/],
      ['text after a closing quote', 'Product\n"Zinc"x\n', /line 2 has text after a closing quote/],
    ])('refuses %s, as csv-parse does', (_, text, message) => {
      expect(() => parseCsvText(text, { bom: true, relaxColumnCount: true })).toThrow();
      expect(() => parseDelimitedText(text)).toThrow(DelimitedTextError);
      expect(() => parseDelimitedText(text)).toThrow(message);
    });
  });
});
