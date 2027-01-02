import type { AlertButton } from 'react-native';
import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, Linking } from 'react-native';

import { focusBlock, focusPlan, planGroup, planItem } from '../../packages/view-models/src/focusPlanFixture.test-support';
import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import HomeScreen from './app/(authed)/(tabs)/index';
import WorkoutDetailScreen, { REFRESH_FAILED } from './app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/index';
import RootLayout from './app/_layout';
import { WORKOUT_CHANGED_MESSAGE } from './lib/manageLifts';
import { install, PROGRAM, row, type WorkoutApi } from './workoutApi.stub';

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));

// The workout detail screen's focus work, Reschedule, Use a logged workout and duplicate-lift
// advisory (#3438), over the workout screen's stubbed API: workout 2 is an upcoming Deadlift with
// nothing logged, and workout 1 today's Squat and Pull-up.

// spec: requirement-364

let api: WorkoutApi;
/** The lifts the workout read says are listed twice. */
let duplicates: string[] | undefined;
/** Each write the screen sent: its method, path, body and macrocycle id. */
let writes: { method: string; path: string; body: unknown; macrocycleId: string | null }[];
/** A refusal whose message is written for the lifter, which the screen shows as it is. */
const REFUSAL = 'Workout 2 has sets logged now, so nothing was moved.';
/** How the next write answers: `'held'` answers once `release` is called. */
let answer: 'ok' | 'refused' | 'macrocycle-moved' | 'held';
let release: () => void;
/** The macrocycle the workout read says the workout is in now, when not the first. */
let movedTo: number | undefined;

beforeEach(() => {
  api = install();
  duplicates = undefined;
  writes = [];
  answer = 'ok';
  movedTo = undefined;
  const stub = global.fetch;
  global.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (method !== 'GET' && /\/workouts\/\d+\/(reschedule|attach|lift-overrides)$/.test(url)) {
      writes.push({
        method,
        path: new URL(url).pathname.replace(/^.*\/macrocycles\//, '/macrocycles/'),
        body: JSON.parse(String(init?.body)),
        macrocycleId: new Headers(init?.headers).get('X-Macrocycle-Id'),
      });
      if (answer === 'refused') return new Response(JSON.stringify({ statusCode: 409, code: 'workout-has-sets', message: REFUSAL }), { status: 409 });
      if (answer === 'macrocycle-moved') return new Response(JSON.stringify({ statusCode: 409, code: 'macrocycle-moved', message: 'Reload the page.' }), { status: 409 });
      if (answer === 'held') await new Promise<void>((resolve) => (release = resolve));
      return new Response(null, { status: 204 });
    }
    const response = await stub(input as RequestInfo, init);
    if ((duplicates || movedTo) && method === 'GET' && /\/programs\/[^/]+\/workouts\/\d+$/.test(url) && response.ok) {
      const workout = (await response.json()) as Record<string, unknown>;
      const changed = { ...workout, ...(duplicates ? { duplicateLifts: duplicates } : {}), ...(movedTo ? { macrocycleNum: movedTo } : {}) };
      return new Response(JSON.stringify(changed), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return response;
  }) as typeof fetch;
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings },
  '(authed)/(tabs)/_layout': TabsLayout,
  '(authed)/(tabs)/index': HomeScreen,
  '(authed)/(tabs)/workout': () => null,
  '(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/index': WorkoutDetailScreen,
  '(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/lift/[lift]': () => null,
};

async function openDetail(workoutNum: number) {
  const router = renderRouter(ROUTES, { initialUrl: `/macrocycle/1/workout/${workoutNum}` });
  await screen.findByTestId('workout-detail-header');
  return router;
}

/** The test ids of the screen's lift cards, top to bottom. */
const liftOrder = () => screen.getAllByTestId(/^(lift-\d+-|focus-lift-)/).map((el) => String(el.props.testID));

describe('focus work on the workout detail screen (#3438)', () => {
  it('lists the day’s focus work after the planned lifts, with the summary against the guide', async () => {
    api.focusPlan = focusPlan({ program: PROGRAM, plannedLifts: ['Deadlift'] });
    await openDetail(2);
    const summary = within(await screen.findByTestId('workout-summary'));
    expect(summary.getByText('Planned: 5 sets')).toBeTruthy();
    expect(summary.getByText('Focus: 6 sets / 9 guide')).toBeTruthy();
    expect(summary.getByText('Focus time: 10 min / 20 guide')).toBeTruthy();
    expect(summary.getByText('Focus work placement: After')).toBeTruthy();
    const focus = within(screen.getByTestId('focus-module'));
    expect(focus.getByText('Focus work')).toBeTruthy();
    expect(focus.getByText('Shoulders')).toBeTruthy();
    expect(focus.getByText('How lifts are chosen today: Rules')).toBeTruthy();
    expect(focus.getByText('Lateral Raise')).toBeTruthy();
    expect(focus.getByText('Face Pull')).toBeTruthy();
    expect(focus.getAllByText('3 × 10–12')).toHaveLength(2);
    expect(focus.getAllByText('10–12 reps @ 25 lbs')).toHaveLength(6);
    // The placement is After, so the planned Deadlift comes first.
    expect(liftOrder()[0]).toBe('lift-0-Deadlift');
    expect(liftOrder().slice(1)).toEqual([expect.stringMatching(/^focus-lift-f:b-shoulders:/), expect.stringMatching(/^focus-lift-f:b-shoulders:/)]);
    expect(screen.queryByText(/Focus work couldn’t load/)).toBeNull();
  });

  it('puts focus work first when it goes before, and mixes it in when interleaved', async () => {
    api.focusPlan = focusPlan({ program: PROGRAM, dayState: { modes: {}, picks: {}, trims: {}, placement: 'before', order: null, dismissed: false } });
    await openDetail(2);
    await screen.findByTestId('focus-module');
    expect(liftOrder()[2]).toBe('lift-0-Deadlift');
    expect(screen.getByText('Focus work placement: Before')).toBeTruthy();
  });

  it('mixes focus lifts in after each planned lift when interleaved, each saying its block', async () => {
    api.nextLifts = [
      { lift: 'Deadlift', sets: [], planned: true },
      { lift: 'Bench Press', sets: [], planned: true },
    ];
    api.specs = [...api.specs, row('Bench Press', 2, { order: 2 })];
    api.focusPlan = focusPlan({ program: PROGRAM, dayState: { modes: {}, picks: {}, trims: {}, placement: 'interleave', order: null, dismissed: false } });
    await openDetail(2);
    const order = within(await screen.findByTestId('order-module'));
    expect(order.getByText('Today’s order')).toBeTruthy();
    expect(screen.getByText('Focus work placement: Interleave')).toBeTruthy();
    expect(liftOrder().map((id) => id.replace(/:.*$/, ''))).toEqual(['lift-0-Deadlift', 'focus-lift-f', 'lift-1-Bench Press', 'focus-lift-f']);
    expect(order.getAllByText('Shoulders')).toHaveLength(2);
  });

  it('says why a pool lift is out today and notes a reduced one', async () => {
    api.focusPlan = focusPlan({
      program: PROGRAM,
      groups: [
        planGroup({
          block: focusBlock({ area: 'Back' }),
          items: [planItem('Face Pull', 2, { reducedFrom: 3 })],
          overlap: { lifts: ['Deadlift'], mode: 'reduce' },
          skipped: [{ lift: 'Lateral Raise', reason: 'rotation', detail: '' }],
        }),
      ],
    });
    await openDetail(2);
    const focus = within(await screen.findByTestId('focus-module'));
    expect(focus.getByText('Deadlift trains back today, so one set fewer per lift.')).toBeTruthy();
    expect(focus.getByText(/skipped: rotation, up on another day/)).toBeTruthy();
    expect(focus.getByText('Reduced 3 → 2 sets: Deadlift trains back today')).toBeTruthy();
  });

  it('says so when the focus work can’t load, and lists the planned lifts', async () => {
    api.focusPlan = 'fails';
    await openDetail(2);
    expect(await screen.findByText('Focus work couldn’t load, so only the planned lifts are shown.')).toBeTruthy();
    expect(screen.getByText('Planned Lifts')).toBeTruthy();
    expect(screen.getByTestId('lift-0-Deadlift')).toBeTruthy();
    expect(screen.queryByTestId('focus-module')).toBeNull();
  });

  it('says so when the focus work takes too long, and lists the planned lifts', async () => {
    api.focusPlan = 'hangs';
    // The screen waits out the focus read's 3 s before it shows the workout.
    renderRouter(ROUTES, { initialUrl: '/macrocycle/1/workout/2' });
    expect(await screen.findByText('Focus work couldn’t load, so only the planned lifts are shown.', {}, { timeout: 6000 })).toBeTruthy();
    expect(screen.getByTestId('lift-0-Deadlift')).toBeTruthy();
    expect(console.warn).toHaveBeenCalledWith('[workout] focus plan read slow, showing planned lifts only');
  });

  it('says so when the focus work has a shape this build doesn’t know', async () => {
    const plan = focusPlan({ program: PROGRAM });
    api.focusPlan = { ...plan, dayState: { ...plan.dayState, placement: 'sideways' as never } };
    await openDetail(2);
    expect(await screen.findByText('Focus work couldn’t load, so only the planned lifts are shown.')).toBeTruthy();
    expect(screen.queryByTestId('focus-module')).toBeNull();
  });

  it('lists only the planned lifts with no focus block active', async () => {
    await openDetail(2);
    expect(await screen.findByText('Planned Lifts')).toBeTruthy();
    expect(screen.queryByTestId('focus-module')).toBeNull();
    expect(screen.queryByText(/Focus work couldn’t load/)).toBeNull();
  });
});

describe('Reschedule (#3438)', () => {
  const open = async () => {
    const router = await openDetail(2);
    fireEvent.press(await screen.findByRole('button', { name: 'Reschedule' }));
    return router;
  };

  it('moves the workout to the typed day and says so', async () => {
    await open();
    expect(screen.getByText('Move this workout to a different day. Lifts stay the same.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('New date (YYYY-MM-DD)'), '2027-02-03');
    fireEvent.press(screen.getByRole('button', { name: 'Move' }));
    expect(await screen.findByText('Workout moved to 2027-02-03.')).toBeTruthy();
    expect(writes).toEqual([{ method: 'PATCH', path: '/macrocycles/1/workouts/2/reschedule', body: { newDate: '2027-02-03' }, macrocycleId: 'mc-1' }]);
    expect(screen.queryByLabelText('New date (YYYY-MM-DD)')).toBeNull();
  });

  it('won’t move to a day that isn’t a date', async () => {
    await open();
    fireEvent.changeText(screen.getByLabelText('New date (YYYY-MM-DD)'), '2027-02-30');
    expect(screen.getByText('Enter a date as YYYY-MM-DD, such as 2026-01-31.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Move' })).toBeDisabled();
    fireEvent.press(screen.getByRole('button', { name: 'Move' }));
    expect(writes).toEqual([]);
  });

  it('shows a refused move’s message and keeps the form', async () => {
    answer = 'refused';
    await open();
    fireEvent.changeText(screen.getByLabelText('New date (YYYY-MM-DD)'), '2027-09-01');
    fireEvent.press(screen.getByRole('button', { name: 'Move' }));
    expect(await screen.findByText(REFUSAL)).toBeTruthy();
    expect(screen.getByLabelText('New date (YYYY-MM-DD)')).toBeTruthy();
  });

  it('reads the workout again when its macrocycle changed, and says nothing was saved', async () => {
    answer = 'macrocycle-moved';
    await open();
    fireEvent.changeText(screen.getByLabelText('New date (YYYY-MM-DD)'), '2027-02-03');
    fireEvent.press(screen.getByRole('button', { name: 'Move' }));
    expect(await screen.findByText(WORKOUT_CHANGED_MESSAGE)).toBeTruthy();
  });

  it('still says nothing was saved once the workout opens in its new macrocycle', async () => {
    answer = 'macrocycle-moved';
    const router = await open();
    movedTo = 2;
    fireEvent.changeText(screen.getByLabelText('New date (YYYY-MM-DD)'), '2027-02-03');
    fireEvent.press(screen.getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(router.getPathname()).toBe('/macrocycle/2/workout/2'));
    expect(await screen.findByText(WORKOUT_CHANGED_MESSAGE)).toBeTruthy();
  });

  it('says when the screen couldn’t show the saved change', async () => {
    await open();
    api.readFails = true;
    fireEvent.changeText(screen.getByLabelText('New date (YYYY-MM-DD)'), '2027-02-03');
    fireEvent.press(screen.getByRole('button', { name: 'Move' }));
    expect(await screen.findByText(`Workout moved to 2027-02-03. ${REFRESH_FAILED}`)).toBeTruthy();
    expect(console.warn).toHaveBeenCalledWith('[workout] read failed', expect.anything());
  });
});

describe('Use a workout you already logged (#3438)', () => {
  const OTHER = '9c1b2a3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
  beforeEach(() => {
    api.programs = [
      { id: PROGRAM, name: 'My Strength Program' },
      { id: OTHER, name: 'Summer Block' },
    ];
    api.attachable = [
      { macrocycleId: 'nc-1', program: 'non-cycle', macrocycleNum: 1, workoutNum: 4, date: '2026-12-14', sets: 3 },
      { macrocycleId: 'mc-9', program: OTHER, macrocycleNum: 2, workoutNum: 7, date: '2026-12-10', sets: 1 },
    ];
  });

  it('moves the chosen workout in after a confirmation that says where it belongs now', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons?: AlertButton[]) => {
      buttons?.find((b) => b.text === 'Move')?.onPress?.();
    });
    await openDetail(2);
    fireEvent.press(await screen.findByRole('button', { name: 'Use a workout you already logged' }));
    expect(screen.getByText(/the phone doesn’t ask yet\.$/)).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Dec 14, 2026 · 3 sets · a non-cycle workout, in no macrocycle', checked: true })).toBeTruthy();
    fireEvent.press(screen.getByRole('radio', { name: 'Dec 10, 2026 · 1 set · workout 7 of Summer Block macrocycle 2' }));
    fireEvent.press(screen.getByRole('button', { name: 'Move into this workout' }));
    expect(alert.mock.calls[0]?.[1]).toBe(
      'Move 1 set logged on Dec 10, 2026 into workout 2? That workout is workout 7 of Summer Block macrocycle 2 now; after the move it is part of this macrocycle and gone from there.',
    );
    expect(await screen.findByText('Moved 1 set into workout 2.')).toBeTruthy();
    expect(writes).toEqual([
      { method: 'POST', path: '/macrocycles/1/workouts/2/attach', body: { sourceMacrocycleId: 'mc-9', sourceWorkoutNum: 7 }, macrocycleId: 'mc-1' },
    ]);
  });

  it('keeps the chosen workout when the list is read again in another order', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    duplicates = ['Deadlift'];
    await openDetail(2);
    fireEvent.press(await screen.findByRole('button', { name: 'Use a workout you already logged' }));
    fireEvent.press(screen.getByRole('radio', { name: 'Dec 10, 2026 · 1 set · workout 7 of Summer Block macrocycle 2' }));
    // Another write reads the workout again, which lists the workouts the other way round.
    api.attachable = api.attachable === 'fails' ? [] : [...api.attachable].reverse();
    fireEvent.press(within(screen.getByTestId('duplicate-lifts')).getByRole('button', { name: 'Leave Deadlift as-is' }));
    expect(await screen.findByText('Deadlift left as it is.')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByRole('radio')[0]?.props.accessibilityLabel).toMatch(/^Dec 10/));
    expect(screen.getByRole('radio', { name: 'Dec 10, 2026 · 1 set · workout 7 of Summer Block macrocycle 2', checked: true })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Move into this workout' }));
    expect(alert.mock.calls[0]?.[1]).toMatch(/^Move 1 set logged on Dec 10, 2026/);
  });

  it('names another program by its id when the program names can’t be read', async () => {
    api.programs = null;
    await openDetail(2);
    fireEvent.press(await screen.findByRole('button', { name: 'Use a workout you already logged' }));
    expect(screen.getByRole('radio', { name: `Dec 10, 2026 · 1 set · workout 7 of ${OTHER} macrocycle 2` })).toBeTruthy();
    expect(console.warn).toHaveBeenCalledWith('[workout] custom programs read failed, naming programs by id', expect.anything());
  });

  it('sends nothing when the confirmation is cancelled', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons?: AlertButton[]) => {
      buttons?.find((b) => b.text === 'Cancel')?.onPress?.();
    });
    await openDetail(2);
    fireEvent.press(await screen.findByRole('button', { name: 'Use a workout you already logged' }));
    fireEvent.press(screen.getByRole('button', { name: 'Move into this workout' }));
    expect(writes).toEqual([]);
  });

  it('shows a refused move’s message', async () => {
    answer = 'refused';
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons?: AlertButton[]) => {
      buttons?.find((b) => b.text === 'Move')?.onPress?.();
    });
    await openDetail(2);
    fireEvent.press(await screen.findByRole('button', { name: 'Use a workout you already logged' }));
    fireEvent.press(screen.getByRole('button', { name: 'Move into this workout' }));
    expect(await screen.findByText(REFUSAL)).toBeTruthy();
  });

  it('isn’t offered on a workout with a set logged, nor when none could move in', async () => {
    api.squatSets = [{ id: 'r-1', setNum: 1, weight: 195, reps: 5, amrap: false, notes: '' }];
    await openDetail(1);
    await screen.findByRole('button', { name: 'Reschedule' });
    expect(screen.queryByRole('button', { name: 'Use a workout you already logged' })).toBeNull();
  });

  it('offers no logged workout when they can’t be read', async () => {
    api.attachable = 'fails';
    await openDetail(2);
    await screen.findByRole('button', { name: 'Reschedule' });
    expect(screen.queryByRole('button', { name: 'Use a workout you already logged' })).toBeNull();
  });
});

describe('a lift listed twice (#3438)', () => {
  beforeEach(() => {
    duplicates = ['Deadlift'];
    api.nextLifts = [
      { lift: 'Deadlift', sets: [], planned: true },
      { lift: 'Deadlift', sets: [], planned: true },
    ];
  });

  it.each([
    ['Combine Deadlift', 'combine', 'Deadlift combined into one.'],
    ['Leave Deadlift as-is', 'keep', 'Deadlift left as it is.'],
  ])('%s saves the answer as a lift override', async (button, action, said) => {
    await openDetail(2);
    const advisory = within(await screen.findByTestId('duplicate-lifts'));
    expect(
      advisory.getByText('Deadlift is listed more than once, and the program doesn’t plan it that way. Combine them into one, or leave them as they are?'),
    ).toBeTruthy();
    duplicates = undefined;
    fireEvent.press(advisory.getByRole('button', { name: button }));
    expect(await screen.findByText(said)).toBeTruthy();
    expect(writes).toEqual([{ method: 'POST', path: '/macrocycles/1/workouts/2/lift-overrides', body: { action, lift: 'Deadlift' }, macrocycleId: 'mc-1' }]);
    // Read again, the API no longer lists it.
    await waitFor(() => expect(screen.queryByTestId('duplicate-lifts') === null).toBe(true));
  });

  it('shows a refused answer’s message', async () => {
    answer = 'refused';
    await openDetail(2);
    fireEvent.press(within(await screen.findByTestId('duplicate-lifts')).getByRole('button', { name: 'Combine Deadlift' }));
    expect(await screen.findByText(REFUSAL)).toBeTruthy();
  });
});

describe('the screen’s writes (#3438)', () => {
  beforeEach(() => {
    duplicates = ['Deadlift'];
  });

  it('runs one write at a time across its forms', async () => {
    answer = 'held';
    await openDetail(2);
    fireEvent.press(await screen.findByRole('button', { name: 'Reschedule' }));
    fireEvent.changeText(screen.getByLabelText('New date (YYYY-MM-DD)'), '2027-02-03');
    fireEvent.press(screen.getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    const combine = within(screen.getByTestId('duplicate-lifts')).getByRole('button', { name: 'Combine Deadlift' });
    expect(combine).toBeDisabled();
    fireEvent.press(combine);
    expect(writes).toHaveLength(1);
    release();
    expect(await screen.findByText('Workout moved to 2027-02-03.')).toBeTruthy();
  });

  it('drops what the last write said when the next one starts', async () => {
    await openDetail(2);
    fireEvent.press(await screen.findByRole('button', { name: 'Reschedule' }));
    fireEvent.changeText(screen.getByLabelText('New date (YYYY-MM-DD)'), '2027-02-03');
    fireEvent.press(screen.getByRole('button', { name: 'Move' }));
    expect(await screen.findByText('Workout moved to 2027-02-03.')).toBeTruthy();
    answer = 'refused';
    fireEvent.press(within(screen.getByTestId('duplicate-lifts')).getByRole('button', { name: 'Combine Deadlift' }));
    expect(await screen.findByText(REFUSAL)).toBeTruthy();
    expect(screen.queryByText('Workout moved to 2027-02-03.')).toBeNull();
  });
});
