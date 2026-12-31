import { localToday } from '@lifting-logbook/core';
import type { DataSnapshotSummary, GoogleSheetLinkView, TrainingDataCounts } from '@lifting-logbook/types';
import {
  DATA_EXPORT_MESSAGES,
  GOOGLE_SHEET_NOTICES,
  GOOGLE_SHEET_START_PATH,
  GOOGLE_SHEET_TEXT,
  TRAINING_DATA_TEXT,
} from '@lifting-logbook/view-models/dataExport';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import * as Sharing from 'expo-sharing';
import { Alert, AppState, Linking, Platform, Text } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import DataSettingsScreen from './app/(authed)/settings/data';
import RootLayout from './app/_layout';
import { dateError } from './lib/typedDate';
import { ENVIRONMENTS } from './config';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }));
/** What each file the screen wrote holds, by its URI. */
const mockWrites = new Map<string, { content: string; encoding?: string }>();
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  File: jest.fn().mockImplementation((dir: string, name: string) => {
    const uri = `${dir}/${name}`;
    return {
      uri,
      exists: false,
      create: jest.fn(),
      delete: jest.fn(),
      write: (content: string, options?: { encoding?: string }) => mockWrites.set(uri, { content, encoding: options?.encoding }),
    };
  }),
}));

// jest-expo's environment has no FileReader; React Native's reads a blob as a data URL the same way.
class TestFileReader {
  result: string | null = null;
  error: Error | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readAsDataURL(blob: Blob) {
    void blob.arrayBuffer().then((bytes) => {
      this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`;
      this.onload?.();
    });
  }
}
const realFileReader = global.FileReader;

const WEB = ENVIRONMENTS.staging.webUrl;
const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/(tabs)/history': () => <Text testID="history-screen">History</Text>,
  '(authed)/settings/data': DataSettingsScreen,
};

const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** How the export answers: a zip, a 429 while another is built, or a timeout. */
let exportAnswer: 'zip' | 'busy' | 'timeout';
const parts = {
  rows: 3,
  split: '0123456789abcdef',
  parts: [
    { part: 1, from: '2024-01-01', to: '2024-03-31', rows: 2 },
    { part: 2, from: '2024-04-01', to: '2024-06-30', rows: 1 },
  ],
};

const NONE: TrainingDataCounts = {
  liftRecords: 0,
  macrocycles: 0,
  macrocycleDashboards: 0,
  macrocycleScheduledWorkouts: 0,
  trainingMaxes: 0,
  trainingMaxHistory: 0,
  liftModificationMaxes: 0,
  workoutDateOverrides: 0,
  workoutSkipOverrides: 0,
  workoutLiftOverrides: 0,
  workoutEndMarks: 0,
  focusDayStates: 0,
  importBatches: 0,
};
const COUNTS: TrainingDataCounts = { ...NONE, liftRecords: 1_200, macrocycles: 3, trainingMaxes: 1 };
const BACKUP: DataSnapshotSummary = {
  id: 'snap-1',
  kind: 'clear',
  createdAt: '2026-11-01T12:00:00.000Z',
  expiresAt: '2026-12-01T12:00:00.000Z',
  counts: COUNTS,
};
/** What's stored, the backups listed, and how each clear answers in turn (default: it clears). */
let storedCounts: TrainingDataCounts;
let backups: DataSnapshotSummary[];
let clearAnswers: Response[];

/** The training data and backups endpoints, or undefined for any other URL. */
function trainingDataAnswer(url: string, method: string): Response | undefined {
  if (url.endsWith('/users/me/training-data/counts')) return json(storedCounts);
  if (url.endsWith('/users/me/training-data/clear')) {
    const answer = clearAnswers.shift();
    if (answer) return answer;
    const snapshot = { ...BACKUP, id: 'snap-new', createdAt: '2026-12-20T09:00:00.000Z', expiresAt: '2027-01-19T09:00:00.000Z', counts: storedCounts };
    backups = [snapshot, ...backups];
    storedCounts = NONE;
    return json({ snapshot }, 201);
  }
  if (url.endsWith('/users/me/snapshots')) return json(backups);
  const restore = url.match(/\/users\/me\/snapshots\/([^/]+)\/restore$/);
  if (restore) {
    const backup = backups.find((b) => b.id === restore[1]);
    backups = backups.filter((b) => b.id !== restore[1]);
    return json({ restored: backup?.counts ?? NONE });
  }
  if (url.includes('/lift-records/parts')) return url.includes('/snapshots/') ? json(parts) : undefined;
  if (url.includes('/snapshots/') && url.includes('/lift-records')) {
    return new Response(new Blob(['a,b\n1,2\n'], { type: 'text/csv' }), { status: 200 });
  }
  const one = url.match(/\/users\/me\/snapshots\/([^/?]+)$/);
  if (one && method === 'DELETE') {
    backups = backups.filter((b) => b.id !== one[1]);
    return new Response(null, { status: 204 });
  }
  return undefined;
}

const UNLINKED: GoogleSheetLinkView = { configured: true, status: 'unlinked', spreadsheetUrl: null, lastMirroredAt: null, syncFailed: false };
const LINKED: GoogleSheetLinkView = {
  configured: true,
  status: 'linked',
  spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-1',
  lastMirroredAt: null,
  syncFailed: false,
};
/** What reading the link answers in turn (the last one repeats), and how sync and unlink answer. */
let sheetReads: (GoogleSheetLinkView | Response)[];
let syncAnswer: Response | undefined;
let unlinkRevoked: boolean;
/** When set, every link read waits for it; when set, Unlink's request fails with it. */
let sheetReadGate: Promise<void> | undefined;
let unlinkError: Error | undefined;

/** The Google Sheet endpoints, or undefined for any other URL. */
function googleSheetAnswer(url: string, method: string): Response | undefined {
  if (url.endsWith('/integrations/google-sheet') && method === 'GET') {
    const next = sheetReads.length > 1 ? sheetReads.shift() : sheetReads[0];
    return next instanceof Response ? next : json(next);
  }
  if (url.endsWith('/integrations/google-sheet/sync')) return syncAnswer ?? json({ queued: true }, 202);
  if (url.endsWith('/integrations/google-sheet/sheet')) return json(LINKED, 201);
  if (url.endsWith('/integrations/google-sheet') && method === 'DELETE') return json({ revoked: unlinkRevoked });
  return undefined;
}

/** The URLs fetched, in order. */
const fetched = () => jest.mocked(global.fetch).mock.calls.map(([url]) => String(url));

beforeEach(() => {
  exportAnswer = 'zip';
  mockWrites.clear();
  jest.clearAllMocks();
  global.FileReader = TestFileReader as unknown as typeof FileReader;
  jest.mocked(Sharing.isAvailableAsync).mockResolvedValue(true);
  jest.mocked(Sharing.shareAsync).mockResolvedValue(undefined);
  storedCounts = COUNTS;
  backups = [BACKUP];
  clearAnswers = [];
  sheetReads = [UNLINKED];
  syncAnswer = undefined;
  unlinkRevoked = true;
  sheetReadGate = undefined;
  unlinkError = undefined;
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/integrations/google-sheet') && method === 'GET' && sheetReadGate) await sheetReadGate;
    if (url.endsWith('/integrations/google-sheet') && method === 'DELETE' && unlinkError) throw unlinkError;
    const training = trainingDataAnswer(url, init?.method ?? 'GET');
    if (training) return training;
    const sheet = googleSheetAnswer(url, init?.method ?? 'GET');
    if (sheet) return sheet;
    if (url.endsWith('/web-sign-in-tokens')) return json({ token: 'ticket-1' }, 201);
    if (url.endsWith('/users/me/settings')) return json({ activeProgram: 'rpt' });
    if (url.endsWith('/programs/custom')) return json([{ id: '11111111-2222-3333-4444-555555555555', name: 'My Split' }]);
    if (url.includes('/recorded-programs')) return json([]);
    if (url.includes('/programs/rpt/macrocycles')) {
      return json([{ id: 'm-1', macrocycleNum: 1, startDate: '2024-01-01', endDate: null }]);
    }
    if (url.endsWith('/users/me/export')) {
      if (exportAnswer === 'busy') return json({ code: 'too-many-requests', message: 'busy' }, 429);
      if (exportAnswer === 'timeout') throw Object.assign(new Error('aborted'), { name: 'TimeoutError' });
      return new Response(new Blob(['PK-zip'], { type: 'application/zip' }), { status: 200 });
    }
    if (url.includes('/users/me/export/lift-records/parts')) return json(parts);
    if (url.includes('/users/me/export/lift-records')) return new Response(new Blob(['a,b\n1,2\n'], { type: 'text/csv' }), { status: 200 });
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  global.fetch = realFetch;
  global.FileReader = realFileReader;
  jest.restoreAllMocks();
});

async function openData() {
  renderRouter(ROUTES, { initialUrl: '/settings/data' });
  return screen.findByTestId('data-settings-screen');
}

// spec: requirement-301
describe('Settings > Data: Download my data (#3233)', () => {
  it('downloads the zip, writes it under the web’s file name and opens the share sheet with it', async () => {
    await openData();
    fireEvent.press(screen.getByRole('button', { name: 'Download my data' }));
    const name = `lifting-logbook-export-${localToday()}.zip`;
    await waitFor(() =>
      expect(Sharing.shareAsync).toHaveBeenCalledWith(`file:///cache/${name}`, expect.objectContaining({ mimeType: 'application/zip' })),
    );
    expect(mockWrites.get(`file:///cache/${name}`)).toEqual({ content: Buffer.from('PK-zip').toString('base64'), encoding: 'base64' });
    expect(await screen.findByText(`Opened ${name} in the share panel. If you closed it without saving the file, download it again.`)).toBeTruthy();
  });

  it('says another download was still being prepared when the API refuses with a 429', async () => {
    exportAnswer = 'busy';
    await openData();
    fireEvent.press(screen.getByRole('button', { name: 'Download my data' }));
    expect(await screen.findByText(DATA_EXPORT_MESSAGES.busy)).toBeTruthy();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });

  it('says the download took too long when it times out', async () => {
    exportAnswer = 'timeout';
    await openData();
    fireEvent.press(screen.getByRole('button', { name: 'Download my data' }));
    expect(await screen.findByText(DATA_EXPORT_MESSAGES.timedOut)).toBeTruthy();
  });

  it('says so when the phone can’t share, without downloading', async () => {
    jest.mocked(Sharing.isAvailableAsync).mockResolvedValue(false);
    await openData();
    fireEvent.press(screen.getByRole('button', { name: 'Download my data' }));
    expect(await screen.findByText('This phone can’t share files, so the download wasn’t saved.')).toBeTruthy();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });
});

// spec: requirement-301
describe('Settings > Data: Download sets (#3233)', () => {
  it('finds the chosen program’s sets and shares each part under the web’s name', async () => {
    await openData();
    fireEvent.press(await screen.findByRole('button', { name: 'Program: All programs' }));
    fireEvent.press(await screen.findByRole('radio', { name: /^Reverse Pyramid Training/ }));
    fireEvent.changeText(screen.getByLabelText('From (YYYY-MM-DD, optional)'), '2024-01-01');
    fireEvent.press(screen.getByRole('button', { name: 'Find sets' }));

    expect(await screen.findByText('3 sets in 2 parts.')).toBeTruthy();
    expect(fetched().find((u) => u.includes('/export/lift-records/parts'))).toMatch(/\?program=rpt&from=2024-01-01$/);

    fireEvent.press(screen.getByRole('button', { name: 'Download part 2 of 2, 2024-04-01 to 2024-06-30, 1 set' }));
    const name = `lift-records-${localToday()}-part-2-of-2.csv`;
    await waitFor(() =>
      expect(Sharing.shareAsync).toHaveBeenCalledWith(`file:///cache/${name}`, expect.objectContaining({ mimeType: 'text/csv' })),
    );
    expect(fetched().at(-1)).toMatch(/\/export\/lift-records\?program=rpt&from=2024-01-01&part=2&split=0123456789abcdef$/);
  });

  // Android has no numbers-and-punctuation keyboard and shows letters for it (usability test on #3236).
  it.each([
    ['ios', 'numbers-and-punctuation'],
    ['android', 'phone-pad'],
  ] as const)('gives the dates a keyboard with digits and a hyphen on %s', async (os, keyboard) => {
    const platform = jest.replaceProperty(Platform, 'OS', os);
    try {
      await openData();
      for (const label of ['From (YYYY-MM-DD, optional)', 'To (YYYY-MM-DD, optional)']) {
        expect((await screen.findByLabelText(label)).props.keyboardType).toBe(keyboard);
      }
    } finally {
      platform.restore();
    }
  });

  it('offers the program’s macrocycles, and none for non-cycle workouts', async () => {
    await openData();
    fireEvent.press(await screen.findByRole('button', { name: 'Program: All programs' }));
    fireEvent.press(await screen.findByRole('radio', { name: /^Reverse Pyramid Training/ }));
    expect(await screen.findByRole('button', { name: 'Macrocycle: All macrocycles' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: /^Program: Reverse Pyramid Training/ }));
    fireEvent.press(await screen.findByRole('radio', { name: 'Non-cycle workouts' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Macrocycle:/ }) === null).toBe(true));
  });

  it('asks for a real date before finding', async () => {
    await openData();
    fireEvent.changeText(screen.getByLabelText('To (YYYY-MM-DD, optional)'), '2024-13-01');
    fireEvent.press(screen.getByRole('button', { name: 'Find sets' }));
    expect(await screen.findByText('Enter a date as YYYY-MM-DD, such as 2026-01-31.')).toBeTruthy();
    expect(fetched().some((u) => u.includes('/export/lift-records/parts'))).toBe(false);
  });
});

// spec: requirement-302
describe('Settings > Data: Clear training data (#3234)', () => {
  it('reads the counts, shows what it would clear and clears only once asked', async () => {
    await openData();
    fireEvent.press(await screen.findByRole('button', { name: 'Clear training data…' }));
    const confirm = await screen.findByTestId('clear-confirm');
    expect(within(confirm).getByText('Clear 1,204 rows?')).toBeTruthy();
    for (const line of ['• 1,200 logged sets', '• 3 macrocycles', '• 1 training max']) expect(within(confirm).getByText(line)).toBeTruthy();
    expect(within(confirm).getByText(TRAINING_DATA_TEXT.backupKept)).toBeTruthy();
    expect(fetched().some((u) => u.endsWith('/training-data/clear'))).toBe(false);

    fireEvent.press(within(confirm).getByRole('button', { name: 'Clear 1,204 rows' }));
    expect(await screen.findByText(/^Cleared 1,204 rows\. The backup is kept until /)).toBeTruthy();
    const clear = jest.mocked(global.fetch).mock.calls.find(([u]) => String(u).endsWith('/training-data/clear'));
    expect(JSON.parse(String(clear?.[1]?.body))).toEqual({ counts: COUNTS });
    // The new backup is listed, and there's nothing left to clear.
    expect(await screen.findByText(/^From clearing your data on December 20, 2026: /)).toBeTruthy();
    expect(await screen.findByText(TRAINING_DATA_TEXT.nothingToClear)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear training data…' })).toBeNull();
  });

  it('cancels without clearing', async () => {
    await openData();
    fireEvent.press(await screen.findByRole('button', { name: 'Clear training data…' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('clear-confirm')).toBeNull();
    expect(fetched().some((u) => u.endsWith('/training-data/clear'))).toBe(false);
  });

  it('says there’s nothing to clear in an empty logbook, with no Clear button', async () => {
    storedCounts = NONE;
    await openData();
    expect(await screen.findByText(TRAINING_DATA_TEXT.nothingToClear)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear training data…' })).toBeNull();
  });

  it('shows the current counts to confirm again when they changed before the clear ran', async () => {
    const now = { ...COUNTS, liftRecords: 1_201 };
    clearAnswers = [json({ code: 'counts-changed', message: 'Your data has changed since you confirmed what to clear.', counts: now }, 409)];
    await openData();
    fireEvent.press(await screen.findByRole('button', { name: 'Clear training data…' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Clear 1,204 rows' }));
    expect(await screen.findByText('Your data has changed since you confirmed what to clear.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear 1,205 rows' })).toBeTruthy();
    expect(screen.getByText('• 1,201 logged sets')).toBeTruthy();
  });

  it('says there’s nothing to clear when everything went before the clear ran, with no Clear 0 rows', async () => {
    clearAnswers = [json({ code: 'counts-changed', message: 'Your data has changed since you confirmed what to clear.', counts: NONE }, 409)];
    await openData();
    fireEvent.press(await screen.findByRole('button', { name: 'Clear training data…' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Clear 1,204 rows' }));
    expect(await screen.findByText(TRAINING_DATA_TEXT.nothingToClear)).toBeTruthy();
    expect(screen.queryByTestId('clear-confirm')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Clear 0 rows/ })).toBeNull();
  });

  it('sends one clear for a double tap', async () => {
    await openData();
    fireEvent.press(await screen.findByRole('button', { name: 'Clear training data…' }));
    const clear = await screen.findByRole('button', { name: 'Clear 1,204 rows' });
    // Both taps land before React re-renders the button as disabled.
    await act(async () => {
      fireEvent.press(clear);
      fireEvent.press(clear);
    });
    expect(await screen.findByText(/^Cleared 1,204 rows\./)).toBeTruthy();
    expect(fetched().filter((u) => u.endsWith('/training-data/clear'))).toHaveLength(1);
  });
});

// spec: requirement-302
describe('Settings > Data: Backups (#3234)', () => {
  const NAME = 'backup from November 1, 2026';

  it('says when each backup was made, what it holds and until when it’s kept', async () => {
    await openData();
    expect(
      await screen.findByText('From clearing your data on November 1, 2026: 1,200 logged sets, 3 macrocycles and 1 training max. Kept until December 1, 2026.'),
    ).toBeTruthy();
    expect(screen.getByText(TRAINING_DATA_TEXT.restoreAdds)).toBeTruthy();
  });

  it('says there are none when nothing has been cleared', async () => {
    backups = [];
    await openData();
    expect(await screen.findByText(TRAINING_DATA_TEXT.noBackups)).toBeTruthy();
  });

  it('restores a backup, says why it left the list and opens History', async () => {
    await openData();
    fireEvent.press(await screen.findByRole('button', { name: `Restore, ${NAME}` }));
    expect(
      await screen.findByText(
        'Restored 1,200 logged sets, 3 macrocycles and 1 training max. A backup can be restored once, so it’s no longer listed below. Your training is back in History.',
      ),
    ).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('backup-snap-1') === null).toBe(true));
    fireEvent.press(screen.getByRole('button', { name: 'Open History' }));
    expect(await screen.findByTestId('history-screen')).toBeTruthy();
  });

  it('offers no Restore for an import’s overwrite backup, and says how to put it back', async () => {
    backups = [{ ...BACKUP, kind: 'overwrite' }];
    await openData();
    expect(await screen.findByText(/^From an import that replaced stored history on November 1, 2026: .*Undo that import from History’s Macrocycles tab/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: `Restore, ${NAME}` })).toBeNull();
    expect(screen.getByRole('button', { name: `Delete, ${NAME}` })).toBeTruthy();
  });

  it('shares a backup’s sets under the web’s backup- file name', async () => {
    await openData();
    fireEvent.press(await screen.findByRole('button', { name: `Download sets, ${NAME}` }));
    fireEvent.press(await screen.findByRole('button', { name: 'Download part 1 of 2, 2024-01-01 to 2024-03-31, 2 sets' }));
    const name = `backup-lift-records-${localToday()}-part-1-of-2.csv`;
    await waitFor(() =>
      expect(Sharing.shareAsync).toHaveBeenCalledWith(`file:///cache/${name}`, expect.objectContaining({ mimeType: 'text/csv' })),
    );
    expect(fetched().at(-1)).toMatch(/\/users\/me\/snapshots\/snap-1\/lift-records\?part=1&split=0123456789abcdef$/);
  });

  it('deletes a backup only after the lifter confirms', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    await openData();
    fireEvent.press(await screen.findByRole('button', { name: `Delete, ${NAME}` }));
    expect(alert).toHaveBeenCalledWith('Delete this backup?', 'Delete the backup from November 1, 2026? This can’t be undone.', expect.any(Array));
    expect(fetched().some((u) => /\/snapshots\/snap-1$/.test(u))).toBe(false);

    const buttons = alert.mock.calls[0]?.[2] ?? [];
    await act(async () => buttons.find((b) => b.text === 'Delete')?.onPress?.());
    expect(await screen.findByText(TRAINING_DATA_TEXT.backupDeleted)).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('backup-snap-1') === null).toBe(true));
  });
});

// spec: requirement-303
describe('Settings > Data: Google Sheet (#3235)', () => {
  const sheetReadCount = () => fetched().filter((u) => u.endsWith('/integrations/google-sheet')).length;
  /** Tells every AppState listener the app is now `state`. */
  const appBecomes = (state: string) =>
    act(() => {
      jest
        .mocked(AppState.addEventListener)
        .mock.calls.forEach(([event, listener]) => event === 'change' && (listener as (s: string) => void)(state));
    });

  it('links in the browser, signed in, and reads the link again on coming back', async () => {
    jest.spyOn(AppState, 'addEventListener');
    sheetReads = [UNLINKED, LINKED];
    await openData();
    const card = await screen.findByTestId('google-sheet');
    expect(within(card).getByText(GOOGLE_SHEET_TEXT.unlinkedIntro)).toBeTruthy();

    fireEvent.press(within(card).getByRole('link', { name: 'Link a Google Sheet' }));
    await waitFor(() =>
      expect(Linking.openURL).toHaveBeenCalledWith(
        `${WEB}/sign-in/from-app?to=${encodeURIComponent(GOOGLE_SHEET_START_PATH)}#ticket=ticket-1&user=user_test`,
      ),
    );
    expect(sheetReadCount()).toBe(1);

    await appBecomes('background');
    expect(sheetReadCount()).toBe(1);
    await appBecomes('active');
    expect(await within(card).findByText(GOOGLE_SHEET_NOTICES.linked)).toBeTruthy();
    expect(sheetReadCount()).toBe(2);
    expect(within(card).getByText(GOOGLE_SHEET_TEXT.linkedIntro)).toBeTruthy();
    expect(within(card).getByText(GOOGLE_SHEET_TEXT.notSynced)).toBeTruthy();

    fireEvent.press(within(card).getByRole('link', { name: 'Open your sheet' }));
    expect(Linking.openURL).toHaveBeenLastCalledWith(LINKED.spreadsheetUrl);
  });

  it('reads again only after the app was in the background, and says nothing new without a Link tap', async () => {
    jest.spyOn(AppState, 'addEventListener');
    sheetReads = [LINKED];
    await openData();
    const card = await screen.findByTestId('google-sheet');
    await within(card).findByText(GOOGLE_SHEET_TEXT.linkedIntro);
    // A system dialog or the notification shade: inactive, then active, without leaving the app.
    await appBecomes('inactive');
    await appBecomes('active');
    expect(sheetReadCount()).toBe(1);
    await appBecomes('background');
    await appBecomes('active');
    await waitFor(() => expect(sheetReadCount()).toBe(2));
    expect(within(card).queryByText(GOOGLE_SHEET_NOTICES.linked)).toBeNull();
  });

  it('announces a link only on the first return after Link', async () => {
    jest.spyOn(AppState, 'addEventListener');
    sheetReads = [UNLINKED, UNLINKED, LINKED];
    await openData();
    const card = await screen.findByTestId('google-sheet');
    fireEvent.press(await within(card).findByRole('link', { name: 'Link a Google Sheet' }));
    await waitFor(() => expect(Linking.openURL).toHaveBeenCalled());
    // The lifter backed out of Google, then linked some other way before coming back again.
    await appBecomes('background');
    await appBecomes('active');
    await waitFor(() => expect(sheetReadCount()).toBe(2));
    await appBecomes('background');
    await appBecomes('active');
    expect(await within(card).findByText(GOOGLE_SHEET_TEXT.linkedIntro)).toBeTruthy();
    expect(within(card).queryByText(GOOGLE_SHEET_NOTICES.linked)).toBeNull();
  });

  it('drops a read that answers after Unlink, so the link doesn’t come back', async () => {
    jest.spyOn(AppState, 'addEventListener');
    sheetReads = [LINKED];
    await openData();
    const card = await screen.findByTestId('google-sheet');
    await within(card).findByText(GOOGLE_SHEET_TEXT.linkedIntro);
    let release = () => {};
    sheetReadGate = new Promise<void>((resolve) => (release = resolve));
    await appBecomes('background');
    await appBecomes('active');
    await waitFor(() => expect(sheetReadCount()).toBe(2));

    fireEvent.press(within(card).getByRole('button', { name: 'Unlink' }));
    expect(await within(card).findByText(GOOGLE_SHEET_TEXT.unlinked)).toBeTruthy();
    await act(async () => release());
    expect(within(card).getByText(GOOGLE_SHEET_TEXT.unlinkedIntro)).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Sync now' })).toBeNull();
  });

  it('reads the link again when Unlink times out, as its message says to check it', async () => {
    sheetReads = [LINKED, UNLINKED];
    unlinkError = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    await openData();
    const card = await screen.findByTestId('google-sheet');
    fireEvent.press(await within(card).findByRole('button', { name: 'Unlink' }));
    expect(await within(card).findByText(GOOGLE_SHEET_TEXT.timedOut)).toBeTruthy();
    // The server had unlinked after all: the fresh read shows it.
    expect(await within(card).findByText(GOOGLE_SHEET_TEXT.unlinkedIntro)).toBeTruthy();
    // The first read, the DELETE (same address) and the read after the timeout.
    expect(sheetReadCount()).toBe(3);
  });

  it.each([
    ['the API answers 503 google-sheet-unconfigured', () => json({ statusCode: 503, error: 'google-sheet-unconfigured' }, 503)],
    ['the link says it isn’t configured', () => ({ ...UNLINKED, configured: false })],
  ])('isn’t shown when %s', async (_label, answer) => {
    sheetReads = [answer()];
    await openData();
    await screen.findByTestId('backups');
    await waitFor(() => expect(sheetReadCount()).toBe(1));
    expect(screen.queryByTestId('google-sheet')).toBeNull();
  });

  it('says when the link can’t be read, and reads it again on Try again', async () => {
    sheetReads = [json({ code: 'internal', message: 'x' }, 500), UNLINKED];
    await openData();
    const card = await screen.findByTestId('google-sheet');
    expect(await within(card).findByText('Couldn’t load your Google Sheet link.')).toBeTruthy();
    fireEvent.press(within(card).getByRole('button', { name: 'Try again' }));
    expect(await within(card).findByRole('link', { name: 'Link a Google Sheet' })).toBeTruthy();
    expect(within(card).queryByText('Couldn’t load your Google Sheet link.')).toBeNull();
  });

  it('starts a sync', async () => {
    sheetReads = [LINKED];
    await openData();
    const card = await screen.findByTestId('google-sheet');
    fireEvent.press(await within(card).findByRole('button', { name: 'Sync now' }));
    expect(await within(card).findByText(GOOGLE_SHEET_TEXT.syncStarted)).toBeTruthy();
  });

  it('shows the state a 409 from Sync now reveals', async () => {
    sheetReads = [LINKED];
    syncAnswer = json({ statusCode: 409, error: 'google-sheet-needs-relink' }, 409);
    await openData();
    const card = await screen.findByTestId('google-sheet');
    fireEvent.press(await within(card).findByRole('button', { name: 'Sync now' }));
    expect(await within(card).findAllByText(GOOGLE_SHEET_TEXT.needsRelink)).toHaveLength(2);
    expect(within(card).getByRole('link', { name: 'Link a Google Sheet' })).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Sync now' })).toBeNull();
  });

  it('creates a new sheet when the linked one is gone', async () => {
    sheetReads = [{ ...LINKED, status: 'sheet_missing', spreadsheetUrl: null }];
    await openData();
    const card = await screen.findByTestId('google-sheet');
    expect(await within(card).findByText(GOOGLE_SHEET_TEXT.sheetMissing)).toBeTruthy();
    fireEvent.press(within(card).getByRole('button', { name: 'Create a new sheet' }));
    expect(await within(card).findByText(GOOGLE_SHEET_TEXT.created)).toBeTruthy();
    expect(within(card).getByRole('link', { name: 'Open your sheet' })).toBeTruthy();
  });

  it('unlinks, and names Google’s permissions page when access wasn’t revoked', async () => {
    sheetReads = [LINKED];
    unlinkRevoked = false;
    await openData();
    const card = await screen.findByTestId('google-sheet');
    fireEvent.press(await within(card).findByRole('button', { name: 'Unlink' }));
    expect(await within(card).findByText(GOOGLE_SHEET_TEXT.unlinked)).toBeTruthy();
    expect(within(card).getByText(`${GOOGLE_SHEET_TEXT.revokeFailed}https://myaccount.google.com/permissions.`)).toBeTruthy();
    expect(within(card).getByRole('link', { name: 'Link a Google Sheet' })).toBeTruthy();
    fireEvent.press(within(card).getByRole('link', { name: 'Open Google’s permissions page' }));
    expect(Linking.openURL).toHaveBeenLastCalledWith('https://myaccount.google.com/permissions');
    expect(fetched().filter((u) => u.endsWith('/integrations/google-sheet'))).toHaveLength(2);
  });
});

describe('dateError', () => {
  it('takes an empty field or a real day, and nothing else', () => {
    expect(dateError('')).toBeNull();
    expect(dateError('2024-02-29')).toBeNull();
    expect(dateError('2023-02-29')).not.toBeNull();
    expect(dateError('24-1-1')).not.toBeNull();
  });
});
