import { dayEditsKey } from '@lifting-logbook/view-models/logger';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';

import WorkoutScreen from './app/(authed)/(tabs)/workout';
import { ThemeProvider } from './theme';
import { install, PROGRAM, type WorkoutApi } from './workoutApi.stub';

// The sets added past the plan on the Workout tab, kept on the phone until the workout is finished
// (#3437), under the web's key and in the web's form.
// spec: requirement-359

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), usePathname: () => '/workout' }));
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
// The timer has its own tests; here it would read the same folder.
jest.mock('./components/timer/WorkoutTimerEntry', () => ({ WorkoutTimerEntry: () => null }));
// The app's document folder, as a map of file name to contents, which outlives a remount as the
// phone's files outlive the app.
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
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { files } = require('expo-file-system') as { files: Map<string, string> };

const realFetch = global.fetch;
let api: WorkoutApi;

beforeEach(() => {
  files.clear();
  api = install();
  // Workout 1 is Squat alone, 3 × 5 at 300, with every set logged.
  api.pullUp = false;
  api.squatSets = [1, 2, 3].map((setNum) => ({ id: `s${setNum}`, setNum, weight: 300, reps: 5, amrap: false, notes: '' }));
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

/** The file workout `n`'s edits are kept in, named by the web's key. */
const fileOf = (n: number) => `${encodeURIComponent(dayEditsKey(PROGRAM, 1, n, 'mc-1'))}.json`;

async function show() {
  render(
    <ThemeProvider>
      <WorkoutScreen />
    </ThemeProvider>,
  );
  await screen.findByRole('header', { name: 'Workout 1 · Week 1' });
}

const set4 = () => screen.queryByTestId('set-row-Squat-Set 4');

async function addSet() {
  await show();
  fireEvent.press(screen.getByRole('button', { name: 'Add a set to Squat' }));
  expect(await screen.findByText('3 of 4 sets logged.')).toBeTruthy();
}

describe('sets added past the plan, kept on the phone (#3437)', () => {
  it('shows an added set again after the screen is left and opened again', async () => {
    await addSet();
    const kept = JSON.parse(files.get(fileOf(1)) ?? 'null') as { added: Record<string, { setNum: number }[]> };
    expect(Object.values(kept.added).flat().map((s) => s.setNum)).toEqual([4]);
    // The app ends and starts again: only the file is left.
    screen.unmount();
    await show();
    expect(await screen.findByText('3 of 4 sets logged.')).toBeTruthy();
    expect(within(screen.getByTestId('set-row-Squat-Set 4')).getByText('Added past the plan')).toBeTruthy();
  });

  it('keeps an added set taken off again off', async () => {
    await addSet();
    fireEvent.press(within(screen.getByTestId('set-row-Squat-Set 4')).getByRole('button', { name: 'Remove Squat set 4, added past the plan' }));
    expect(await screen.findByText('3 of 3 sets logged.')).toBeTruthy();
    screen.unmount();
    await show();
    await waitFor(() => expect(screen.getByText('3 of 3 sets logged.')).toBeTruthy());
    expect(set4()).toBeNull();
  });

  it('reads no other workout’s edits', async () => {
    files.set(fileOf(2), JSON.stringify({ added: { Squat: [{ setNum: 4, totalLoad: 300, reps: 5 }] }, dropped: [] }));
    await show();
    // Let a read of the phone's files land.
    await act(async () => undefined);
    expect(screen.getByText('3 of 3 sets logged.')).toBeTruthy();
    expect(set4()).toBeNull();
  });

  it('clears the added sets once the workout is ended', async () => {
    await addSet();
    fireEvent.press(screen.getByRole('button', { name: 'End workout' }));
    const buttons = (jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
    act(() => buttons.find((b) => b.text === 'End workout')?.onPress?.());
    expect(await screen.findByRole('header', { name: 'Workout 2 · Week 1' })).toBeTruthy();
    expect(files.has(fileOf(1))).toBe(false);
  });
});
