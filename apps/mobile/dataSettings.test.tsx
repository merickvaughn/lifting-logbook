import { localToday } from '@lifting-logbook/core';
import type { DataSnapshotSummary, TrainingDataCounts } from '@lifting-logbook/types';
import { DATA_EXPORT_MESSAGES, TRAINING_DATA_TEXT } from '@lifting-logbook/view-models/dataExport';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import * as Sharing from 'expo-sharing';
import { Alert, Linking, Platform, Text } from 'react-native';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import DataSettingsScreen from './app/(authed)/settings/data';
import RootLayout from './app/_layout';
import { dateError } from './components/data/SetsExportCard';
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
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const training = trainingDataAnswer(url, init?.method ?? 'GET');
    if (training) return training;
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
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Macrocycle:/ })).toBeNull());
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
    await waitFor(() => expect(screen.queryByTestId('backup-snap-1')).toBeNull());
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
    await waitFor(() => expect(screen.queryByTestId('backup-snap-1')).toBeNull());
  });
});

describe('Settings > Data: the Google Sheet on the web (#3233)', () => {
  it('opens the web’s Settings > Data signed in for the Google Sheet', async () => {
    await openData();
    fireEvent.press(screen.getByRole('link', { name: 'Open the Data page on the web' }));
    await waitFor(() =>
      expect(Linking.openURL).toHaveBeenCalledWith(
        `${WEB}/sign-in/from-app?to=${encodeURIComponent('/settings/data')}#ticket=ticket-1&user=user_test`,
      ),
    );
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
