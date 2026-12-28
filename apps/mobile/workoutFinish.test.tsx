import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Alert, type AlertButton, ScrollView } from 'react-native';

import WorkoutScreen from './app/(authed)/(tabs)/workout';
import { ThemeProvider } from './theme';
import { install, row, type WorkoutApi } from './workoutApi.stub';

// The workout screen's finish (#3108), edit and remove (#3109), and where it opens (#3121).
// spec: requirement-285

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), usePathname: () => '/workout' }));
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));

const realFetch = global.fetch;
let api: WorkoutApi;

beforeEach(() => {
  api = install();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

const done = (n: number, extra: { weight?: number; reps?: number } = {}) => ({
  id: `s${n}`,
  setNum: n,
  weight: extra.weight ?? 300,
  reps: extra.reps ?? 5,
  amrap: false,
  notes: '',
});

async function show() {
  render(
    <ThemeProvider>
      <WorkoutScreen />
    </ThemeProvider>,
  );
  await screen.findByRole('header', { name: 'Workout 1 · Week 1' });
}

const squatSet = (n: number) => within(screen.getByTestId(`set-row-Squat-Set ${n}`));

/** The last confirmation asked: its title, message and buttons. */
function lastAlert() {
  const call = jest.mocked(Alert.alert).mock.calls.at(-1);
  if (!call) throw new Error('No confirmation was asked');
  return { title: call[0], message: call[1], buttons: (call[2] ?? []) as AlertButton[] };
}

/** Presses the button named `text` in the last confirmation asked. */
function confirm(text: string) {
  const button = lastAlert().buttons.find((b) => b.text === text);
  if (!button) throw new Error(`No ${text} in the last confirmation`);
  act(() => button.onPress?.());
}

describe('finishing a workout (#3108)', () => {
  // Workout 1 is Squat alone, so the phone can log all of it.
  beforeEach(() => {
    api.pullUp = false;
  });

  it('offers neither Finish nor End before a set is logged', async () => {
    await show();
    expect(screen.queryByRole('button', { name: 'Finish workout' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'End workout' })).toBeNull();
  });

  it('finishes a fully logged workout with no question, then shows the next one', async () => {
    api.squatSets = [1, 2, 3].map((n) => done(n));
    await show();
    expect(screen.getByText('3 of 3 sets logged.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'End workout' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Finish workout' }));
    expect(await screen.findByRole('header', { name: 'Workout 2 · Week 1' })).toBeTruthy();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(api.ends).toEqual([{ workoutNum: 1, macrocycleId: 'mc-1' }]);
    expect(screen.getByText('Workout 1 finished. Here’s your next one.')).toBeTruthy();
  });

  it('becomes Finish once the last set logs on the phone', async () => {
    api.squatSets = [1, 2].map((n) => done(n));
    await show();
    expect(screen.queryByRole('button', { name: 'Finish workout' })).toBeNull();
    fireEvent.press(squatSet(3).getByRole('button', { name: 'Log Squat set 3' }));
    expect(await screen.findByRole('button', { name: 'Finish workout' })).toBeTruthy();
  });

  it('ends a partly logged workout once the lifter confirms, leaving the rest unlogged', async () => {
    api.squatSets = [done(1)];
    await show();
    expect(screen.getByText('1 of 3 sets logged.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Finish workout' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'End workout' }));
    expect(lastAlert().message).toBe('End the workout with 2 sets unlogged? They stay unlogged, and you can still log them later.');
    // Cancel sends nothing.
    confirm('Cancel');
    expect(api.ends).toHaveLength(0);
    fireEvent.press(screen.getByRole('button', { name: 'End workout' }));
    confirm('End workout');
    expect(await screen.findByRole('header', { name: 'Workout 2 · Week 1' })).toBeTruthy();
    expect(api.ends).toEqual([{ workoutNum: 1, macrocycleId: 'mc-1' }]);
  });

  it('counts the lifts left for the web in what End workout leaves', async () => {
    api.pullUp = true;
    api.squatSets = [1, 2, 3].map((n) => done(n));
    await show();
    expect(screen.getByText('3 of 3 sets logged, 1 lift for the web.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'End workout' }));
    expect(lastAlert().message).toBe('End the workout with 1 lift not logged on the web? They stay unlogged, and you can still log them later.');
  });

  it('keeps the workout with the reason when the end can’t be sent, and Finish tries again', async () => {
    api.squatSets = [1, 2, 3].map((n) => done(n));
    api.endAnswer = 'offline';
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Finish workout' }));
    expect(await screen.findByText('Couldn’t finish the workout. Check your connection and try again.')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Workout 1 · Week 1' })).toBeTruthy();
    api.endAnswer = 'ok';
    fireEvent.press(screen.getByRole('button', { name: 'Finish workout' }));
    expect(await screen.findByRole('header', { name: 'Workout 2 · Week 1' })).toBeTruthy();
    expect(api.ends).toHaveLength(2);
  });
});

describe('editing or removing a logged set (#3109)', () => {
  it('edits a logged set through the web’s PATCH, and shows it as saved', async () => {
    api.squatSets = [done(1, { reps: 30 })];
    await show();
    expect(squatSet(1).getByText('✓ Logged 30 × 300 lbs')).toBeTruthy();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    // The form opens at the set as logged.
    expect(squatSet(1).getByLabelText('Squat set 1 reps').props.value).toBe('30');
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '3');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Save Squat set 1' }));
    expect(await squatSet(1).findByText('✓ Logged 3 × 300 lbs')).toBeTruthy();
    expect(api.edits).toEqual([{ id: 's1', body: { weight: 300, reps: 3 } }]);
    // Saved, the form closes.
    expect(squatSet(1).queryByLabelText('Squat set 1 reps')).toBeNull();
  });

  it('keeps the typed values with the reason when an edit fails, and Retry saves them', async () => {
    api.squatSets = [done(1, { reps: 30 })];
    api.changeAnswer = 'offline';
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '3');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Save Squat set 1' }));
    expect(await squatSet(1).findByText('Couldn’t save this set. Check your connection and try again.')).toBeTruthy();
    expect(squatSet(1).getByLabelText('Squat set 1 reps').props.value).toBe('3');
    api.changeAnswer = 'ok';
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Retry saving Squat set 1' }));
    expect(await squatSet(1).findByText('✓ Logged 3 × 300 lbs')).toBeTruthy();
    expect(api.edits.map((e) => e.body)).toEqual([
      { weight: 300, reps: 3 },
      { weight: 300, reps: 3 },
    ]);
  });

  it('shows the API’s words for an edit it refuses', async () => {
    api.squatSets = [done(1)];
    api.changeAnswer = 'refused';
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '500');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Save Squat set 1' }));
    expect(await squatSet(1).findByText('Reps must be at most 100.')).toBeTruthy();
  });

  it('Cancel closes the edit and sends nothing', async () => {
    api.squatSets = [done(1)];
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '9');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Cancel editing Squat set 1' }));
    expect(squatSet(1).getByText('✓ Logged 5 × 300 lbs')).toBeTruthy();
    expect(api.edits).toHaveLength(0);
  });

  it('removes a logged set once confirmed, which then shows as still to log at its plan', async () => {
    api.squatSets = [done(1, { reps: 30, weight: 295 })];
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Remove Squat set 1' }));
    expect(lastAlert().message).toBe('Remove Squat set 1? This can’t be undone.');
    confirm('Cancel');
    expect(api.deletes).toHaveLength(0);
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Remove Squat set 1' }));
    confirm('Remove');
    expect(await squatSet(1).findByRole('button', { name: 'Log Squat set 1' })).toBeTruthy();
    expect(api.deletes).toEqual(['s1']);
    expect(squatSet(1).queryByText(/Logged/)).toBeNull();
    expect(squatSet(1).getByLabelText('Squat set 1 reps').props.value).toBe('5');
  });

  it('keeps the set with the reason when a removal fails', async () => {
    api.squatSets = [done(1)];
    api.changeAnswer = 'offline';
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Remove Squat set 1' }));
    confirm('Remove');
    expect(await squatSet(1).findByText('Couldn’t remove this set. Check your connection and try again.')).toBeTruthy();
    expect(squatSet(1).getByRole('button', { name: 'Remove Squat set 1' })).toBeTruthy();
  });

  it('edits a set logged on the phone a moment ago, by the id the Log returned', async () => {
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    await squatSet(1).findByText('✓ Logged 5 × 300 lbs');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '4');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Save Squat set 1' }));
    await squatSet(1).findByText('✓ Logged 4 × 300 lbs');
    expect(api.edits[0]?.id).toBe('rec-1');
  });
});

describe('opening at the next set and naming its lift (#3121)', () => {
  const layout = (y: number) => ({ nativeEvent: { layout: { x: 0, y, width: 300, height: 100 } } });

  it('scrolls to the first set still to log once its row is laid out', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
    api.squatSets = [1, 2].map((n) => done(n));
    await show();
    // The card's place in the page, then the row's in the card.
    fireEvent(screen.getByTestId('lift-card-Squat'), 'layout', layout(400));
    fireEvent(screen.getByTestId('set-row-Squat-Set 3'), 'layout', layout(250));
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: 634, animated: false }));
    // Once per workout: a later layout doesn't move it again.
    fireEvent(screen.getByTestId('set-row-Squat-Set 3'), 'layout', layout(260));
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('stays at the top of a workout with nothing logged yet', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
    scrollTo.mockClear();
    await show();
    fireEvent(screen.getByTestId('lift-card-Squat'), 'layout', layout(400));
    fireEvent(screen.getByTestId('set-row-Squat-Set 1'), 'layout', layout(100));
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('names its lift on each set, on screen and to a screen reader', async () => {
    api.pullUp = false;
    api.extraLifts = [{ lift: 'Romanian Deadlift', sets: [], planned: true }];
    api.specs = [...api.specs, row('Romanian Deadlift', 0, { order: 2 })];
    await show();
    const rdl = within(screen.getByTestId('set-row-Romanian Deadlift-Set 1'));
    expect(rdl.getByText(' · Romanian Deadlift')).toBeTruthy();
    expect(rdl.getByRole('button', { name: 'Log Romanian Deadlift set 1' })).toBeTruthy();
    expect(squatSet(1).getByText(' · Squat')).toBeTruthy();
    expect(squatSet(1).getByRole('button', { name: 'Log Squat set 1' })).toBeTruthy();
  });
});
