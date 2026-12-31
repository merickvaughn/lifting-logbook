import { TIMER_STORAGE_KEY, defaultTimerSettings, type TimerSettings } from '@lifting-logbook/core';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import RemindersScreen, { SWITCH_LABEL, TIME_ERROR } from './app/(authed)/settings/reminders';
import { timerStorage } from './lib/timerStorage';
import { ThemeProvider } from './theme';

// The app's document folder, in memory: the timer keeps its settings there.
jest.mock('expo-file-system', () => {
  const mockFiles = new Map<string, string>();
  class MockFile {
    name: string;
    constructor(_dir: unknown, name: string) {
      this.name = name;
    }
    get exists() {
      return mockFiles.has(this.name);
    }
    async text() {
      return mockFiles.get(this.name) ?? '';
    }
    write(value: string) {
      mockFiles.set(this.name, value);
    }
    create() {
      mockFiles.set(this.name, '');
    }
    delete() {
      mockFiles.delete(this.name);
    }
  }
  return { File: MockFile, Paths: { document: 'document' }, files: mockFiles };
});
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-router', () => ({ Stack: { Screen: () => null } }));
const mockClient = {
  fetchTimerSettings: jest.fn((): Promise<unknown> => Promise.reject(new Error('offline'))),
  putTimerSettings: jest.fn((_body: { settings: Record<string, unknown> }) => Promise.resolve()),
};
jest.mock('./api', () => ({ useApiClient: () => mockClient }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { files } = require('expo-file-system') as { files: Map<string, string> };

const FILE = `${TIMER_STORAGE_KEY}.json`;

function storedSettings(): TimerSettings {
  return (JSON.parse(files.get(FILE) ?? '{}') as { settings: TimerSettings }).settings;
}

function withReminders(reminders: Partial<TimerSettings['reminders']>): TimerSettings {
  const base = defaultTimerSettings();
  return { ...base, reminders: { ...base.reminders, ...reminders } };
}

function renderScreen() {
  return render(
    <ThemeProvider>
      <RemindersScreen />
    </ThemeProvider>,
  );
}

beforeEach(() => {
  files.clear();
  mockClient.fetchTimerSettings.mockReset().mockImplementation(() => Promise.reject(new Error('offline')));
  mockClient.putTimerSettings.mockReset().mockImplementation(() => Promise.resolve());
});

describe('Settings → Reminders on a phone (#3395)', () => {
  // spec: requirement-334
  it('shows the switch on and the default times, then saves the switch off here and to the server', async () => {
    renderScreen();
    const toggle = await screen.findByRole('switch', { name: SWITCH_LABEL });
    expect(toggle).toBeChecked();
    expect(screen.getByDisplayValue('08:00')).toBeOnTheScreen();
    expect(screen.getByDisplayValue('19:00')).toBeOnTheScreen();

    await act(async () => fireEvent.press(toggle));
    expect(await screen.findByText('Reminders off, saved')).toBeOnTheScreen();
    expect(screen.getByRole('switch', { name: SWITCH_LABEL })).not.toBeChecked();
    expect(storedSettings().reminders.on).toBe(false);
    expect(mockClient.putTimerSettings).toHaveBeenCalledWith({
      settings: expect.objectContaining({ reminders: expect.objectContaining({ on: false }) }),
    });
  });

  it('shows the server’s copy, from another device, and keeps it on the phone', async () => {
    mockClient.fetchTimerSettings.mockImplementation(() =>
      Promise.resolve({ settings: withReminders({ on: false, morning: '06:45' }), updatedAt: '2026-12-31T08:00:00.000Z' }),
    );
    renderScreen();
    expect(await screen.findByDisplayValue('06:45')).toBeOnTheScreen();
    expect(screen.getByRole('switch', { name: SWITCH_LABEL })).not.toBeChecked();
    expect(storedSettings().reminders).toEqual(expect.objectContaining({ on: false, morning: '06:45' }));
  });

  it('saves a whole time, and never a half-typed one, even with the next change', async () => {
    renderScreen();
    const morning = await screen.findByDisplayValue('08:00');
    await act(async () => fireEvent.changeText(morning, '7:3'));
    expect(screen.getByText(TIME_ERROR)).toBeOnTheScreen();
    expect(mockClient.putTimerSettings).not.toHaveBeenCalled();

    await act(async () => fireEvent.changeText(screen.getByDisplayValue('19:00'), '20:15'));
    expect(await screen.findByText('Evening time, saved')).toBeOnTheScreen();
    expect(storedSettings().reminders).toEqual(expect.objectContaining({ morning: '08:00', evening: '20:15' }));

    await act(async () => fireEvent.changeText(screen.getByDisplayValue('7:3'), '07:30'));
    expect(await screen.findByText('Morning time, saved')).toBeOnTheScreen();
    expect(storedSettings().reminders).toEqual(expect.objectContaining({ morning: '07:30', evening: '20:15' }));
  });

  it('keeps a timer change made elsewhere when saving a reminder', async () => {
    renderScreen();
    const toggle = await screen.findByRole('switch', { name: SWITCH_LABEL });
    // The timer, on another screen, saves its own setting after this one opened.
    await act(async () => {
      const timer = defaultTimerSettings();
      return timerStorage.saveSettings({ ...timer, context: { ...timer.context, deloadOn: true } });
    });
    await act(async () => fireEvent.press(toggle));
    expect(await screen.findByText('Reminders off, saved')).toBeOnTheScreen();
    expect(storedSettings().context.deloadOn).toBe(true);
    expect(storedSettings().reminders.on).toBe(false);
  });
});
