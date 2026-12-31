import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Alert, AppState, Linking } from 'react-native';

import WorkoutScreen from './app/(authed)/(tabs)/workout';
import { ThemeProvider } from './theme';
import { install, modification, row, SPECS, type WorkoutApi } from './workoutApi.stub';

// The Workout screen's modification toggles and drop or rest-pause stages (#3107), which a lift
// with either used to send to the web: each plans and logs as the web logger does.
// spec: requirement-304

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

const squatSet = (n: number) => within(screen.getByTestId(`set-row-Squat-Set ${n}`));
const squatCard = () => within(screen.getByTestId('lift-card-Squat'));
const lastLog = () => api.logs[api.logs.length - 1]?.body;

/** Presses the button an `Alert.alert` call offers by its text. */
function pressAlert(text: string) {
  const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] ?? [];
  const button = buttons.find((b) => b.text === text);
  if (!button?.onPress) throw new Error(`No alert button ${text}`);
  act(() => button.onPress?.());
}

const PAUSED = modification('m1', 'Paused', 'Squat', { description: 'Two seconds at the bottom.' });
const VEST = modification('m2', 'Vest', 'Squat', { takesAmount: true, defaultAmount: 20 });
const BOX = modification('m3', 'Box', 'Squat', { maxMode: 'own' });

describe('modifications (#1152)', () => {
  it('starts a row’s modifications on, and a set logs with them', async () => {
    api.specs = [row('Squat', 0, { amrap: true, modifications: ['m1'] }), ...SPECS.slice(1)];
    api.modifications = { Squat: [PAUSED] };
    await show();
    // No "on the web" note: the phone logs it (only the stub's capped Pull-up has one).
    expect(screen.getAllByText(/Log it on the web for now/)).toHaveLength(1);
    expect(screen.queryByRole('link', { name: 'Log Squat on the web' })).toBeNull();
    expect(squatCard().getByRole('togglebutton', { name: 'Paused' }).props.accessibilityState).toMatchObject({ checked: true });
    expect(squatCard().getByText('Paused: Two seconds at the bottom.')).toBeTruthy();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    expect(await squatSet(1).findByText('✓ Logged 5 × 300 lbs · Paused')).toBeTruthy();
    expect(lastLog()).toMatchObject({ modifications: ['m1'] });
  });

  it('logs without one the lifter turned off, and with one turned on', async () => {
    api.specs = [row('Squat', 0, { amrap: true, modifications: ['m1'] }), ...SPECS.slice(1)];
    api.modifications = { Squat: [PAUSED, VEST] };
    await show();
    fireEvent.press(squatCard().getByRole('togglebutton', { name: 'Paused' }));
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    await squatSet(1).findByText('✓ Logged 5 × 300 lbs');
    expect(lastLog()).not.toHaveProperty('modifications');
    // A modification that takes an amount opens at its default, which the set sends (#2157).
    fireEvent.press(squatCard().getByRole('togglebutton', { name: 'Vest' }));
    expect(squatCard().getByLabelText('Vest amount (lb)').props.value).toBe('20');
    fireEvent.changeText(squatCard().getByLabelText('Vest amount (lb)'), '25');
    fireEvent.press(squatSet(2).getByRole('button', { name: 'Log Squat set 2' }));
    expect(await squatSet(2).findByText('✓ Logged 5 × 300 lbs · Vest 25 lb')).toBeTruthy();
    expect(lastLog()).toMatchObject({ modifications: ['m2'], modificationAmounts: { m2: 25 } });
  });

  it('starts from the lift’s last logged set’s modifications, as the web does', async () => {
    api.modifications = { Squat: [PAUSED] };
    api.squatSets = [{ id: 's1', setNum: 1, weight: 300, reps: 5, amrap: false, notes: '', modifications: [{ id: 'm1', name: 'Paused' }] }];
    await show();
    expect(squatSet(1).getByText('✓ Logged 5 × 300 lbs · Paused')).toBeTruthy();
    expect(squatCard().getByRole('togglebutton', { name: 'Paused' }).props.accessibilityState).toMatchObject({ checked: true });
  });

  it('plans from a modification’s own max while it is on, and says so (#1153)', async () => {
    api.modifications = { Squat: [BOX] };
    api.ownMaxes = [{ modificationId: 'm3', weight: 200 }];
    await show();
    expect(squatSet(1).getByText('Planned: 5 × 300 lbs')).toBeTruthy();
    fireEvent.press(squatCard().getByRole('togglebutton', { name: 'Box' }));
    expect(squatSet(1).getByText('Planned: 5 × 200 lbs')).toBeTruthy();
    expect(squatCard().getByText("Planned from Box's own max.")).toBeTruthy();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    await squatSet(1).findByText('✓ Logged 5 × 200 lbs · Box');
    expect(lastLog()).toMatchObject({ weight: 200, plannedWeight: 200, modifications: ['m3'] });
  });

  it('adds a modification by name and turns it on', async () => {
    await show();
    fireEvent.press(squatCard().getByRole('button', { name: 'Add a modification to Squat' }));
    fireEvent.press(squatCard().getByRole('button', { name: 'Save modification' }));
    expect(squatCard().getByText('Enter a name.')).toBeTruthy();
    fireEvent.changeText(squatCard().getByLabelText('New Squat modification'), 'Tempo');
    fireEvent.press(squatCard().getByRole('button', { name: 'Save modification' }));
    const chip = await squatCard().findByRole('togglebutton', { name: 'Tempo' });
    expect(chip.props.accessibilityState).toMatchObject({ checked: true });
    expect(api.created).toEqual([{ lift: 'Squat', name: 'Tempo' }]);
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    await squatSet(1).findByText('✓ Logged 5 × 300 lbs · Tempo');
    expect(lastLog()).toMatchObject({ modifications: ['new-1'] });
  });

  it('names the add button with the lift last, so no article comes before it (#3323)', async () => {
    api.specs = [...SPECS, row('Overhead Press', 0, { order: 3 })];
    api.extraLifts = [{ lift: 'Overhead Press', sets: [], planned: true }];
    await show();
    const press = within(screen.getByTestId('lift-card-Overhead Press'));
    expect(press.getByRole('button', { name: 'Add a modification to Overhead Press' })).toBeTruthy();
  });

  it('says so when the modifications can’t be read, and sets log without them', async () => {
    api.specs = [row('Squat', 0, { amrap: true, modifications: ['m1'] }), ...SPECS.slice(1)];
    api.modificationsFail = true;
    await show();
    expect(squatCard().getByText('Modifications didn’t load, so sets log without them.')).toBeTruthy();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    await squatSet(1).findByText('✓ Logged 5 × 300 lbs');
    expect(lastLog()).not.toHaveProperty('modifications');
  });

  it('reads a lift left out of the answer as not loaded, not as one with none', async () => {
    api.specs = [row('Squat', 0, { amrap: true, modifications: ['m1'] }), ...SPECS.slice(1)];
    api.modifications = { Squat: [PAUSED] };
    api.modificationsLeftOut = ['Squat'];
    await show();
    expect(squatCard().getByText('Modifications didn’t load, so sets log without them.')).toBeTruthy();
  });

  it('counts two quick taps, each on the toggles as the one before left them', async () => {
    api.modifications = { Squat: [PAUSED, VEST] };
    await show();
    // Both in one go, before the screen draws again.
    act(() => {
      fireEvent.press(squatCard().getByRole('togglebutton', { name: 'Paused' }));
      fireEvent.press(squatCard().getByRole('togglebutton', { name: 'Vest' }));
    });
    for (const name of ['Paused', 'Vest']) {
      expect(squatCard().getByRole('togglebutton', { name }).props.accessibilityState).toMatchObject({ checked: true });
    }
  });

  it('drops one added on the phone once a later read leaves it out', async () => {
    await show();
    fireEvent.press(squatCard().getByRole('button', { name: 'Add a modification to Squat' }));
    fireEvent.changeText(squatCard().getByLabelText('New Squat modification'), 'Tempo');
    fireEvent.press(squatCard().getByRole('button', { name: 'Save modification' }));
    // On, so the Log below sends it.
    await waitFor(() =>
      expect(squatCard().getByRole('togglebutton', { name: 'Tempo' }).props.accessibilityState).toMatchObject({ checked: true }),
    );
    // Removed elsewhere: the Log is refused, and the read after it no longer has it.
    api.modifications = { Squat: [] };
    api.logAnswer = 'no-such-modification';
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    // A boolean, not `expect(element).toBeNull()`: each failed check of that prints the element's
    // whole React fiber, about 1.6 s here, which holds up the screen's own read until the wait
    // runs out (#3262).
    await waitFor(() => expect(squatCard().queryByRole('togglebutton', { name: 'Tempo' }) === null).toBe(true), { timeout: 5000 });
  });

  it('changes a logged set’s modifications from its Edit', async () => {
    api.modifications = { Squat: [PAUSED] };
    api.squatSets = [{ id: 's1', setNum: 1, weight: 300, reps: 5, amrap: false, notes: '', modifications: [{ id: 'm1', name: 'Paused' }] }];
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    fireEvent.press(squatSet(1).getByRole('togglebutton', { name: 'Paused' }));
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Save Squat set 1' }));
    await waitFor(() => expect(api.edits).toHaveLength(1));
    expect(api.edits[0]?.body).toEqual({ weight: 300, reps: 5, modifications: [] });
  });

  it('leaves an edit’s modifications out of the save when they didn’t change', async () => {
    api.modifications = { Squat: [PAUSED] };
    api.squatSets = [{ id: 's1', setNum: 1, weight: 300, reps: 5, amrap: false, notes: '', modifications: [{ id: 'm1', name: 'Paused' }] }];
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 reps'), '6');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Save Squat set 1' }));
    await waitFor(() => expect(api.edits).toHaveLength(1));
    expect(api.edits[0]?.body).toEqual({ weight: 300, reps: 6 });
  });
});

describe('drop and rest-pause sets (#1741)', () => {
  const DROP = { style: 'drop' as const, stages: 1, reps: null, dropPct: 20, rule: 'first' as const };

  it('opens the last set at its planned drop, asks for its reps, and logs the stages', async () => {
    api.specs = [row('Squat', 0, { amrap: true, lastSet: DROP }), ...SPECS.slice(1)];
    await show();
    expect(screen.queryByRole('link', { name: 'Log Squat on the web' })).toBeNull();
    expect(squatSet(3).getByLabelText('Squat set 3 drop 1 weight in lbs').props.value).toBe('240');
    // Only the last set has the plan's drop.
    expect(squatSet(1).queryByLabelText('Squat set 1 drop 1 weight in lbs')).toBeNull();
    fireEvent.press(squatSet(3).getByRole('button', { name: 'Log Squat set 3' }));
    expect(await squatSet(3).findByText('Enter reps for drop 1.')).toBeTruthy();
    expect(api.logs).toHaveLength(0);
    fireEvent.changeText(squatSet(3).getByLabelText('Squat set 3 drop 1 reps'), '8');
    // Typing the reps clears the message, and the button is Log again.
    expect(squatSet(3).queryByText('Enter reps for drop 1.')).toBeNull();
    fireEvent.press(squatSet(3).getByRole('button', { name: 'Log Squat set 3' }));
    expect(await squatSet(3).findByText('✓ Logged 5 × 300 lbs, then 240 lbs × 8')).toBeTruthy();
    expect(lastLog()).toMatchObject({ setNum: 3, setStyle: 'drop', stages: [{ weight: 240, reps: 8 }] });
  });

  it('adds a drop to any set, starting one increment under it', async () => {
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Add a drop or rest-pause to Squat set 1' }));
    pressAlert('Drop');
    expect(await squatSet(1).findByLabelText('Squat set 1 drop 1 weight in lbs')).toBeTruthy();
    expect(squatSet(1).getByLabelText('Squat set 1 drop 1 weight in lbs').props.value).toBe('295');
    // A set takes one style: the next stage is another drop, with no question.
    expect(squatSet(1).getByRole('button', { name: 'Add a drop to Squat set 1' })).toBeTruthy();
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 drop 1 reps'), '6');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    await squatSet(1).findByText('✓ Logged 5 × 300 lbs, then 295 lbs × 6');
    expect(lastLog()).toMatchObject({ setStyle: 'drop', stages: [{ weight: 295, reps: 6 }] });
  });

  it('adds a rest-pause at the set’s weight, with its rest', async () => {
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Add a drop or rest-pause to Squat set 1' }));
    pressAlert('Rest-pause');
    expect(await squatSet(1).findByText(/Rest-pause 1/)).toBeTruthy();
    expect(squatSet(1).queryByLabelText('Squat set 1 rest-pause 1 weight in lbs')).toBeNull();
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 rest-pause 1 reps'), '3');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    await waitFor(() => expect(api.logs).toHaveLength(1));
    expect(lastLog()).toMatchObject({ setStyle: 'rest_pause', stages: [{ weight: 300, reps: 3 }] });
  });

  it('removes a stage, and a set with none left logs as one stage', async () => {
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Add a drop or rest-pause to Squat set 1' }));
    pressAlert('Drop');
    fireEvent.press(await squatSet(1).findByRole('button', { name: 'Remove Squat set 1 drop 1' }));
    expect(squatSet(1).queryByLabelText('Squat set 1 drop 1 reps')).toBeNull();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    await squatSet(1).findByText('✓ Logged 5 × 300 lbs');
    expect(lastLog()).not.toHaveProperty('setStyle');
  });

  it('keeps a planned drop’s fields in place while another set logs', async () => {
    api.specs = [row('Squat', 0, { amrap: true, lastSet: DROP }), ...SPECS.slice(1)];
    await show();
    const reps = squatSet(3).getByLabelText('Squat set 3 drop 1 reps');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Log Squat set 1' }));
    await squatSet(1).findByText('✓ Logged 5 × 300 lbs');
    // The same field, not one made again, so one the lifter is in keeps its focus and keyboard.
    expect(squatSet(3).getByLabelText('Squat set 3 drop 1 reps')).toBe(reps);
  });

  it('keeps an edit’s stages to log again when the set was removed elsewhere', async () => {
    api.squatSets = [
      { id: 's1', setNum: 1, weight: 300, reps: 5, amrap: false, notes: '', setStyle: 'drop', stages: [{ weight: 240, reps: 8 }] },
    ];
    await show();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    fireEvent.changeText(squatSet(1).getByLabelText('Squat set 1 drop 1 reps'), '7');
    api.changeAnswer = 'gone';
    api.squatSets = [];
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Save Squat set 1' }));
    expect(await squatSet(1).findByText('This set was removed elsewhere. Log it again to keep these values.')).toBeTruthy();
    await waitFor(() => expect(squatSet(1).queryByText(/Logged/) === null).toBe(true));
    expect(squatSet(1).getByLabelText('Squat set 1 drop 1 reps').props.value).toBe('7');
    expect(squatSet(1).getByLabelText('Squat set 1 drop 1 weight in lbs').props.value).toBe('240');
  });

  it('edits a logged drop set’s stages, and removing them all clears them', async () => {
    api.squatSets = [
      { id: 's1', setNum: 1, weight: 300, reps: 5, amrap: false, notes: '', setStyle: 'drop', stages: [{ weight: 240, reps: 8 }] },
    ];
    await show();
    expect(squatSet(1).getByText('✓ Logged 5 × 300 lbs, then 240 lbs × 8')).toBeTruthy();
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Edit Squat set 1' }));
    expect(squatSet(1).getByLabelText('Squat set 1 drop 1 reps').props.value).toBe('8');
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Remove Squat set 1 drop 1' }));
    fireEvent.press(squatSet(1).getByRole('button', { name: 'Save Squat set 1' }));
    await waitFor(() => expect(api.edits).toHaveLength(1));
    expect(api.edits[0]?.body).toEqual({ weight: 300, reps: 5, setStyle: null, stages: null });
  });
});
