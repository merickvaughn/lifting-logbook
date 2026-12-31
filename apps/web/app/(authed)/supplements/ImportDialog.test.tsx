import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@lifting-logbook/api-client';
import ImportDialog from './ImportDialog';
import { fetchSupplementSheet, importSupplements } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { fileImportBody, readSupplementFile } from '@lifting-logbook/core';
import type { SupplementItem } from '@lifting-logbook/types';

const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
jest.mock('@/lib/client-api', () => ({ fetchSupplementSheet: jest.fn(), importSupplements: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
jest.mock('@/lib/calendarDay', () => ({ localToday: () => '2026-11-22' }));
// The real reader and request builder, wrapped so a test can make one throw as a bug would.
jest.mock('@lifting-logbook/core', () => {
  const actual = jest.requireActual('@lifting-logbook/core');
  return {
    ...actual,
    readSupplementFile: jest.fn(actual.readSupplementFile),
    fileImportBody: jest.fn(actual.fileImportBody),
  };
});

const fetchSheet = fetchSupplementSheet as jest.Mock;
const doImport = importSupplements as jest.Mock;

const tab = (name: string, rows: string[][], over: Record<string, unknown> = {}) => ({
  name,
  rows,
  links: rows.map((r) => r.map(() => '')),
  skipReason: null,
  ...over,
});
const rows = [
  ['Compound', 'Amount', 'Timing', 'Purpose', 'Notes'],
  ['Beta-alanine', '3-6g', 'TID', 'fatigue', ''],
  ['Beta-alanine', '1.5g', 'bedtime', '', ''],
  ['Probiotic', '-', 'anytime', 'gut', ''],
  ['Nitrates', '???', '???', '', ''],
];
const SHEET = { tabs: [tab('Supplements', rows)] };
const LINK = 'https://docs.google.com/spreadsheets/d/abc/edit';

beforeEach(() => jest.clearAllMocks());

const DAY_TYPES = [
  { id: 'lift', name: 'Lift day' },
  { id: 'rest', name: 'Rest day' },
];

/** A stack item with only what the tests set; the rest blank. */
const stackItem = (over: Partial<SupplementItem> & { name: string }): SupplementItem => ({
  id: over.name.toLowerCase(),
  manufacturer: '',
  keyCompound: '',
  purpose: '',
  timing: '',
  shortNote: '',
  longNote: '',
  status: 'active',
  unverified: false,
  links: [],
  category: '',
  typicalRange: '',
  ingredients: [],
  doses: [],
  ...over,
});

/** Renders the dialog, on its first step (Where from?). */
function open(items: (Partial<SupplementItem> & { name: string })[] = []) {
  const user = userEvent.setup();
  const onCancel = jest.fn();
  const onDone = jest.fn();
  render(<ImportDialog stack={{ items: items.map(stackItem), dayTypes: DAY_TYPES }} onCancel={onCancel} onDone={onDone} />);
  return { user, onCancel, onDone };
}

/** Renders the dialog and picks Google Sheets. */
async function openSheets(items: (Partial<SupplementItem> & { name: string })[] = []) {
  const s = open(items);
  await s.user.click(screen.getByRole('button', { name: 'From Google Sheets' }));
  return s;
}

async function toTabs(items: (Partial<SupplementItem> & { name: string })[] = []) {
  const s = await openSheets(items);
  await s.user.click(screen.getByLabelText('Google Sheets link'));
  await s.user.paste(LINK);
  await s.user.click(screen.getByRole('button', { name: 'Read sheet' }));
  await screen.findByRole('heading', { name: 'Pick a tab' });
  return s;
}

async function toReview(items: (Partial<SupplementItem> & { name: string })[] = []) {
  const s = await toTabs(items);
  await s.user.click(screen.getByRole('button', { name: 'Supplements' }));
  return s;
}

/** The body of the first import request. */
const imported = () => doImport.mock.calls[0]?.[0];

describe('ImportDialog', () => {
  it('moves focus to each step’s heading, and Back keeps the link', async () => {
    fetchSheet.mockResolvedValue(SHEET);
    const { user } = await toTabs();
    expect(screen.getByRole('heading', { name: 'Pick a tab' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Supplements' }));
    expect(screen.getByRole('heading', { name: 'Review rows' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'Pick a tab' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'Paste a link' })).toHaveFocus();
    expect(screen.getByLabelText('Google Sheets link')).toHaveValue(LINK);
  });

  it('lists each tab with its importable rows, and a tab it can’t import with the reason', async () => {
    fetchSheet.mockResolvedValue({
      tabs: [
        tab('Supplements', rows),
        tab('One', [['Compound'], ['Iron']]),
        tab('BIG', [], { links: [], skipReason: 'More than 500 rows, the per-import limit.' }),
      ],
    });
    await toTabs();
    const list = screen.getByRole('list');
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Supplements 4 rows',
      'One 1 row',
      'BIG Not importable: More than 500 rows, the per-import limit.',
    ]);
    expect(within(list).queryByRole('button', { name: 'BIG' })).toBeNull();
  });

  it('says a sheet with no tabs with rows has none, without reporting an error', async () => {
    fetchSheet.mockResolvedValue({ tabs: [] });
    await toTabs();
    expect(screen.getByText('That sheet has no tabs with rows.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(logClientError).not.toHaveBeenCalled();
  });

  it('says so when a tab has no Compound column, and stays on the tab step', async () => {
    fetchSheet.mockResolvedValue({ tabs: [tab('Notes', [['Date', 'Text'], ['1/1', 'hi']]), tab('Supplements', rows)] });
    const { user } = await toTabs();
    await user.click(screen.getByRole('button', { name: 'Notes' }));
    expect(screen.getByRole('alert')).toHaveTextContent('“Notes” has no Compound column with rows. Pick another tab.');
    expect(screen.getByRole('heading', { name: 'Pick a tab' })).toBeInTheDocument();
    expect(logClientError).not.toHaveBeenCalled();
  });

  it('numbers rows as the sheet does, starts a name-only row as pending, and flags the duplicate', async () => {
    fetchSheet.mockResolvedValue(SHEET);
    await toReview();
    expect(screen.getByText('Row 5')).toBeInTheDocument();
    expect(screen.getByLabelText('Nitrates (row 5)')).toHaveValue('pending');
    expect(screen.getByLabelText('Probiotic (row 4)')).toHaveValue('active');
    const dup = screen.getByLabelText('Beta-alanine (row 3)');
    expect(dup).toHaveAccessibleDescription(
      '1.5g · bedtime Same supplement as Beta-alanine (row 2). Merge it into that row, or keep both.',
    );
    expect(screen.getByLabelText('Beta-alanine (row 2)')).toHaveAccessibleDescription('3-6g · TID');
  });

  it('flags a row already in the stack and starts it as Skip', async () => {
    fetchSheet.mockResolvedValue(SHEET);
    await toReview([{ name: 'Probiotic' }]);
    const probiotic = screen.getByLabelText('Probiotic (row 4)');
    expect(probiotic).toHaveValue('skip');
    expect(probiotic).toHaveAccessibleDescription('anytime Already in your stack.');
  });

  it('imports the reviewed rows once: a skipped row left out, the duplicate merged, a row made pending', async () => {
    fetchSheet.mockResolvedValue(SHEET);
    doImport.mockResolvedValue({});
    const { user, onDone } = await toReview();
    await user.selectOptions(screen.getByLabelText('Beta-alanine (row 3)'), 'merge');
    await user.selectOptions(screen.getByLabelText('Probiotic (row 4)'), 'skip');
    await user.selectOptions(screen.getByLabelText('Beta-alanine (row 2)'), 'pending');
    await user.click(screen.getByRole('button', { name: 'Import 2 items' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(2));
    expect(doImport).toHaveBeenCalledTimes(1);
    const [, today] = doImport.mock.calls[0];
    expect(today).toBe('2026-11-22');
    expect(imported().source).toBe('Supplements');
    expect(imported().skipped).toBe(1);
    expect(imported().rows.map((r: { name: string; status: string }) => [r.name, r.status])).toEqual([
      ['Beta-alanine', 'pending'],
      ['Nitrates', 'pending'],
    ]);
    // The first row's amount has no dose to hold it, so it stays in the timing text.
    expect(imported().rows[0]).toMatchObject({ timing: '3-6g TID; bedtime', doses: [{ slot: 'pm', amount: '1.5g' }] });
    expect(refresh).toHaveBeenCalled();
  });

  it('keeps both duplicates as separate items', async () => {
    fetchSheet.mockResolvedValue(SHEET);
    doImport.mockResolvedValue({});
    const { user } = await toReview();
    await user.click(screen.getByRole('button', { name: 'Import 4 items' }));
    await waitFor(() => expect(doImport).toHaveBeenCalledTimes(1));
    expect(imported().rows.map((r: { name: string }) => r.name)).toEqual(['Beta-alanine', 'Beta-alanine', 'Probiotic', 'Nitrates']);
  });

  it('won’t merge into a skipped row, and a row merging into one that becomes skipped goes back to Active', async () => {
    fetchSheet.mockResolvedValue(SHEET);
    const { user } = await toReview();
    const first = screen.getByLabelText('Beta-alanine (row 2)');
    const dup = screen.getByLabelText('Beta-alanine (row 3)');
    await user.selectOptions(dup, 'merge');
    await user.selectOptions(first, 'skip');
    expect(dup).toHaveValue('active');
    expect(within(dup).getByRole('option', { name: 'Merge into row 2' })).toBeDisabled();
    expect(dup).toHaveAccessibleDescription(
      '1.5g · bedtime Same supplement as Beta-alanine (row 2). Row 2 is skipped, so this row can’t be merged into it.',
    );
  });

  it('reports a failed read with a fixed sentence, adding the API’s reason for a 4xx', async () => {
    fetchSheet.mockRejectedValue(new ApiClientError('That sheet is not shared.', 422));
    const { user } = await openSheets();
    await user.click(screen.getByLabelText('Google Sheets link'));
    await user.paste(LINK);
    await user.click(screen.getByRole('button', { name: 'Read sheet' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Couldn’t read that sheet. Check the link and that it’s shared. That sheet is not shared.',
    );
    expect(logClientError).toHaveBeenCalledWith('supplements.importFetch', expect.any(ApiClientError), {});
  });

  it('leaves out the API’s message for a 5xx or a network error', async () => {
    fetchSheet.mockRejectedValue(new ApiClientError('API 502 Bad Gateway for /supplements/import/google-sheet', 502));
    const { user } = await openSheets();
    await user.click(screen.getByLabelText('Google Sheets link'));
    await user.paste(LINK);
    await user.click(screen.getByRole('button', { name: 'Read sheet' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Couldn’t read that sheet\. Check the link and that it’s shared\.$/);
  });

  it('says to check the stack when the import gets no answer, and reports the counts', async () => {
    fetchSheet.mockResolvedValue(SHEET);
    doImport.mockRejectedValue(new Error('boom'));
    const { user, onDone } = await toReview();
    await user.click(screen.getByRole('button', { name: 'Import 4 items' }));
    // A lost answer may hide a save that went through, so it doesn't say nothing was saved (#3307).
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^Couldn’t tell whether the import saved: no answer came back\. Check your supplements before importing again\.$/,
    );
    expect(logClientError).toHaveBeenCalledWith('supplements.import', expect.any(Error), { rows: 4, imported: 4 });
    // The page reads the stack again, so a save that went through shows, and Import stays off.
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Import 4 items' })).toBeDisabled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('calls onCancel when closed with ×', async () => {
    const { user, onCancel } = open();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe('ImportDialog from a CSV file or pasted copy (#2216)', () => {
  const CSV = [
    'Product,Manufacturer,Dosage,Status',
    'Zinc,Thorne,Night 15 mg,Pending',
    'Glycine,NOW,Morning 3 g; With lunch 1 g,',
    'Magnesium,,Pre-workout 200 mg (Leg day),Active',
    '',
  ].join('\r\n');

  async function toFile(items: (Partial<SupplementItem> & { name: string })[] = []) {
    const s = open(items);
    await s.user.click(screen.getByRole('button', { name: 'From a CSV file or pasted copy' }));
    return s;
  }

  async function pasteAndRead(text: string, items: (Partial<SupplementItem> & { name: string })[] = []) {
    const s = await toFile(items);
    await s.user.click(screen.getByLabelText(/^Or paste/));
    await s.user.paste(text);
    await s.user.click(screen.getByRole('button', { name: 'Read pasted copy' }));
    return s;
  }

  it('offers both sources first, and focuses each step’s heading', async () => {
    const { user } = await toFile();
    expect(screen.getByRole('heading', { name: 'Choose a file or paste' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'Where from?' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'From Google Sheets' })).toBeInTheDocument();
  });

  it('starts a row naming an item on Update (with Add as new and Skip), and others on the file’s Status', async () => {
    await pasteAndRead(CSV, [{ name: 'Glycine', id: 'g1' }]);
    expect(screen.getByRole('heading', { name: 'Review rows' })).toHaveFocus();
    expect(screen.getByText(/From the pasted copy, with Product, Manufacturer, Dosage, Status\./)).toBeInTheDocument();
    const glycine = screen.getByLabelText('Glycine (line 3)');
    expect(glycine).toHaveValue('update');
    expect(within(glycine).getAllByRole('option').map((o) => o.textContent)).toEqual(['Update', 'Add as new', 'Skip']);
    const zinc = screen.getByLabelText('Zinc (line 2)');
    expect(zinc).toHaveValue('pending');
    expect(within(zinc).getAllByRole('option').map((o) => o.textContent)).toEqual(['Active', 'Pending', 'Skip']);
    expect(screen.getByLabelText('Magnesium (line 4)')).toHaveValue('active');
    // Each row shows what it will set besides the dosage.
    expect(zinc).toHaveAccessibleDescription('Night 15 mg Thorne New: not in your stack.');
  });

  it('shows what couldn’t be read on its row: an unknown slot and an unknown day type', async () => {
    await pasteAndRead(CSV, [{ name: 'Glycine' }]);
    expect(screen.getByLabelText('Glycine (line 3)')).toHaveAccessibleDescription(
      expect.stringContaining('“With lunch 1 g” doesn’t start with a timing slot'),
    );
    expect(screen.getByLabelText('Magnesium (line 4)')).toHaveAccessibleDescription(
      expect.stringContaining('Day type “Leg day” isn’t one of your day types'),
    );
  });

  it('imports new rows and updates in one request, each update only the file’s columns', async () => {
    doImport.mockResolvedValue({});
    const { user, onDone } = await pasteAndRead(CSV, [{ name: 'Glycine', id: 'g1', shortNote: 'keep' }]);
    await user.selectOptions(screen.getByLabelText('Magnesium (line 4)'), 'skip');
    await user.click(screen.getByRole('button', { name: 'Import 2 rows' }));
    // One added, one updated, so the page can say which.
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(1, 1));
    expect(doImport).toHaveBeenCalledTimes(1);
    expect(imported()).toEqual({
      source: 'the pasted copy',
      skipped: 1,
      updates: [{ itemId: 'g1', manufacturer: 'NOW', doses: [{ slot: 'am', amount: '3 g', servings: 1, dayTypes: [] }] }],
      rows: [expect.objectContaining({ name: 'Zinc', manufacturer: 'Thorne', status: 'pending', doses: [{ slot: 'pm', amount: '15 mg', servings: 1, dayTypes: [] }] })],
    });
    expect(refresh).toHaveBeenCalled();
  });

  it('adds a matched row as new when asked, with the file’s status', async () => {
    doImport.mockResolvedValue({});
    const { user } = await pasteAndRead('Product,Status\nGlycine,Pending\n', [{ name: 'Glycine' }]);
    await user.selectOptions(screen.getByLabelText('Glycine (line 2)'), 'add');
    expect(screen.getByLabelText('Glycine (line 2)')).toHaveValue('add');
    await user.click(screen.getByRole('button', { name: 'Import 1 row' }));
    await waitFor(() => expect(doImport).toHaveBeenCalledTimes(1));
    expect(imported().updates).toEqual([]);
    expect(imported().rows).toEqual([expect.objectContaining({ name: 'Glycine', status: 'pending' })]);
  });

  it('reads a copy for a spreadsheet, which is tab-separated', async () => {
    await pasteAndRead('Product\tManufacturer\nZinc\tThorne');
    expect(screen.getByLabelText('Zinc (line 2)')).toHaveValue('active');
  });

  it('reads a chosen file by its name, and says why a file without a Product column can’t be read', async () => {
    const { user } = await toFile();
    await user.upload(screen.getByLabelText('CSV file'), new File(['Name,Dose\nZinc,15 mg\n'], 'list.csv', { type: 'text/csv' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The first row has no Product column.');
    await user.upload(screen.getByLabelText('CSV file'), new File(['\u{FEFF}Product\r\nZinc\r\n'], 'supplements.csv', { type: 'text/csv' }));
    expect(await screen.findByText(/From supplements\.csv, with Product\./)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('reads a short row, as a hand-edited copy can have, leaving its missing columns as they are', async () => {
    doImport.mockResolvedValue({});
    const { user } = await pasteAndRead('Product\tManufacturer\tShort note\nZinc\tThorne\tWith dinner\nGlycine\tNOW\n', [
      { name: 'Glycine', id: 'g1', shortNote: 'keep' },
    ]);
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Import 2 rows' }));
    await waitFor(() => expect(doImport).toHaveBeenCalledTimes(1));
    expect(imported().updates).toEqual([{ itemId: 'g1', manufacturer: 'NOW' }]);
  });

  it('says why text that isn’t valid CSV can’t be read, and stays on the step', async () => {
    await pasteAndRead('Product,Manufacturer\nZinc,"Thorne\n');
    expect(screen.getByRole('alert')).toHaveTextContent(/^Couldn’t read the pasted copy\. The file isn't valid CSV/);
    expect(screen.getByRole('heading', { name: 'Choose a file or paste' })).toBeInTheDocument();
    expect(logClientError).not.toHaveBeenCalled();
  });

  it('reports a reader failure that isn’t the file’s fault, and says it couldn’t read it', async () => {
    const bug = new Error('reader bug');
    jest.mocked(readSupplementFile).mockImplementationOnce(() => {
      throw bug;
    });
    await pasteAndRead('Product\nZinc\n', [{ name: 'Zinc' }]);
    expect(screen.getByRole('alert')).toHaveTextContent(/^Couldn’t read the pasted copy\.$/);
    expect(logClientError).toHaveBeenCalledWith('supplements.importReadText', bug, { length: 'Product\nZinc\n'.length });
  });

  it('reports a failure building the request, and sends nothing', async () => {
    const bug = new Error('fileImportBody: 2 decisions for 3 rows');
    jest.mocked(fileImportBody).mockImplementationOnce(() => {
      throw bug;
    });
    const { user, onDone } = await pasteAndRead(CSV, [{ name: 'Glycine' }]);
    await user.click(screen.getByRole('button', { name: 'Import 3 rows' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Couldn’t import\. Nothing was saved\.$/);
    expect(logClientError).toHaveBeenCalledWith('supplements.importFile', bug, { rows: 3, decisions: 3, updates: 1 });
    expect(doImport).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('won’t import two kept rows for one product, and names their lines', async () => {
    const { user } = await pasteAndRead('Product,Short note\nGlycine,a\nGlycine,b\n', [{ name: 'Glycine', id: 'g1' }]);
    // The repeat starts on Skip, so the import is allowed; each row says what it would change.
    expect(screen.getByRole('button', { name: 'Import 1 row' })).toBeEnabled();
    expect(screen.getByText('In your stack as Glycine. Updating changes its Short note. Line 2 names the same product.')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Glycine (line 3)'), 'update');
    expect(screen.getByRole('status')).toHaveTextContent('Lines 2 and 3 name the same product. Set all but one of them to Skip.');
    expect(screen.getByRole('button', { name: 'Import 2 rows' })).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Glycine (line 2)'), 'skip');
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(screen.getByRole('button', { name: 'Import 1 row' })).toBeEnabled();
  });

  it('says when a row changes nothing on its item, and doesn’t count it', async () => {
    await pasteAndRead('Product,Manufacturer\nGlycine,NOW\n', [{ name: 'Glycine', id: 'g1', manufacturer: 'NOW' }]);
    expect(screen.getByText('In your stack as Glycine. The file changes nothing on it.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nothing to import' })).toBeDisabled();
  });

  it('says nothing was saved when the API refuses the import, with its reason', async () => {
    doImport.mockRejectedValue(new ApiClientError('Too many rows.', 400));
    const { user, onDone } = await pasteAndRead(CSV, [{ name: 'Glycine' }]);
    await user.click(screen.getByRole('button', { name: 'Import 3 rows' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Couldn’t import\. Nothing was saved\. Too many rows\.$/);
    expect(logClientError).toHaveBeenCalledWith('supplements.importFile', expect.any(Error), { rows: 3, decisions: 3, updates: 1 });
    // Refused, so nothing changed: no reload, and Import can be tried again once fixed.
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Import 3 rows' })).toBeEnabled();
    expect(onDone).not.toHaveBeenCalled();
  });
});
