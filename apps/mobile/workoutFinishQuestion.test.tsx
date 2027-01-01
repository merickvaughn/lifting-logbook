import type { BarbellComplexResponse } from '@lifting-logbook/types';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Alert, type AlertButton, AppState, Linking } from 'react-native';

import WorkoutScreen from './app/(authed)/(tabs)/workout';
import { ThemeProvider } from './theme';
import { install, row, type WorkoutApi } from './workoutApi.stub';

// When the timed run ends, the Workout tab asks whether to finish the workout now or later (#3416),
// as the web logger does (#3394).
// spec: requirement-333

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), usePathname: () => '/workout' }));
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
// The timer has its own tests (timer.test.tsx); here the screen is told how the run ended.
type MockRunEnd = 'ran-out' | 'ended' | null;
let mockRunEnded: ((how: MockRunEnd) => void) | undefined;
jest.mock('./components/timer/WorkoutTimerEntry', () => ({
  WorkoutTimerEntry: (props: { onRunEnded?: (how: MockRunEnd) => void }) => {
    mockRunEnded = props.onRunEnded;
    return null;
  },
}));

const QUESTION = 'Finish the workout now, or later?';
const realFetch = global.fetch;
let api: WorkoutApi;

beforeEach(() => {
  api = install();
  // Workout 1 is Squat alone, so the phone can log all of it.
  api.pullUp = false;
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(AppState, 'addEventListener');
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

const done = (n: number) => ({ id: `s${n}`, setNum: n, weight: 300, reps: 5, amrap: false, notes: '' });
const squatSet = (n: number) => within(screen.getByTestId(`set-row-Squat-Set ${n}`));

async function show() {
  render(
    <ThemeProvider>
      <WorkoutScreen />
    </ThemeProvider>,
  );
  await screen.findByRole('header', { name: 'Workout 1 · Week 1' });
}

const ended = (how: MockRunEnd) => act(() => mockRunEnded?.(how));
const titles = () => jest.mocked(Alert.alert).mock.calls.map(([title]) => title);
const asked = () => titles().filter((title) => title === QUESTION).length;

/** Presses the button named `text` in the last question asked. */
function press(text: string) {
  const buttons = (jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
  const button = buttons.find((b) => b.text === text);
  if (!button) throw new Error(`No ${text} in the last question`);
  act(() => button.onPress?.());
}

describe('the finish question when the timed run ends (#3416)', () => {
  it('asks at once on End timer, with Later and Finish now', async () => {
    api.squatSets = [done(1)];
    await show();
    ended('ended');
    expect(titles()).toEqual([QUESTION]);
    const buttons = (jest.mocked(Alert.alert).mock.calls[0]?.[2] ?? []) as AlertButton[];
    expect(buttons.map((b) => b.text)).toEqual(['Later', 'Finish now']);
  });

  it('Finish now with sets left goes through End workout’s confirmation', async () => {
    api.squatSets = [done(1)];
    await show();
    ended('ended');
    press('Finish now');
    expect(titles().at(-1)).toBe('End workout?');
    press('End workout');
    expect(await screen.findByRole('header', { name: 'Workout 2 · Week 1' })).toBeTruthy();
    expect(api.ends).toEqual([{ workoutNum: 1, macrocycleId: 'mc-1' }]);
  });

  it('Finish now with every set logged finishes as Finish workout does', async () => {
    api.squatSets = [1, 2, 3].map(done);
    await show();
    ended('ended');
    press('Finish now');
    expect(await screen.findByRole('header', { name: 'Workout 2 · Week 1' })).toBeTruthy();
    expect(titles()).toEqual([QUESTION]);
    expect(api.ends).toEqual([{ workoutNum: 1, macrocycleId: 'mc-1' }]);
  });

  it('Later leaves the workout open', async () => {
    api.squatSets = [done(1)];
    await show();
    ended('ended');
    press('Later');
    expect(api.ends).toHaveLength(0);
    expect(screen.getByRole('header', { name: 'Workout 1 · Week 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'End workout' })).toBeTruthy();
  });

  it('asks nothing with nothing logged, where End workout isn’t offered either', async () => {
    await show();
    ended('ended');
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('a run that ran out asks once the next set is logged, and only then', async () => {
    api.squatSets = [done(1)];
    await show();
    ended('ran-out');
    expect(asked()).toBe(0);
    fireEvent.press(squatSet(2).getByRole('button', { name: 'Log Squat set 2' }));
    expect(await squatSet(2).findByText(/^✓ Logged/)).toBeTruthy();
    expect(asked()).toBe(1);
    fireEvent.press(squatSet(3).getByRole('button', { name: 'Log Squat set 3' }));
    expect(await squatSet(3).findByText(/^✓ Logged/)).toBeTruthy();
    expect(asked()).toBe(1);
  });

  it('a run that ran out with every set logged asks at once', async () => {
    api.squatSets = [1, 2, 3].map(done);
    await show();
    ended('ran-out');
    expect(asked()).toBe(1);
  });

  it('a new run drops the question still waiting', async () => {
    api.squatSets = [done(1)];
    await show();
    ended('ran-out');
    ended(null);
    fireEvent.press(squatSet(2).getByRole('button', { name: 'Log Squat set 2' }));
    expect(await squatSet(2).findByText(/^✓ Logged/)).toBeTruthy();
    expect(asked()).toBe(0);
  });

  it('a run that ran out asks once a complex round is saved', async () => {
    const complex: BarbellComplexResponse = {
      id: 'c1',
      name: 'Bear',
      components: [
        { lift: 'Squat', reps: 3, name: 'Squat' },
        { lift: 'Deadlift', reps: 2, name: 'Deadlift' },
      ],
      interval: null,
      trainingMax: null,
      createdAt: '2026-12-01T00:00:00.000Z',
    };
    api.specs = [row('Squat', 0, { amrap: true }), row('complex:c1', 0, { order: 2, sets: 2, reps: 1, warmUpPct: '' })];
    api.complexes = [complex];
    api.extraLifts = [{ lift: 'complex:c1', sets: [], planned: true, complexSlot: 0 }];
    api.squatSets = [done(1)];
    await show();
    ended('ran-out');
    expect(asked()).toBe(0);
    const card = within(screen.getByTestId('complex-card-0'));
    fireEvent.press(card.getByRole('button', { name: 'Add a round of Bear' }));
    fireEvent.press(card.getByRole('button', { name: 'Save Bear round' }));
    expect(await card.findByText(/^✓ Round 1/)).toBeTruthy();
    expect(asked()).toBe(1);
  });
});
