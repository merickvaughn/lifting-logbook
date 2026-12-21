import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BarbellComplexResponse, LiftRecordResponse, NonCycleWorkoutResponse } from '@lifting-logbook/types';
import NonCycleWorkout from './NonCycleWorkout';
import { readNonCycleMaxReset } from './actions';
import {
  createBarbellComplex,
  createLiftRecord,
  createNonCycleWorkout,
  deleteLiftRecord,
  fetchBarbellComplexes,
  fetchNonCycleReference,
  fetchSavedGroups,
} from '@/lib/client-api';
import { timerStorage } from '@/lib/timerSettings';
import { settleTimerStorage } from '@/lib/__tests__/support/settleTimerStorage';
import { localToday } from '@/lib/calendarDay';

const mockRefresh = jest.fn();
const mockPathname = jest.fn(() => '/non-cycle/new');
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: mockRefresh }),
  usePathname: () => mockPathname(),
}));
jest.mock('@/lib/client-api', () => ({
  createBarbellComplex: jest.fn(),
  fetchBarbellComplexes: jest.fn(),
  fetchSavedGroups: jest.fn(),
  createLiftRecord: jest.fn(),
  createNonCycleWorkout: jest.fn(),
  deleteLiftRecord: jest.fn(),
  deleteNonCycleWorkout: jest.fn(),
  fetchNonCycleReference: jest.fn(),
  updateLiftRecord: jest.fn(),
}));
// Finish workout's server action; NonCycleWorkout.finish.test.tsx covers it (#1719).
jest.mock('./actions', () => ({ readNonCycleMaxReset: jest.fn() }));
// The timer's sounds and wake lock reach for browser APIs jsdom lacks.
jest.mock('@/lib/timerAlerts', () => ({
  playSound: jest.fn(),
  supportsAudioSession: jest.fn(() => false),
  buzz: jest.fn(),
  requestWakeLock: jest.fn(async () => null),
  releaseWakeLock: jest.fn(async () => undefined),
}));

const COMPLEX: BarbellComplexResponse = {
  id: '83aef6b9-3daa-4399-a09a-0328c6de6712',
  name: 'Row, Clean, Press, Front Squat',
  components: [
    { lift: 'Barbell Row', reps: 8, name: 'Barbell Row' },
    { lift: 'Power Clean', reps: 8, name: 'Power Clean' },
    { lift: 'Push Press', reps: 8, name: 'Push Press' },
    { lift: 'Front Squat', reps: 8, name: 'Front Squat' },
  ],
  interval: { workSeconds: 60, restSeconds: 30, rounds: 10 },
  trainingMax: 67.5,
  createdAt: '2026-12-03T00:00:00.000Z',
};
const UNTIMED: BarbellComplexResponse = {
  ...COMPLEX,
  id: 'c-bear',
  name: 'Bear',
  interval: null,
  trainingMax: null,
};

let nextId = 0;
/** The record the API returns for a set the card sends. */
function stored(fields: Partial<LiftRecordResponse>): LiftRecordResponse {
  return {
    id: `r${++nextId}`,
    program: 'non-cycle',
    macrocycleNum: 1,
    workoutNum: 7,
    date: '2026-12-03',
    lift: 'Barbell Row',
    setNum: 1,
    weight: 67.5,
    reps: 8,
    notes: '',
    ...fields,
  };
}

function renderWorkout(workout: NonCycleWorkoutResponse | null, complexes = [COMPLEX, UNTIMED]) {
  // + Group reads the lifter's complexes when it opens.
  (fetchBarbellComplexes as jest.Mock).mockResolvedValue(complexes);
  (fetchSavedGroups as jest.Mock).mockResolvedValue([]);
  return render(
    <NonCycleWorkout program="5-3-1" catalog={['Squat']} complexes={complexes} customLifts={[]} demoLinks={[]} unit="lbs" workout={workout} />,
  );
}

async function addComplex(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name: '+ Group' }));
  const saved = await screen.findByRole('list', { name: 'Saved complexes' });
  await user.click(within(saved).getByRole('button', { name }));
}

describe('NonCycleWorkout — barbell complexes (#1571)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    (fetchNonCycleReference as jest.Mock).mockResolvedValue({ lift: 'Squat', reference: null });
  });

  it('adds a complex as a card with one weight, at its own max, its timing and a round counter', async () => {
    const user = userEvent.setup();
    renderWorkout(null);

    await addComplex(user, 'Row, Clean, Press, Front Squat');

    const card = within(screen.getByRole('region', { name: 'Row, Clean, Press, Front Squat' }));
    expect(card.getByLabelText('Weight (lbs) for Row, Clean, Press, Front Squat')).toHaveValue(67.5);
    expect(card.getByText('Training max: 67.5 lbs, the complex’s own')).toBeInTheDocument();
    expect(card.getByText('Intervals: 60 s work, 30 s rest, up to 10 rounds')).toBeInTheDocument();
    expect(card.getByRole('button', { name: 'Add a round of Row, Clean, Press, Front Squat' })).toBeInTheDocument();
    // + Group replaced "Add a complex" (#1745), says what it added, and moves focus to its card.
    expect(screen.queryByLabelText('Add a complex')).not.toBeInTheDocument();
    expect(screen.getByText('Added Row, Clean, Press, Front Squat as a complex.')).toBeInTheDocument();
    expect(card.getByRole('heading', { name: COMPLEX.name })).toHaveFocus();
    // Picking it again adds no second card.
    await addComplex(user, COMPLEX.name);
    expect(screen.getAllByRole('region', { name: COMPLEX.name })).toHaveLength(1);
  });

  it('makes a new complex in + Group, saved to the lifter’s complexes, and gives it a card (#1745)', async () => {
    const user = userEvent.setup();
    const made = { ...UNTIMED, id: 'c-new', name: 'Front Squat and Push Press' };
    (createBarbellComplex as jest.Mock).mockResolvedValue({ ok: true, data: made });
    renderWorkout(null, []);

    await user.click(screen.getByRole('button', { name: '+ Group' }));
    await user.click(screen.getByRole('button', { name: 'New group' }));
    for (const lift of ['Front Squat', 'Push Press']) {
      await user.selectOptions(screen.getByLabelText('Another lift'), lift);
      await user.click(screen.getByRole('button', { name: 'Add lift' }));
    }
    await user.click(screen.getByLabelText('One bar, one weight for every lift?'));
    await user.click(screen.getByRole('button', { name: 'Add complex' }));

    expect(await screen.findByRole('region', { name: made.name })).toBeInTheDocument();
    expect(createBarbellComplex).toHaveBeenCalledWith({
      name: 'Front Squat and Push Press',
      components: [
        { lift: 'Front Squat', reps: 5 },
        { lift: 'Push Press', reps: 5 },
      ],
    });
  });

  it('starts the workout with the first round’s first set, then saves the rest into it, each tagged with the complex and round', async () => {
    const user = userEvent.setup();
    const today = localToday();
    (createNonCycleWorkout as jest.Mock).mockImplementation(async (first: Record<string, unknown>) => ({
      workoutNum: 7,
      date: today,
      macrocycleId: 'mc-non-cycle',
      records: [stored({ ...first, date: today })],
    }));
    (createLiftRecord as jest.Mock).mockImplementation(async (_program: string, request: Record<string, unknown>) =>
      stored({ ...request }),
    );
    const replaceState = jest.spyOn(window.history, 'replaceState');
    renderWorkout(null);

    await addComplex(user, 'Row, Clean, Press, Front Squat');
    await user.click(screen.getByRole('button', { name: 'Add a round of Row, Clean, Press, Front Squat' }));
    await user.click(screen.getByRole('button', { name: 'Save Row, Clean, Press, Front Squat rounds' }));

    await waitFor(() => expect(createLiftRecord).toHaveBeenCalledTimes(3));
    // Only the first set starts a workout; the slot's sets take occurrence 20 (`complexSetKey`).
    expect(createNonCycleWorkout).toHaveBeenCalledTimes(1);
    expect(createNonCycleWorkout).toHaveBeenCalledWith({
      date: today,
      lift: 'Barbell Row',
      occurrence: 20,
      setNum: 1,
      weight: 67.5,
      reps: 8,
      complex: 'Row, Clean, Press, Front Squat',
      complexRound: 1,
    });
    expect((createLiftRecord as jest.Mock).mock.calls.map(([program, request, macrocycleId]) => [
      program,
      request.workoutNum,
      request.lift,
      request.setNum,
      request.complex,
      request.complexRound,
      macrocycleId,
    ])).toEqual([
      ['non-cycle', 7, 'Power Clean', 2, 'Row, Clean, Press, Front Squat', 1, 'mc-non-cycle'],
      ['non-cycle', 7, 'Push Press', 3, 'Row, Clean, Press, Front Squat', 1, 'mc-non-cycle'],
      ['non-cycle', 7, 'Front Squat', 4, 'Row, Clean, Press, Front Squat', 1, 'mc-non-cycle'],
    ]);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/non-cycle/7');
    expect(
      await screen.findByText(/Round 1: Barbell Row × 8, Power Clean × 8, Push Press × 8, Front Squat × 8 at 67\.5 lbs/),
    ).toBeInTheDocument();
    // The complex's sets are on its card, not in the list of single sets.
    expect(screen.queryByRole('button', { name: /Edit Barbell Row set/ })).not.toBeInTheDocument();
    replaceState.mockRestore();
  });

  it('times a timed complex’s rounds on the page: 60 s of work, then 30 s of rest', async () => {
    const user = userEvent.setup();
    renderWorkout(null);

    await addComplex(user, 'Row, Clean, Press, Front Squat');
    await user.click(screen.getByRole('button', { name: '▶ Time the rounds' }));

    // The dock shows the running round; there is no timer page to link to.
    expect(await screen.findByText(/Round 1/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Timer settings' })).not.toBeInTheDocument();
  });

  it('offers no timer for a complex without timing, and leaves its weight empty without a max of its own', async () => {
    const user = userEvent.setup();
    renderWorkout(null);

    await addComplex(user, 'Bear');

    const card = within(screen.getByRole('region', { name: 'Bear' }));
    expect(card.getByLabelText('Weight (lbs) for Bear')).toHaveValue(null);
    expect(card.queryByRole('button', { name: '▶ Time the rounds' })).not.toBeInTheDocument();
  });

  it('opens a saved workout with its complex’s logged rounds on the complex’s card', async () => {
    const tag = { complex: COMPLEX.name, complexRound: 1, occurrence: 20 };
    renderWorkout({
      workoutNum: 7,
      date: '2026-12-03',
      macrocycleId: 'mc-non-cycle',
      records: [
        stored({ ...tag, lift: 'Barbell Row', setNum: 1 }),
        stored({ ...tag, lift: 'Power Clean', setNum: 2 }),
        stored({ lift: 'Squat', setNum: 1, weight: 135, reps: 5 }),
      ],
    });
    await settleTimerStorage();

    const card = within(screen.getByRole('region', { name: COMPLEX.name }));
    expect(card.getByText(/Round 1: Barbell Row × 8, Power Clean × 8 at 67\.5 lbs/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Squat set 1' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Barbell Row set 1' })).not.toBeInTheDocument();
  });

  it('shows no complexes section when the lifter has none', async () => {
    renderWorkout(null, []);
    await settleTimerStorage();
    expect(screen.queryByRole('heading', { name: 'Barbell complexes' })).not.toBeInTheDocument();
  });
});

describe('NonCycleWorkout — complexes, after review (#1571)', () => {
  const today = localToday();
  const occurrences = () => [
    ...(createNonCycleWorkout as jest.Mock).mock.calls.map(([r]) => [r.complex, r.occurrence, r.setNum]),
    ...(createLiftRecord as jest.Mock).mock.calls.map(([, r]) => [r.complex, r.occurrence, r.setNum]),
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    mockPathname.mockReturnValue('/non-cycle/new');
    (fetchNonCycleReference as jest.Mock).mockResolvedValue({ lift: 'Squat', reference: null });
    (createNonCycleWorkout as jest.Mock).mockImplementation(async (first: Record<string, unknown>) => ({
      workoutNum: 7,
      date: today,
      macrocycleId: 'mc-non-cycle',
      records: [stored({ ...first, date: today })],
    }));
    (createLiftRecord as jest.Mock).mockImplementation(async (_program: string, request: Record<string, unknown>) =>
      stored({ ...request }),
    );
  });

  /** The single-set form, apart from the complex cards' own weight and reps fields. */
  const setForm = () => within(screen.getByRole('button', { name: 'Save set' }).closest('form') as HTMLElement);

  async function saveRound(user: ReturnType<typeof userEvent.setup>, name: string) {
    // A complex with no max of its own starts with no weight.
    const weight = screen.getByLabelText(`Weight (lbs) for ${name}`);
    if ((weight as HTMLInputElement).value === '') await user.type(weight, '60');
    await user.click(screen.getByRole('button', { name: `Add a round of ${name}` }));
    await user.click(screen.getByRole('button', { name: `Save ${name} rounds` }));
    await within(screen.getByRole('region', { name })).findByText(/Saved round/);
  }

  it('keeps each complex at the slot it was added at, so saving the second first never puts two on one set key', async () => {
    const user = userEvent.setup();
    renderWorkout(null);
    // Both complexes have the same lifts, so a shared slot would mean shared set keys.
    await addComplex(user, COMPLEX.name);
    await addComplex(user, 'Bear');

    await saveRound(user, 'Bear');
    await waitFor(() => expect(createLiftRecord).toHaveBeenCalledTimes(3));
    await saveRound(user, COMPLEX.name);
    await waitFor(() => expect(createLiftRecord).toHaveBeenCalledTimes(7));

    expect(occurrences()).toEqual([
      ['Bear', 19, 1], ['Bear', 19, 2], ['Bear', 19, 3], ['Bear', 19, 4],
      [COMPLEX.name, 20, 1], [COMPLEX.name, 20, 2], [COMPLEX.name, 20, 3], [COMPLEX.name, 20, 4],
    ]);
  });

  it('keeps a reopened workout’s complexes at the slots their sets are in, whatever order the sets come in', async () => {
    const user = userEvent.setup();
    const tag = (complex: string, occurrence: number) => ({ complex, complexRound: 1, occurrence });
    // The API lists sets by lift name, so the complex in slot 1 can come first.
    renderWorkout({
      workoutNum: 7,
      date: today,
      macrocycleId: 'mc-non-cycle',
      records: [
        stored({ ...tag(COMPLEX.name, 19), lift: 'Barbell Row', setNum: 1 }),
        stored({ ...tag('Bear', 20), lift: 'Barbell Row', setNum: 1 }),
      ],
    });

    await saveRound(user, COMPLEX.name);
    await waitFor(() => expect(createLiftRecord).toHaveBeenCalledTimes(4));

    expect(occurrences().map(([, occurrence, setNum]) => [occurrence, setNum])).toEqual([
      [19, 5], [19, 6], [19, 7], [19, 8],
    ]);
  });

  it('goes back to a new workout when the only round is removed, and starts a new one with the next set', async () => {
    const user = userEvent.setup();
    // The address is still the deleted workout's until the router catches up with replaceState.
    mockPathname.mockReturnValue('/non-cycle/7');
    (deleteLiftRecord as jest.Mock).mockResolvedValue(undefined);
    const replaceState = jest.spyOn(window.history, 'replaceState');
    const tag = { complex: COMPLEX.name, complexRound: 1, occurrence: 20 };
    renderWorkout({
      workoutNum: 7,
      date: today,
      macrocycleId: 'mc-non-cycle',
      records: [stored({ ...tag, lift: 'Barbell Row', setNum: 1 }), stored({ ...tag, lift: 'Power Clean', setNum: 2 })],
    });

    await user.click(screen.getByRole('button', { name: `Remove ${COMPLEX.name} round 1` }));
    await user.click(screen.getByRole('button', { name: `Confirm remove ${COMPLEX.name} round 1` }));

    expect(await screen.findByRole('heading', { level: 1, name: 'New non-cycle workout' })).toBeInTheDocument();
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '/non-cycle/new');
    expect(screen.queryByRole('button', { name: 'Delete workout' })).not.toBeInTheDocument();
    // Not refreshed for the deleted workout's number, which the server no longer has.
    expect(mockRefresh).not.toHaveBeenCalled();
    // The card stays, and its next round starts a workout rather than adding to the deleted one.
    await saveRound(user, COMPLEX.name);
    expect(createNonCycleWorkout).toHaveBeenCalledTimes(1);
    replaceState.mockRestore();
  });

  // Next.js serves Back from its cache of each page, which only a refresh clears (#1773). One
  // refresh per save or removal, not per set: each one renders the whole page again.
  it('refreshes a workout opened at its number once per round saved or removed, not per set', async () => {
    const user = userEvent.setup();
    mockPathname.mockReturnValue('/non-cycle/7');
    (createLiftRecord as jest.Mock).mockImplementation(async (_program: string, request: Record<string, unknown>) =>
      stored({ ...request }),
    );
    (deleteLiftRecord as jest.Mock).mockResolvedValue(undefined);
    renderWorkout({ workoutNum: 7, date: today, macrocycleId: 'mc-non-cycle', records: [stored({ lift: 'Squat' })] });

    await addComplex(user, COMPLEX.name);
    await saveRound(user, COMPLEX.name);
    expect(createLiftRecord).toHaveBeenCalledTimes(4);
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: `Remove ${COMPLEX.name} round 1` }));
    await user.click(screen.getByRole('button', { name: `Confirm remove ${COMPLEX.name} round 1` }));
    await waitFor(() => expect(deleteLiftRecord).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(2));
  });

  it('starts the workout once when a single set and a complex are saved before it exists', async () => {
    const user = userEvent.setup();
    let finish: (value: NonCycleWorkoutResponse) => void = () => undefined;
    (createNonCycleWorkout as jest.Mock).mockImplementation(
      (first: Record<string, unknown>) =>
        new Promise((resolve) => {
          finish = (value) => resolve({ ...value, records: [stored({ ...first, date: today })] });
        }),
    );
    renderWorkout(null);
    await screen.findByDisplayValue(today);

    await user.type(setForm().getByLabelText('Lift'), 'Squat');
    await user.type(setForm().getByLabelText('Weight (lbs)'), '135');
    await user.type(setForm().getByLabelText('Reps'), '5');
    await user.click(screen.getByRole('button', { name: 'Save set' }));
    await addComplex(user, COMPLEX.name);
    await user.click(screen.getByRole('button', { name: `Add a round of ${COMPLEX.name}` }));
    await user.click(screen.getByRole('button', { name: `Save ${COMPLEX.name} rounds` }));

    finish({ workoutNum: 7, date: today, macrocycleId: 'mc-non-cycle', records: [] });
    await waitFor(() => expect(createLiftRecord).toHaveBeenCalledTimes(4));
    expect(createNonCycleWorkout).toHaveBeenCalledTimes(1);
    expect((createLiftRecord as jest.Mock).mock.calls.every(([, r]) => r.workoutNum === 7)).toBe(true);
  });

  // Covers the `.catch(() => undefined)` in NonCycleWorkout's `addSet`: a save waiting on a start
  // that fails goes on to start the workout itself, while the failed save reports its own error.
  it('starts the workout from a waiting complex save when the first save’s start fails', async () => {
    const user = userEvent.setup();
    let fail: (err: Error) => void = () => undefined;
    (createNonCycleWorkout as jest.Mock)
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }))
      .mockImplementationOnce(async (first: Record<string, unknown>) => ({
        workoutNum: 7,
        date: today,
        macrocycleId: 'mc-non-cycle',
        records: [stored({ ...first, date: today })],
      }));
    renderWorkout(null);
    await screen.findByDisplayValue(today);

    await user.type(setForm().getByLabelText('Lift'), 'Squat');
    await user.type(setForm().getByLabelText('Weight (lbs)'), '135');
    await user.type(setForm().getByLabelText('Reps'), '5');
    await user.click(screen.getByRole('button', { name: 'Save set' }));
    await addComplex(user, COMPLEX.name);
    await user.click(screen.getByRole('button', { name: `Add a round of ${COMPLEX.name}` }));
    await user.click(screen.getByRole('button', { name: `Save ${COMPLEX.name} rounds` }));

    fail(new Error('network down'));
    await waitFor(() => expect(createLiftRecord).toHaveBeenCalledTimes(3));
    expect(createNonCycleWorkout).toHaveBeenCalledTimes(2);
    expect((createNonCycleWorkout as jest.Mock).mock.calls[1]?.[0]).toMatchObject({ complex: COMPLEX.name });
    expect(await screen.findByText('Couldn’t save the set. Please try again.')).toBeInTheDocument();
  });

  it('lists a set of a complex with no card among the single sets, saying which complex and round', async () => {
    renderWorkout({
      workoutNum: 7,
      date: today,
      macrocycleId: 'mc-non-cycle',
      records: [stored({ complex: 'Old name', complexRound: 2, occurrence: 20, lift: 'Barbell Row', setNum: 5 })],
    });
    await settleTimerStorage();
    expect(screen.getByText(/Barbell Row set 5: 67\.5 lbs × 8 \(Old name, round 2\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Barbell Row set 5 (Old name, round 2)' })).toBeInTheDocument();
  });

  it('keeps the slot of a complex with no card, so a complex added after doesn’t reuse its set keys', async () => {
    const user = userEvent.setup();
    renderWorkout({
      workoutNum: 7,
      date: today,
      macrocycleId: 'mc-non-cycle',
      records: [stored({ complex: 'Old name', complexRound: 1, occurrence: 20, lift: 'Barbell Row', setNum: 1 })],
    });

    await addComplex(user, COMPLEX.name);
    await saveRound(user, COMPLEX.name);
    await waitFor(() => expect(createLiftRecord).toHaveBeenCalledTimes(4));

    expect(occurrences().map(([, occurrence]) => occurrence)).toEqual([19, 19, 19, 19]);
  });

  it('keeps a complex’s timer running when another complex’s round is saved first', async () => {
    const user = userEvent.setup();
    const second = { ...COMPLEX, id: 'c-second', name: 'Second' };
    renderWorkout(null, [COMPLEX, second]);
    await addComplex(user, COMPLEX.name);
    await addComplex(user, 'Second');
    const secondCard = within(screen.getByRole('region', { name: 'Second' }));
    await user.click(secondCard.getByRole('button', { name: '▶ Time the rounds' }));
    expect(await screen.findByRole('button', { name: 'Expand timer' })).toBeInTheDocument();

    await saveRound(user, 'Second');

    expect(screen.getByRole('button', { name: 'Expand timer' })).toBeInTheDocument();
  });

  it('numbers a single set among the lift’s single sets, not its complex sets', async () => {
    const user = userEvent.setup();
    const tag = { complex: COMPLEX.name, complexRound: 3, occurrence: 20 };
    renderWorkout({
      workoutNum: 7,
      date: today,
      macrocycleId: 'mc-non-cycle',
      records: [stored({ ...tag, lift: 'Barbell Row', setNum: 9 })],
    });

    await user.clear(setForm().getByLabelText('Lift'));
    await user.type(setForm().getByLabelText('Lift'), 'Barbell Row');
    await user.type(setForm().getByLabelText('Weight (lbs)'), '95');
    await user.type(setForm().getByLabelText('Reps'), '8');
    await user.click(screen.getByRole('button', { name: 'Save set' }));

    await waitFor(() => expect(createLiftRecord).toHaveBeenCalledTimes(1));
    expect((createLiftRecord as jest.Mock).mock.calls[0][1]).toMatchObject({ lift: 'Barbell Row', setNum: 1 });
  });

  it('stops Finish workout when a round it waited for failed to save, and says so on the page (#1719)', async () => {
    const user = userEvent.setup();
    let failSave: (err: Error) => void = () => {};
    const failing = new Promise<never>((_resolve, reject) => (failSave = reject));
    (createLiftRecord as jest.Mock).mockReturnValue(failing);
    renderWorkout({ workoutNum: 7, date: today, macrocycleId: 'mc-non-cycle', records: [stored({ lift: 'Squat' })] });
    await addComplex(user, COMPLEX.name);
    await user.click(screen.getByRole('button', { name: `Add a round of ${COMPLEX.name}` }));
    await user.click(screen.getByRole('button', { name: `Save ${COMPLEX.name} rounds` }));

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    // Fail the save, then let its rejection reach Finish and the page inside `act`: the next task
    // runs only once every promise it settles has run. Waiting up to findByText's 1 s instead
    // missed the message under the full suite's load (#2661).
    await act(async () => {
      failSave(new Error('API unavailable'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByText('A set didn’t save, so Finish workout stopped. Save it again, then finish.')).toBeInTheDocument();
    expect(readNonCycleMaxReset).not.toHaveBeenCalled();
  });

  it('keeps a running timer when the first round starts the workout, under the workout’s own key', async () => {
    const user = userEvent.setup();
    renderWorkout(null);
    await addComplex(user, COMPLEX.name);
    await user.click(screen.getByRole('button', { name: '▶ Time the rounds' }));
    expect(await screen.findByText(/Round 1/)).toBeInTheDocument();

    await saveRound(user, COMPLEX.name);

    expect(await timerStorage.loadRun({ program: 'non-cycle', macrocycleNum: 1, workoutNum: 7, macrocycleId: 'mc-non-cycle' })).not.toBeNull();
    expect(screen.getAllByText(/Round 1/).length).toBeGreaterThan(0);
  });
});
