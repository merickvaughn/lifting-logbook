import { localToday } from '@lifting-logbook/core';
import { DATA_EXPORT_MESSAGES } from '@lifting-logbook/view-models/dataExport';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import * as Sharing from 'expo-sharing';
import { Linking, Platform } from 'react-native';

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

/** The URLs fetched, in order. */
const fetched = () => jest.mocked(global.fetch).mock.calls.map(([url]) => String(url));

beforeEach(() => {
  exportAnswer = 'zip';
  mockWrites.clear();
  jest.clearAllMocks();
  global.FileReader = TestFileReader as unknown as typeof FileReader;
  jest.mocked(Sharing.isAvailableAsync).mockResolvedValue(true);
  jest.mocked(Sharing.shareAsync).mockResolvedValue(undefined);
  global.fetch = jest.fn(async (input: unknown) => {
    const url = String(input);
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

describe('Settings > Data: the rest on the web (#3233)', () => {
  it('opens the web’s Settings > Data signed in for clearing data, backups and Google Sheet', async () => {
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
