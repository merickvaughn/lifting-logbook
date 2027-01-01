import { complexSetKey } from '@lifting-logbook/core';
import type { BarbellComplexResponse } from '@lifting-logbook/types';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Alert, AppState, Linking, ScrollView } from 'react-native';

import WorkoutScreen from './app/(authed)/(tabs)/workout';
import { ThemeProvider } from './theme';
import { install, row, type WorkoutApi } from './workoutApi.stub';

// Supersets, circuits and complexes on the Workout tab (#3107), which used to send the lifter to
// the web: each plans and logs the sets the web logger shows, with the same request bodies.
// spec: requirement-358

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), usePathname: () => '/workout' }));
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));

const realFetch = global.fetch;
let api: WorkoutApi;

beforeEach(() => {
  api = install();
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(AppState, 'addEventListener');
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function show() {
  render(
    <ThemeProvider>
      <WorkoutScreen />
    </ThemeProvider>,
  );
  await screen.findByRole('header', { name: 'Workout 1 · Week 1' });
}

/** Presses the button an `Alert.alert` call offers by its text. */
function pressAlert(text: string) {
  const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] ?? [];
  const button = buttons.find((b) => b.text === text);
  if (!button?.onPress) throw new Error(`No alert button ${text}`);
  act(() => button.onPress?.());
}

const lastLog = () => api.logs[api.logs.length - 1]?.body;
const setRow = (lift: string, n: number) => within(screen.getByTestId(`set-row-${lift}-Set ${n}`));

/** Day 1 with Bench Press and Deadlift after Squat; the capped Pull-up left out. */
function groupDay(extra: Partial<Record<'Bench Press' | 'Deadlift', object>> = {}) {
  api.pullUp = false;
  api.specs = [row('Squat', 0, { amrap: true }), row('Bench Press', 0, { order: 2 }), row('Deadlift', 0, { order: 3, sets: 2 })];
  api.extraLifts = [
    { lift: 'Bench Press', sets: [], planned: true, ...extra['Bench Press'] },
    { lift: 'Deadlift', sets: [], planned: true, ...extra.Deadlift },
  ];
}

describe('supersets and circuits (#1744)', () => {
  it('shows a group the program plans on one card, round by round, and logs each set in it', async () => {
    groupDay({ 'Bench Press': { group: 'B' }, Deadlift: { group: 'B' } });
    await show();
    // No "on the web" note for any lift.
    expect(screen.queryByText(/Log it on the web for now/)).toBeNull();
    const card = within(screen.getByTestId('group-card-B'));
    expect(card.getByRole('header', { name: 'Superset B' })).toBeTruthy();
    expect(card.getByText('Your program plans these lifts together.')).toBeTruthy();
    // Each lift's name heads its warm-ups, then the rounds: Bench's 3 sets, Deadlift's 2.
    expect(card.getByRole('header', { name: 'Bench Press' })).toBeTruthy();
    expect(card.getByRole('header', { name: 'Deadlift' })).toBeTruthy();
    expect(card.getAllByRole('header', { name: /^Round \d$/ })).toHaveLength(3);
    // In the day's order within a round, as the web shows them.
    const rows = card.getAllByTestId(/^set-row-/).map((r) => r.props.testID);
    expect(rows).toEqual([
      'set-row-Bench Press-Set 1',
      'set-row-Deadlift-Set 1',
      'set-row-Bench Press-Set 2',
      'set-row-Deadlift-Set 2',
      'set-row-Bench Press-Set 3',
    ]);
    // Neither lift has a card of its own.
    expect(screen.queryByTestId('lift-card-Bench Press')).toBeNull();
    expect(screen.queryByTestId('lift-card-Deadlift')).toBeNull();

    fireEvent.press(setRow('Deadlift', 1).getByRole('button', { name: 'Log Deadlift set 1' }));
    expect(await setRow('Deadlift', 1).findByText('✓ Logged 5 × 300 lbs')).toBeTruthy();
    expect(lastLog()).toMatchObject({ lift: 'Deadlift', setNum: 1, setGroup: 'B', plannedWeight: 300 });
  });

  it('logs a lift outside any group without a group', async () => {
    groupDay({ 'Bench Press': { group: 'B' }, Deadlift: { group: 'B' } });
    await show();
    fireEvent.press(setRow('Squat', 1).getByRole('button', { name: 'Log Squat set 1' }));
    await setRow('Squat', 1).findByText('✓ Logged 5 × 300 lbs');
    expect(lastLog()).not.toHaveProperty('setGroup');
  });

  it('says when a program-day group pairs the lifts', async () => {
    groupDay({ 'Bench Press': { group: 'A', dayGroupId: 'g1' }, Deadlift: { group: 'A', dayGroupId: 'g1' } });
    await show();
    const card = within(screen.getByTestId('group-card-A'));
    expect(card.getByRole('header', { name: 'Superset A' })).toBeTruthy();
    expect(card.getByText('Paired for every Day 1 of this program.')).toBeTruthy();
  });

  it('groups lifts paired on the web for this workout, by the tag their logged sets carry', async () => {
    groupDay({
      'Bench Press': { sets: [{ id: 'b1', setNum: 1, weight: 300, reps: 5, amrap: false, notes: '', setGroup: 'C' }], planned: false },
      Deadlift: { sets: [{ id: 'd1', setNum: 1, weight: 300, reps: 5, amrap: false, notes: '', setGroup: 'C' }], planned: false },
    });
    await show();
    const card = within(screen.getByTestId('group-card-C'));
    expect(card.getByRole('header', { name: 'Superset C' })).toBeTruthy();
    // Not the program's: no note says it plans them.
    expect(card.queryByText('Your program plans these lifts together.')).toBeNull();
    fireEvent.press(setRow('Bench Press', 2).getByRole('button', { name: 'Log Bench Press set 2' }));
    await setRow('Bench Press', 2).findByText('✓ Logged 5 × 300 lbs');
    expect(lastLog()).toMatchObject({ lift: 'Bench Press', setNum: 2, setGroup: 'C' });
  });

  it('plans an interval group’s rounds and says how often they start', async () => {
    const timing = { kind: 'interval' as const, seconds: 90, rounds: 4 };
    groupDay({ 'Bench Press': { group: 'B', groupTiming: timing }, Deadlift: { group: 'B', groupTiming: timing } });
    await show();
    const card = within(screen.getByTestId('group-card-B'));
    expect(card.getByText('A round every 90 seconds, 4 rounds.')).toBeTruthy();
    // Each lift runs the rounds the timing names, whatever its row's sets.
    expect(card.getAllByRole('header', { name: /^Round \d$/ })).toHaveLength(4);
  });

  it('sends a group with a time cap to the web, whose clock runs it', async () => {
    await show();
    expect(screen.getByText('In a group with a time cap, whose clock the web runs. Log it on the web for now.')).toBeTruthy();
  });

  it('sends a whole group to the web when one of its lifts goes there', async () => {
    // Deadlift has no row and wasn't added, so the web holds it; Bench is grouped with it.
    api.pullUp = false;
    api.specs = [row('Squat', 0, { amrap: true }), row('Bench Press', 0, { order: 2 })];
    api.extraLifts = [
      { lift: 'Bench Press', sets: [], planned: true, group: 'B' },
      { lift: 'Deadlift', sets: [], planned: false, group: 'B' },
    ];
    await show();
    expect(screen.queryByTestId('group-card-B')).toBeNull();
    expect(screen.getByText(/In a group with a lift the phone can’t log yet/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Log Bench Press on the web' })).toBeTruthy();
    // Squat, outside the group, still logs here.
    expect(screen.getByRole('button', { name: 'Log Squat set 1' })).toBeTruthy();
  });

  it('opens at a group’s next set in round order, not its first lift’s next', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
    const logged = (setNum: number, extra: object = {}) => ({ id: `l${setNum}`, setNum, weight: 300, reps: 5, amrap: false, notes: '', ...extra });
    groupDay({ 'Bench Press': { group: 'B', sets: [logged(1, { setGroup: 'B' })], planned: false }, Deadlift: { group: 'B' } });
    api.squatSets = [1, 2, 3].map((n) => logged(n));
    await show();
    scrollTo.mockClear();
    fireEvent(screen.getByTestId('group-card-B'), 'layout', { nativeEvent: { layout: { x: 0, y: 400, width: 300, height: 100 } } });
    fireEvent(screen.getByTestId('set-row-Bench Press-Set 2'), 'layout', { nativeEvent: { layout: { x: 0, y: 300, width: 300, height: 50 } } });
    expect(scrollTo).not.toHaveBeenCalled();
    // Round 1 isn't done until Deadlift's first set is.
    fireEvent(screen.getByTestId('set-row-Deadlift-Set 1'), 'layout', { nativeEvent: { layout: { x: 0, y: 250, width: 300, height: 50 } } });
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: 634, animated: false }));
  });

  it('labels each round with its group for a screen reader', async () => {
    groupDay({ 'Bench Press': { group: 'B' }, Deadlift: { group: 'B' } });
    await show();
    expect(screen.getByRole('header', { name: 'Superset B, round 1' })).toBeTruthy();
  });
});

describe('complexes (#1496)', () => {
  const COMPLEX: BarbellComplexResponse = {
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

  function complexDay(sets: object[] = []) {
    api.pullUp = false;
    api.specs = [row('Squat', 0, { amrap: true }), row('complex:c1', 0, { order: 2, sets: 2, reps: 1, warmUpPct: '' })];
    api.complexes = [COMPLEX];
    api.extraLifts = [{ lift: 'complex:c1', sets: sets as never, planned: sets.length === 0, complexSlot: 0 }];
  }

  it('plans a complex from its weakest lift and logs a round of it, one set per lift', async () => {
    complexDay();
    await show();
    expect(screen.queryByText(/Log it on the web for now/)).toBeNull();
    const card = within(screen.getByTestId('complex-card-0'));
    expect(card.getByRole('header', { name: 'Bear' })).toBeTruthy();
    expect(card.getByText(/Weights come from Squat’s training max/)).toBeTruthy();
    expect(card.getByText('Planned: 2 rounds at 300 lbs')).toBeTruthy();
    expect(card.getByLabelText('Weight (lbs) for Bear').props.value).toBe('300');

    fireEvent.press(card.getByRole('button', { name: 'Add a round of Bear' }));
    // Said to be unsaved, and Save comes right after the round, before Add a round, so a round
    // added isn't left unsaved below the fold (usability test on #3332).
    expect(card.getByText('Round 1 isn’t saved yet. Check each lift’s reps, then save it.')).toBeTruthy();
    const buttons = card.getAllByRole('button').map((b) => b.props.accessibilityLabel);
    expect(buttons).toContain('Save Bear round');
    expect(buttons).toContain('Add a round of Bear');
    expect(buttons.indexOf('Save Bear round')).toBeLessThan(buttons.indexOf('Add a round of Bear'));
    // Each lift's reps open at the definition's, and can be changed before saving.
    expect(card.getByLabelText('Bear round 1 Squat reps').props.value).toBe('3');
    fireEvent.changeText(card.getByLabelText('Bear round 1 Deadlift reps'), '1');
    fireEvent.press(card.getByRole('button', { name: 'Save Bear round' }));
    expect(await card.findByText('✓ Round 1: Squat × 3, Deadlift × 1 at 300 lbs')).toBeTruthy();
    // The web's bodies: the complex's name and round, at the slot's own place (`complexSetKey`).
    const squat = complexSetKey(0, 1, 0, 2);
    const deadlift = complexSetKey(0, 1, 1, 2);
    expect(api.logs.map((l) => l.body)).toEqual([
      expect.objectContaining({ lift: 'Squat', reps: 3, weight: 300, complex: 'Bear', complexRound: 1, ...squat }),
      expect.objectContaining({ lift: 'Deadlift', reps: 1, weight: 300, complex: 'Bear', complexRound: 1, ...deadlift }),
    ]);
    expect(api.logs[0]?.macrocycleId).toBe('mc-1');
    expect(await card.findByText('Planned: 2 rounds at 300 lbs. 1 of 2 rounds done')).toBeTruthy();
  });

  it('removes a logged round, once confirmed, by deleting its sets', async () => {
    const at = (component: number) => complexSetKey(0, 1, component, 2);
    complexDay([
      { id: 'x1', setNum: at(0)?.setNum, weight: 250, reps: 3, amrap: false, notes: '', lift: 'Squat', complexRound: 1 },
      { id: 'x2', setNum: at(1)?.setNum, weight: 250, reps: 2, amrap: false, notes: '', lift: 'Deadlift', complexRound: 1 },
    ]);
    await show();
    const card = within(screen.getByTestId('complex-card-0'));
    expect(card.getByText('✓ Round 1: Squat × 3, Deadlift × 2 at 250 lbs')).toBeTruthy();
    // The weight opens at the logged one.
    expect(card.getByLabelText('Weight (lbs) for Bear').props.value).toBe('250');
    fireEvent.press(card.getByRole('button', { name: 'Remove Bear round 1' }));
    pressAlert('Remove');
    expect(await card.findByText('Removed round 1.')).toBeTruthy();
    expect(api.deletes).toEqual(['x1', 'x2']);
  });

  it('keeps a round not saved, with the reason, when the save fails', async () => {
    complexDay();
    api.logAnswer = 'offline';
    await show();
    const card = within(screen.getByTestId('complex-card-0'));
    fireEvent.press(card.getByRole('button', { name: 'Add a round of Bear' }));
    fireEvent.press(card.getByRole('button', { name: 'Save Bear round' }));
    expect(await card.findByText('Couldn’t save round 1. Check your connection and try again.')).toBeTruthy();
    expect(card.getByText('Bear round 1, not saved yet')).toBeTruthy();
  });

  it('asks for whole reps from 1 before saving anything', async () => {
    complexDay();
    await show();
    const card = within(screen.getByTestId('complex-card-0'));
    fireEvent.press(card.getByRole('button', { name: 'Add a round of Bear' }));
    fireEvent.changeText(card.getByLabelText('Bear round 1 Squat reps'), '0');
    fireEvent.press(card.getByRole('button', { name: 'Save Bear round' }));
    expect(card.getByText('Each lift’s reps must be a whole number from 1.')).toBeTruthy();
    expect(api.logs).toHaveLength(0);
  });

  it('says so when the complexes can’t be read, and offers nothing to log', async () => {
    complexDay();
    api.complexesFail = true;
    await show();
    const card = within(screen.getByTestId('complex-card-0'));
    expect(card.getByText('This complex was deleted or couldn’t be read, so nothing is planned for it.')).toBeTruthy();
    expect(card.queryByRole('button', { name: /Add a round/ })).toBeNull();
  });

  it('says so, and shows the stored rounds, when a round was already saved elsewhere', async () => {
    complexDay();
    api.logAnswer = 'conflict';
    await show();
    const card = within(screen.getByTestId('complex-card-0'));
    fireEvent.press(card.getByRole('button', { name: 'Add a round of Bear' }));
    fireEvent.press(card.getByRole('button', { name: 'Save Bear round' }));
    expect(await card.findByText('Round 1 of Bear was already saved, maybe on another device. Check the logged rounds, then discard this one.')).toBeTruthy();
    expect(card.getByText('Bear round 1, not saved yet')).toBeTruthy();
  });

  it('sends a save again with the key it was first sent with', async () => {
    complexDay();
    api.logAnswer = 'offline';
    await show();
    const card = within(screen.getByTestId('complex-card-0'));
    fireEvent.press(card.getByRole('button', { name: 'Add a round of Bear' }));
    fireEvent.press(card.getByRole('button', { name: 'Save Bear round' }));
    await card.findByText('Couldn’t save round 1. Check your connection and try again.');
    api.logAnswer = 'ok';
    fireEvent.press(card.getByRole('button', { name: 'Save Bear round' }));
    await card.findByText('✓ Round 1: Squat × 3, Deadlift × 2 at 300 lbs');
    expect(api.logs[0]?.key).toEqual(expect.any(String));
    expect(api.logs[1]?.key).toBe(api.logs[0]?.key);
    expect(api.logs[2]?.key).not.toBe(api.logs[0]?.key);
  });

  it('offers End workout once a round is saved, with sets left', async () => {
    const at = (component: number) => complexSetKey(0, 1, component, 2);
    complexDay([
      { id: 'x1', setNum: at(0)?.setNum, weight: 250, reps: 3, amrap: false, notes: '', lift: 'Squat', complexRound: 1 },
      { id: 'x2', setNum: at(1)?.setNum, weight: 250, reps: 2, amrap: false, notes: '', lift: 'Deadlift', complexRound: 1 },
    ]);
    await show();
    expect(screen.getByRole('button', { name: 'End workout' })).toBeTruthy();
    expect(screen.getByText('0 of 3 sets logged, complex rounds saved.')).toBeTruthy();
  });

  it('doesn’t hold up Finish workout, as on the web', async () => {
    complexDay();
    api.squatSets = [1, 2, 3].map((setNum) => ({ id: `s${setNum}`, setNum, weight: 300, reps: 5, amrap: false, notes: '' }));
    await show();
    expect(screen.getByRole('button', { name: 'Finish workout' })).toBeTruthy();
  });
});
