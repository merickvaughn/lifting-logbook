import { DEFAULT_EXPORT_COLUMNS, localToday } from '@lifting-logbook/core';
import { exportCsvText, type Stack } from '@lifting-logbook/view-models/supplements';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, Share } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import SupplementsScreen from './app/(authed)/supplements';
import EditDaysScreen from './app/(authed)/supplements/days';
import ExportScreen, { CANT_SHARE_FILES } from './app/(authed)/supplements/export';
import ImportScreen from './app/(authed)/supplements/import';
import RootLayout from './app/_layout';
import { item, STACK } from '../../packages/view-models/src/supplementsTestStack.test-support';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'new-day-id' }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }));
/** What each file holds, by its URI: files the app wrote, and files a test puts there to pick. */
const mockFiles = new Map<string, string>();
/** The files read into memory, by URI. */
const mockTextReads: string[] = [];
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache', document: 'file:///document' },
  File: jest.fn().mockImplementation((dir: string, name?: string) => {
    const uri = name === undefined ? dir : `${dir}/${name}`;
    return {
      uri,
      get exists() {
        return mockFiles.has(uri);
      },
      get size() {
        return mockFiles.get(uri)?.length ?? 0;
      },
      create: () => mockFiles.set(uri, ''),
      delete: () => mockFiles.delete(uri),
      write: (content: string) => mockFiles.set(uri, content),
      text: () => {
        mockTextReads.push(uri);
        const content = mockFiles.get(uri);
        return content === undefined ? Promise.reject(new Error(`No file at ${uri}`)) : Promise.resolve(content);
      },
    };
  }),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/supplements': SupplementsScreen,
  '(authed)/supplements/days': EditDaysScreen,
  '(authed)/supplements/export': ExportScreen,
  '(authed)/supplements/import': ImportScreen,
};

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const realFetch = global.fetch;

type Call = { method: string; path: string; body: unknown };
let stack: Stack;
let calls: Call[];
/** A write path's answer, when not the stack: an error status and message. */
let failWith: { status: number; message: string } | undefined;
let sheet: unknown;
let sheetRefusal: string | undefined;
/** While set, a write waits for it before answering, so a test can act mid-write. */
let holdWrites: Promise<void> | undefined;

const writes = () => calls.filter((c) => c.method !== 'GET' && !c.path.includes('google-sheet'));
const reads = () => calls.filter((c) => c.method === 'GET' && /\/supplements$/.test(c.path)).length;

beforeEach(() => {
  jest.clearAllMocks();
  resetClerk();
  stack = STACK;
  calls = [];
  failWith = undefined;
  sheet = { tabs: [] };
  sheetRefusal = undefined;
  holdWrites = undefined;
  mockFiles.clear();
  mockTextReads.length = 0;
  jest.mocked(Sharing.isAvailableAsync).mockResolvedValue(true);
  jest.mocked(Sharing.shareAsync).mockResolvedValue(undefined);
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input).replace('/v1/', '/'));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: url.pathname + url.search, body });
    if (method === 'GET') return json(stack);
    if (url.pathname.endsWith('/google-sheet')) return sheetRefusal ? json({ code: 'bad-request', message: sheetRefusal }, 422) : json(sheet);
    if (holdWrites) await holdWrites;
    if (failWith) return json({ code: 'bad-request', message: failWith.message }, failWith.status);
    return json(stack);
  }) as typeof fetch;
});

afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function open(button: string, screenId: string) {
  renderRouter(ROUTES, { initialUrl: '/supplements' });
  fireEvent.press(await screen.findByRole('button', { name: button }));
  expect(await screen.findByTestId(screenId)).toBeTruthy();
}

const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

// spec: requirement-298
describe('Edit days on the phone (#3307)', () => {
  const openDays = async () => {
    await open('Edit days', 'supplement-days-screen');
    await screen.findByLabelText('Name of day type 1');
  };

  it('adds, renames and removes day types, sets times, and saves them in one request', async () => {
    await openDays();
    expect(screen.getByLabelText('Name of day type 1').props.value).toBe('Lift day');
    expect(screen.getByLabelText('Session time for Lift day, 24-hour, like 07:30').props.value).toBe('16:30');
    fireEvent.changeText(screen.getByLabelText('Name of day type 1'), 'Gym day');
    press('Remove Rest day');
    press('+ Add day type');
    expect(screen.getByLabelText('Name of day type 2').props.value).toBe('New day');
    fireEvent.changeText(screen.getByLabelText('Name of day type 2'), 'Match day');
    fireEvent.changeText(screen.getByLabelText('Session time for Match day, 24-hour, like 07:30'), '9:15');
    fireEvent.changeText(screen.getByLabelText('Caffeine cutoff, 24-hour, like 14:00'), '14:00');
    press('Save');
    expect(await screen.findByTestId('supplements-done')).toHaveTextContent('Saved day types.');
    expect(writes()).toEqual([
      {
        method: 'PUT',
        path: `/supplements/settings?today=${localToday()}`,
        body: {
          dayTypes: [
            { id: 'lift', name: 'Gym day', sessionTime: '16:30' },
            { id: 'new-day-id', name: 'Match day', sessionTime: '09:15' },
          ],
          caffeineCutoff: '14:00',
        },
      },
    ]);
  });

  it('checks names and times before sending, as the web does', async () => {
    await openDays();
    fireEvent.changeText(screen.getByLabelText('Name of day type 2'), ' ');
    press('Save');
    expect(screen.getByRole('alert')).toHaveTextContent('Every day type needs a name.');
    fireEvent.changeText(screen.getByLabelText('Name of day type 2'), 'Rest day');
    fireEvent.changeText(screen.getByLabelText('Session time for Lift day, 24-hour, like 07:30'), '4:30pm');
    press('Save');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The session time for Lift day isn’t a 24-hour time like 07:30. Leave it empty for a day without a session.',
    );
    fireEvent.changeText(screen.getByLabelText('Session time for Lift day, 24-hour, like 07:30'), '');
    fireEvent.changeText(screen.getByLabelText('Caffeine cutoff, 24-hour, like 14:00'), '');
    press('Save');
    expect(screen.getByRole('alert')).toHaveTextContent('Set a caffeine cutoff time.');
    expect(writes()).toEqual([]);
  });

  it('sends one save for a double tap', async () => {
    await openDays();
    const save = screen.getByRole('button', { name: 'Save' });
    act(() => {
      fireEvent.press(save);
      fireEvent.press(save);
    });
    expect(await screen.findByTestId('supplements-done')).toBeTruthy();
    expect(writes()).toHaveLength(1);
  });

  it('shows the API’s reason for a refusal and keeps what was typed', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    failWith = { status: 400, message: 'Lift day still has workout doses.' };
    await openDays();
    const before = reads();
    press('Remove Lift day');
    press('Save');
    expect(await screen.findByRole('alert')).toHaveTextContent('Lift day still has workout doses.');
    // Refused, so nothing changed: the list doesn't read the stack again.
    expect(reads()).toBe(before);
    expect(screen.queryByLabelText('Name of day type 2')).toBeNull();
    expect(screen.getByLabelText('Name of day type 1').props.value).toBe('Rest day');
  });

  it('keeps the form after a lost answer, and the list reads the stack again', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    failWith = { status: 500, message: 'x' };
    await openDays();
    const before = reads();
    press('Save');
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save the day types. What you entered is still here; try again.');
    // The list under this screen reads again, in case the save reached the API.
    await waitFor(() => expect(reads()).toBe(before + 1));
    expect(screen.getByTestId('supplement-days-screen')).toBeTruthy();
  });

  it('asks to wait when Back is pressed during a save, then goes back once it saves', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    let answer = () => {};
    holdWrites = new Promise((resolve) => {
      answer = resolve;
    });
    await openDays();
    press('Save');
    await waitFor(() => expect(writes()).toHaveLength(1));
    act(() => router.back());
    // Leaving now would hide a failure, so the screen stays.
    expect(alert).toHaveBeenCalledWith('Wait a moment', expect.stringContaining('still saving'), [{ text: 'Wait', style: 'cancel' }]);
    expect(screen.getByTestId('supplement-days-screen')).toBeTruthy();
    await act(async () => answer());
    expect(await screen.findByTestId('supplements-done')).toHaveTextContent('Saved day types.');
    expect(screen.queryByTestId('supplement-days-screen')).toBeNull();
  });
});

// spec: requirement-298
describe('Export on the phone (#3307)', () => {
  const openExport = async () => {
    await open('Export', 'supplement-export-screen');
    await screen.findByRole('button', { name: 'Share CSV file' });
  };
  const csvUri = () => `file:///cache/supplements-${localToday()}.csv`;

  it('hands the web’s CSV file to the share sheet', async () => {
    await openExport();
    press('Share CSV file');
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledWith(csvUri(), { mimeType: 'text/csv', dialogTitle: 'Export your supplements' }));
    // The usual 8 columns, as the web's Download CSV writes them, byte-order mark first.
    expect(mockFiles.get(csvUri())).toBe(exportCsvText(STACK, DEFAULT_EXPORT_COLUMNS));
    expect(mockFiles.get(csvUri())?.charCodeAt(0)).toBe(0xfeff);
  });

  it('opens one share sheet for a double tap, with the buttons off until it closes', async () => {
    let close = () => {};
    jest.mocked(Sharing.shareAsync).mockReturnValue(
      new Promise((resolve) => {
        close = () => resolve(undefined);
      }),
    );
    await openExport();
    const share = screen.getByRole('button', { name: 'Share CSV file' });
    act(() => {
      fireEvent.press(share);
      fireEvent.press(share);
    });
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'Share as text' })).toBeDisabled();
    await act(async () => close());
    expect(screen.getByRole('button', { name: 'Share as text' })).toBeEnabled();
    expect(Sharing.shareAsync).toHaveBeenCalledTimes(1);
  });

  it('says so when the phone can’t share files', async () => {
    jest.mocked(Sharing.isAvailableAsync).mockResolvedValue(false);
    await openExport();
    press('Share CSV file');
    expect(await screen.findByRole('alert')).toHaveTextContent(CANT_SHARE_FILES);
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });

  it('remembers the columns on this phone, and shares the list as text with them', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    await openExport();
    press('Tick all');
    expect(JSON.parse(mockFiles.get('file:///document/ll.supplements.exportColumns.v1.json') ?? '[]')).toHaveLength(13);
    fireEvent.press(screen.getByRole('checkbox', { name: 'Product' }));
    expect(screen.getByRole('checkbox', { name: 'Product' }).props.accessibilityState).toEqual({ checked: false, disabled: false });
    press('Share as text');
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(share.mock.calls[0]?.[0]).toEqual({ message: expect.not.stringContaining('Nutricost Pre-X'), title: 'Export your supplements' });
  });

  it('starts from the columns stored on this phone', async () => {
    mockFiles.set('file:///document/ll.supplements.exportColumns.v1.json', '["product"]');
    await openExport();
    expect(screen.getByRole('checkbox', { name: 'Product' }).props.accessibilityState.checked).toBe(true);
    expect(screen.getByRole('checkbox', { name: 'Manufacturer' }).props.accessibilityState.checked).toBe(false);
  });
});

// spec: requirement-298
describe('Import on the phone (#3307)', () => {
  const CSV = ['Product,Manufacturer,Status', 'Zinc,Thorne,Pending', 'Creatine monohydrate,NOW,Active', ''].join('\r\n');
  const pickFile = (text: string, size: number | 'unreported' = text.length) => {
    mockFiles.set('file:///picked/list.csv', text);
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file:///picked/list.csv', name: 'list.csv', ...(size === 'unreported' ? {} : { size }), mimeType: 'text/csv', lastModified: 0 }],
    });
  };
  // The screen's test id also renders while the stack loads, so wait for the source step (#3485).
  const openImport = async () => {
    await open('Import', 'supplement-import-screen');
    await screen.findByRole('button', { name: 'From Google Sheets' });
  };
  const openFileStep = async () => {
    await openImport();
    press('From a CSV file or pasted copy');
  };

  it('reads a file chosen on the phone, reviews it as the web does, and imports it', async () => {
    pickFile(CSV);
    await openFileStep();
    press('Choose a CSV file');
    expect(await screen.findByText('From list.csv, with Product, Manufacturer, Status. Updating an item changes only these; the rest stays as it is.')).toBeTruthy();
    expect(screen.getByText('New: not in your stack.')).toBeTruthy();
    expect(screen.getByText('In your stack as Creatine monohydrate. Updating changes its Manufacturer.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Zinc (line 2): Pending' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Creatine monohydrate (line 3): Update' })).toBeTruthy();
    press('Import 2 rows');
    expect(await screen.findByTestId('supplements-done')).toHaveTextContent('Imported 1 item and updated 1 item.');
    const [sent] = writes();
    expect(sent?.path).toBe(`/supplements/import?today=${localToday()}`);
    expect(sent?.body).toMatchObject({
      source: 'list.csv',
      rows: [{ name: 'Zinc', manufacturer: 'Thorne', status: 'pending' }],
      updates: [{ itemId: 'creatine', manufacturer: 'NOW' }],
    });
  });

  it('refuses a file too large for a supplement list, and says why a paste isn’t CSV', async () => {
    pickFile(CSV, 2 * 1024 * 1024);
    await openFileStep();
    press('Choose a CSV file');
    expect(await screen.findByRole('alert')).toHaveTextContent(/^That file is larger than 1 MB/);
    fireEvent.changeText(screen.getByLabelText('Or paste rows copied from a spreadsheet, or CSV text'), 'Product\n"Zinc\n');
    press('Read pasted copy');
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn’t read the pasted copy. The file isn't valid CSV: the quote opened on line 2 isn't closed.");
    expect(writes()).toEqual([]);
  });

  it('checks the text read when the picker reports no size', async () => {
    pickFile(`Product\n${'x'.repeat(1024 * 1024)}\n`, 'unreported');
    await openFileStep();
    press('Choose a CSV file');
    expect(await screen.findByRole('alert')).toHaveTextContent(/^That file is larger than 1 MB/);
    // Measured on disk, so a big file never reaches memory, and its copy is deleted.
    expect(mockTextReads).toEqual([]);
    expect(mockFiles.has('file:///picked/list.csv')).toBe(false);
  });

  it('deletes the picked copy once it has been read', async () => {
    pickFile(CSV);
    await openFileStep();
    press('Choose a CSV file');
    expect(await screen.findByText('Zinc')).toBeTruthy();
    expect(mockTextReads).toEqual(['file:///picked/list.csv']);
    expect(mockFiles.has('file:///picked/list.csv')).toBe(false);
  });

  it('opens one file picker for a double tap', async () => {
    pickFile(CSV);
    await openFileStep();
    const choose = screen.getByRole('button', { name: 'Choose a CSV file' });
    act(() => {
      fireEvent.press(choose);
      fireEvent.press(choose);
    });
    expect(await screen.findByText(/^From list\.csv/)).toBeTruthy();
    expect(DocumentPicker.getDocumentAsync).toHaveBeenCalledTimes(1);
  });

  it('says to check the stack after a lost answer, and the list reads it again', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    failWith = { status: 502, message: 'Bad gateway' };
    await openFileStep();
    fireEvent.changeText(screen.getByLabelText('Or paste rows copied from a spreadsheet, or CSV text'), 'Product\tStatus\nZinc\tActive');
    press('Read pasted copy');
    const before = reads();
    press('Import 1 row');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Couldn’t tell whether the import saved: no answer came back. Check your supplements before importing again.',
    );
    await waitFor(() => expect(reads()).toBe(before + 1));
    // The rows may be saved, so Import stays off: sending them again could add them twice.
    expect(screen.getByRole('button', { name: 'Import 1 row' })).toBeDisabled();
  });

  it('says nothing was saved when the API refuses, and sends one import for a double tap', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    failWith = { status: 400, message: 'Too many rows.' };
    await openFileStep();
    fireEvent.changeText(screen.getByLabelText('Or paste rows copied from a spreadsheet, or CSV text'), 'Product\nZinc\n');
    press('Read pasted copy');
    const go = screen.getByRole('button', { name: 'Import 1 row' });
    act(() => {
      fireEvent.press(go);
      fireEvent.press(go);
    });
    const before = reads();
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t import. Nothing was saved. Too many rows.');
    expect(writes()).toHaveLength(1);
    // Refused, so nothing changed: no re-read, and Import can be tried again.
    expect(reads()).toBe(before);
    expect(screen.getByRole('button', { name: 'Import 1 row' })).toBeEnabled();
  });

  it('imports from a Google Sheet: link, tab, review', async () => {
    stack = { ...STACK, items: [item('ba', 'Beta-alanine')] };
    const rows = [
      ['Compound', 'Amount', 'Timing'],
      ['Beta-alanine', '3-6g', 'TID'],
      ['Probiotic', '-', 'anytime'],
    ];
    sheet = { tabs: [{ name: 'Supplements', rows, links: rows.map((r) => r.map(() => '')), skipReason: null }] };
    await openImport();
    press('From Google Sheets');
    fireEvent.changeText(screen.getByLabelText('Google Sheets link'), 'https://docs.google.com/spreadsheets/d/abc/edit');
    press('Read sheet');
    fireEvent.press(await screen.findByRole('button', { name: 'Supplements, 2 rows' }));
    expect(await screen.findByText('Already in your stack.')).toBeTruthy();
    // A row already in the stack starts on Skip, as on the web.
    expect(screen.getByRole('button', { name: 'Beta-alanine (row 2): Skip' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Probiotic (row 3): Active' }));
    fireEvent.press(await screen.findByRole('radio', { name: 'Pending' }));
    expect(screen.getByRole('button', { name: 'Probiotic (row 3): Pending' })).toBeTruthy();
    press('Import 1 item');
    expect(await screen.findByTestId('supplements-done')).toHaveTextContent('Imported 1 item.');
    expect(writes()[0]?.body).toMatchObject({ source: 'Supplements', skipped: 1, rows: [{ name: 'Probiotic' }] });
  });

  it('shows the API’s reason when a sheet can’t be read', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    sheetRefusal = 'That sheet is not shared.';
    await openImport();
    press('From Google Sheets');
    fireEvent.changeText(screen.getByLabelText('Google Sheets link'), 'https://docs.google.com/spreadsheets/d/abc/edit');
    press('Read sheet');
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t read that sheet. Check the link and that it’s shared. That sheet is not shared.');
  });
});
