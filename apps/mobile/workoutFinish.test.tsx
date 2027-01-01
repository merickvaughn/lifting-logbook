import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Alert, type AlertButton, AppState, ScrollView } from 'react-native';

import WorkoutScreen from './app/(authed)/(tabs)/workout';
import { pressWhenReady } from './pressWhenReady';
import { ThemeProvider } from './theme';
import { install, row, SPECS, type WorkoutApi } from './workoutApi.stub';

// The workout screen's finish (#3108), edit and remove (#3109), and where it opens (#3121).
// spec: requirement-288

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), usePathname: () => '/workout' }));
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));

const realFetch = global.fetch;
let api: WorkoutApi;

beforeEach(() => {
  api = install();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  // The React Native mock's `addEventListener` is one shared `jest.fn` whose `remove` does nothing:
  // keep only the listeners still subscribed, so an unmounted screen (this test's or an earlier
  // one's) never hears the app come back.
  listeners.clear();
  jest.mocked(AppState.addEventListener).mockImplementation((event, listener) => {
    if (event !== 'change') return { remove: () => {} };
    const heard = listener as (state: string) => void;
    listeners.add(heard);
    return { remove: () => listeners.delete(heard) };
  });
  // Requests still on their way, so a test can wait until the screen's read, or a write, has answered.
  const stubbed = global.fetch;
  inFlight.reads = 0;
  inFlight.writes = 0;
  global.fetch = jest.fn((...args: Parameters<typeof fetch>) => {
    const kind = (args[1]?.method ?? 'GET') === 'GET' ? 'reads' : 'writes';
    inFlight[kind]++;
    return stubbed(...args).finally(() => inFlight[kind]--);
  }) as typeof fetch;
});

/** The app-state listeners still subscribed. */
const listeners = new Set<(state: string) => void>();
const inFlight = { reads: 0, writes: 0 };

/** How many times the screen has read the workout (each read starts with the settings). */
const reads = () => jest.mocked(global.fetch).mock.calls.filter(([url]) => String(url).endsWith('/users/me/settings')).length;

/** Waits until a read has started since `before` and every request has answered, then lets the screen take it. */
async function readDone(before: number) {
  await waitFor(() => {
    expect(reads()).toBeGreaterThan(before);
    expect(inFlight.reads).toBe(0);
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

/** Tells the subscribed screens the app went to `state`. */
const tell = (state: string) => [...listeners].forEach((listener) => listener(state));

/** Leaves the app and comes back, which reads the workout again; waits for that read to finish. */
async function backAndForth() {
  const before = reads();
  act(() => tell('background'));
  act(() => tell('active'));
  await readDone(before);
  expect(reads()).toBe(before + 1);
}

const CHANGED_SET = 'This workout changed since you opened it, so it’s shown again. Check your set and log it again.';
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
    expect(lastAlert().message).toBe('End the workout with 2 sets unlogged? Anything unlogged stays unlogged, and you can still log it later.');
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
    expect(lastAlert().message).toBe('End the workout with 1 lift only the web logs? Anything unlogged stays unlogged, and you can still log it later.');
  });

  it('keeps the workout with the reason when the end can’t be sent, and Finish tries again', async () => {
    api.squatSets = [1, 2, 3].map((n) => done(n));
    api.endAnswer = 'offline';
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Finish workout' }));
    expect(await screen.findByText('Couldn’t finish the workout. Check your connection and try again.')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Workout 1 · Week 1' })).toBeTruthy();
    api.endAnswer = 'ok';
    await pressWhenReady(() => screen.getByRole('button', { name: 'Finish workout' }));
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
    await pressWhenReady(() => squatSet(1).getByRole('button', { name: 'Retry saving Squat set 1' }));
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
    // Says the set stays to log again: "This can't be undone" read as deleting it from the plan.
    expect(lastAlert().message).toBe('Remove what you logged for Squat set 1? The set stays in your workout to log again.');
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
    // Retry removes, not saves: a failed remove's Retry sends the DELETE again.
    expect(squatSet(1).getByRole('button', { name: 'Save Squat set 1' })).toBeTruthy();
    api.changeAnswer = 'ok';
    await pressWhenReady(() => squatSet(1).getByRole('button', { name: 'Retry removing Squat set 1' }));
    confirm('Remove');
    expect(await squatSet(1).findByRole('button', { name: 'Log Squat set 1' })).toBeTruthy();
    expect(api.deletes).toEqual(['s1', 's1']);
    expect(api.edits).toHaveLength(0);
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
    scrollTo.mockClear();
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

  it('offers Go to finish from the top once a set is logged, scrolling to the finish', async () => {
    const scrollToEnd = jest.spyOn(ScrollView.prototype, 'scrollToEnd').mockImplementation(() => {});
    scrollToEnd.mockClear();
    await show();
    expect(screen.queryByRole('button', { name: 'Go to finish' })).toBeNull();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Go to finish' }));
    expect(scrollToEnd).toHaveBeenCalledWith({ animated: true });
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

  it('goes back to the top when it shows another workout', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
    scrollTo.mockClear();
    api.pullUp = false;
    api.squatSets = [1, 2, 3].map((n) => done(n));
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Finish workout' }));
    await screen.findByRole('header', { name: 'Workout 2 · Week 1' });
    expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false });
  });
});

describe('finishing, when the answer isn’t the one hoped for (#3108)', () => {
  beforeEach(() => {
    api.pullUp = false;
    api.squatSets = [1, 2, 3].map((n) => done(n));
  });

  it('shows the API’s words when it refuses to end the workout', async () => {
    api.endAnswer = 'refused';
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Finish workout' }));
    expect(await screen.findByText('This workout can’t be ended yet.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Finish workout' })).toBeTruthy();
  });

  it('offers Finish again when the workout is ended but the next can’t be read', async () => {
    await show();
    api.readFails = true;
    fireEvent.press(screen.getByRole('button', { name: 'Finish workout' }));
    expect(await screen.findByText('Couldn’t check this workout for changes. Check your connection and try again.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Finish workout' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Finishing…' })).toBeNull();
  });

  it('keeps saying the workout changed through the read that shows it changed', async () => {
    api.endAnswer = 'macrocycle-moved';
    await show();
    const before = reads();
    // The read the refusal starts shows another macrocycle, with a set no longer logged.
    api.macrocycleId = 'mc-2';
    api.squatSets = [1, 2].map((n) => done(n));
    fireEvent.press(screen.getByRole('button', { name: 'Finish workout' }));
    await readDone(before);
    // Only that read shows this: the message has outlived it.
    expect(screen.getByText('2 of 3 sets logged.')).toBeTruthy();
    expect(screen.getByText('This workout changed since you opened it, so it’s shown again. Check it and finish again.')).toBeTruthy();
  });

  it('keeps saying the workout changed when a newer read overtakes the one the refusal started', async () => {
    api.endAnswer = 'macrocycle-moved';
    await show();
    api.macrocycleId = 'mc-2';
    // The moment the refusal's read starts, the lifter leaves and comes back: a newer read starts,
    // and the refusal's own is dropped as stale.
    const stubbed = global.fetch;
    let overtaken = false;
    global.fetch = jest.fn((...args: Parameters<typeof fetch>) => {
      if (!overtaken && String(args[0]).endsWith('/users/me/settings')) {
        overtaken = true;
        tell('background');
        tell('active');
      }
      return stubbed(...args);
    }) as typeof fetch;
    const before = reads();
    fireEvent.press(screen.getByRole('button', { name: 'Finish workout' }));
    await waitFor(() => expect(reads()).toBe(before + 2));
    await readDone(before);
    expect(overtaken).toBe(true);
    expect(screen.getByText('This workout changed since you opened it, so it’s shown again. Check it and finish again.')).toBeTruthy();
  });

  it('drops the finished banner once a later workout shows', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Finish workout' }));
    expect(await screen.findByText('Workout 1 finished. Here’s your next one.')).toBeTruthy();
    // Workout 2 ended on the web: the next read shows the macrocycle done, with no banner for workout 1.
    api.ended = [1, 2];
    api.completed = [1, 2];
    await backAndForth();
    expect(await screen.findByRole('header', { name: 'No workout to log' })).toBeTruthy();
    expect(screen.queryByText(/Workout 1 finished/)).toBeNull();
  });

  it('doesn’t wait on an extra lift outside the program, which the web logger doesn’t count either', async () => {
    api.extraLifts = [{ lift: 'Cable Curl', sets: [], planned: true }];
    await show();
    expect(screen.getByLabelText('Log Cable Curl on the web')).toBeTruthy();
    expect(screen.getByText('3 of 3 sets logged.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Finish workout' })).toBeTruthy();
  });
});

describe('editing or removing, when the answer isn’t the one hoped for (#3109)', () => {
  beforeEach(() => {
    api.squatSets = [done(1)];
  });

  it('keeps the typed values to log again when the set was removed elsewhere', async () => {
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '3');
    api.changeAnswer = 'gone';
    api.squatSets = [];
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Save Squat set 1' }));
    expect(await squatSet(1).findByText('This set was removed elsewhere. Log it again to keep these values.')).toBeTruthy();
    // A boolean, not `expect(element).toBeNull()`: each failed check of that prints the element's
    // whole React fiber, which holds up the read it waits for (#3262).
    await waitFor(() => expect(squatSet(1).queryByText(/Logged/) === null).toBe(true));
    expect(squatSet(1).getByLabelText('Squat set 1 reps').props.value).toBe('3');
    await pressWhenReady(() => squatSet(1).getByRole('button', { name: 'Retry Squat set 1' }));
    expect(await squatSet(1).findByText('✓ Logged 3 × 300 lbs')).toBeTruthy();
    expect(api.logs[0]?.body).toMatchObject({ setNum: 1, reps: 3 });
  });

  it('shows no stale failure on a set the read shows still stored', async () => {
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '3');
    // The PATCH says it's gone, but the read it starts still shows the set.
    api.changeAnswer = 'gone';
    const before = reads();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Save Squat set 1' }));
    await readDone(before);
    expect(squatSet(1).getByText('✓ Logged 5 × 300 lbs')).toBeTruthy();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    expect(squatSet(1).queryByText('This set was removed elsewhere. Log it again to keep these values.')).toBeNull();
    expect(squatSet(1).getByRole('button', { name: 'Save Squat set 1' })).toBeTruthy();
  });

  it('logs a bodyweight set edited as the total, then removed elsewhere, as the load added to the weigh-in', async () => {
    api.pullUp = false;
    api.weighIn = 180;
    api.specs = [...SPECS, row('Dip', 0, { order: 3 })];
    api.extraLifts = [{ lift: 'Dip', sets: [done(1, { weight: 200 })], planned: false }];
    await show();
    const dip = () => within(screen.getByTestId('set-row-Dip-Set 1'));
    fireEvent.press(dip().getByRole('button', { name: 'Edit Dip set 1' }));
    fireEvent.changeText(dip().getByLabelText('Dip set 1 weight (lbs)'), '210');
    api.changeAnswer = 'gone';
    api.extraLifts = [{ lift: 'Dip', sets: [], planned: false }];
    fireEvent.press(dip().getByRole('button', { name: 'Save Dip set 1' }));
    expect(await dip().findByText('This set was removed elsewhere. Log it again to keep these values.')).toBeTruthy();
    await waitFor(() => expect(dip().getByLabelText('Dip set 1 added weight (lbs)').props.value).toBe('30'));
    await pressWhenReady(() => dip().getByRole('button', { name: 'Retry Dip set 1' }));
    await waitFor(() => expect(api.logs).toHaveLength(1));
    expect(api.logs[0]?.body).toMatchObject({ weight: 30, loggedBodyWeight: 180 });
  });

  it('keeps a set past the plan removed elsewhere as an added set, its values back to log again (#3330)', async () => {
    api.pullUp = false;
    api.squatSets = [1, 2, 3, 4].map((n) => done(n));
    await show();
    fireEvent.press(squatSet(4).getByRole('button', { name: 'Edit Squat set 4' }));
    fireEvent.changeText(squatSet(4).getByLabelText('Squat set 4 reps'), '7');
    api.changeAnswer = 'gone';
    api.squatSets = [1, 2, 3].map((n) => done(n));
    fireEvent.press(squatSet(4).getByRole('button', { name: 'Save Squat set 4' }));
    expect(await screen.findByText('3 of 4 sets logged.')).toBeTruthy();
    expect(squatSet(4).getByText('Added past the plan')).toBeTruthy();
    expect(squatSet(4).getByLabelText('Squat set 4 reps').props.value).toBe('7');
    expect(squatSet(4).getByText('This set was removed elsewhere. Log it again to keep these values.')).toBeTruthy();
    expect(Alert.alert).not.toHaveBeenCalled();
    await pressWhenReady(() => squatSet(4).getByRole('button', { name: 'Retry Squat set 4' }));
    await waitFor(() => expect(api.logs).toHaveLength(1));
    expect(api.logs[0]?.body).toMatchObject({ setNum: 4, reps: 7, holdsMax: true });
  });

  it('keeps one row for a set added here, logged, then removed elsewhere while being edited (#3330)', async () => {
    api.pullUp = false;
    api.squatSets = [1, 2, 3].map((n) => done(n));
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Add a set to Squat' }));
    fireEvent.press(await squatSet(4).findByRole('button', { name: 'Log Squat set 4' }));
    await waitFor(() => expect(api.logs).toHaveLength(1));
    api.squatSets = [1, 2, 3, 4].map((n) => done(n));
    await backAndForth();
    fireEvent.press(await squatSet(4).findByRole('button', { name: 'Edit Squat set 4' }));
    api.changeAnswer = 'gone';
    api.squatSets = [1, 2, 3].map((n) => done(n));
    fireEvent.press(squatSet(4).getByRole('button', { name: 'Save Squat set 4' }));
    expect(await screen.findByText('3 of 4 sets logged.')).toBeTruthy();
    expect(screen.getAllByTestId('set-row-Squat-Set 4')).toHaveLength(1);
    expect(screen.queryByTestId('set-row-Squat-Set 5')).toBeNull();
  });

  it('says the workout changed when an edit is refused for its macrocycle', async () => {
    api.changeAnswer = 'macrocycle-moved';
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Save Squat set 1' }));
    expect(await screen.findByText(CHANGED_SET)).toBeTruthy();
  });

  it('says the workout changed when a removal is refused for its macrocycle', async () => {
    api.changeAnswer = 'macrocycle-not-current';
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Remove Squat set 1' }));
    confirm('Remove');
    expect(await screen.findByText(CHANGED_SET)).toBeTruthy();
  });

  it('drops an edit’s answer that arrives after the workout on screen changed', async () => {
    await show();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    api.changeGate = gate;
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '3');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Save Squat set 1' }));
    // Another macrocycle under the same number: another workout, whose sets start clean.
    api.macrocycleId = 'mc-2';
    await backAndForth();
    // Let the late answer arrive and be taken, through the client's parsing, before looking.
    expect(inFlight.writes).toBe(1);
    release();
    await waitFor(() => expect(inFlight.writes).toBe(0));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(api.edits).toHaveLength(1);
    expect(squatSet(1).getByText('✓ Logged 5 × 300 lbs')).toBeTruthy();
    expect(squatSet(1).queryByLabelText('Squat set 1 reps')).toBeNull();
  });

  it('doesn’t bring back an old edit on a set removed and logged again', async () => {
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '9');
    // Removed on the web, then logged again here.
    api.squatSets = [];
    await backAndForth();
    fireEvent.press(await squatSet(1).findByRole('button', { name: 'Log Squat set 1' }));
    expect(await squatSet(1).findByText('✓ Logged 5 × 300 lbs')).toBeTruthy();
    expect(squatSet(1).queryByLabelText('Squat set 1 reps')).toBeNull();
  });

  it('sends a new key for a set logged again after a read showed it stored and it was removed', async () => {
    api.squatSets = [];
    api.logAnswer = 'offline';
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    await squatSet(1).findByRole('button', { name: 'Retry Squat set 1' });
    // The Log was stored after all, its answer lost; then the set was removed on the web.
    api.squatSets = [done(1)];
    await backAndForth();
    api.squatSets = [];
    await backAndForth();
    api.logAnswer = 'ok';
    fireEvent.press(await squatSet(1).findByRole('button', { name: /^(Log|Retry) Squat set 1$/ }));
    await squatSet(1).findByText('✓ Logged 5 × 300 lbs');
    expect(api.logs).toHaveLength(2);
    expect(api.logs[1]?.key).not.toBe(api.logs[0]?.key);
  });
});

describe('sets the phone can’t change safely', () => {
  it('drops a set logged past the plan once removed, and still offers Finish', async () => {
    api.pullUp = false;
    api.squatSets = [1, 2, 3, 4].map((n) => done(n));
    await show();
    expect(screen.getByText('4 of 4 sets logged.')).toBeTruthy();
    fireEvent.press(squatSet(4).getByRole('button', { name: 'Edit Squat set 4' }));
    fireEvent.press(squatSet(4).getByRole('button', { name: 'Remove Squat set 4' }));
    confirm('Remove');
    expect(await screen.findByText('3 of 3 sets logged.')).toBeTruthy();
    expect(screen.queryByTestId('set-row-Squat-Set 4')).toBeNull();
    expect(screen.getByRole('button', { name: 'Finish workout' })).toBeTruthy();
  });

  it('offers no Edit on a bodyweight lift with no weigh-in for the day', async () => {
    api.pullUp = false;
    api.specs = [...SPECS, row('Dip', 0, { order: 3 })];
    api.extraLifts = [{ lift: 'Dip', sets: [1, 2, 3].map((n) => done(n)), planned: false }];
    await show();
    const dip = within(screen.getByTestId('set-row-Dip-Set 1'));
    expect(dip.getByText(/✓ Logged/)).toBeTruthy();
    expect(dip.queryByRole('button', { name: 'Edit Dip set 1' })).toBeNull();
  });

  it('edits a bodyweight set stored as the total as the total', async () => {
    api.pullUp = false;
    api.weighIn = 180;
    api.specs = [...SPECS, row('Dip', 0, { order: 3 })];
    api.extraLifts = [{ lift: 'Dip', sets: [done(1, { weight: 200 })], planned: false }];
    await show();
    const dip = within(screen.getByTestId('set-row-Dip-Set 1'));
    fireEvent.press(dip.getByRole('button', { name: 'Edit Dip set 1' }));
    expect(dip.getByLabelText('Dip set 1 weight (lbs)').props.value).toBe('200');
    expect(dip.queryByLabelText('Dip set 1 added weight (lbs)')).toBeNull();
  });
});
