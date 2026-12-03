import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BarbellComplexResponse, LiftRecordResponse, NonCycleWorkoutResponse } from '@lifting-logbook/types';
import NonCycleWorkout from './NonCycleWorkout';
import { createLiftRecord, createNonCycleWorkout, fetchNonCycleReference } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
  usePathname: () => '/non-cycle/new',
}));
jest.mock('@/lib/client-api', () => ({
  createLiftRecord: jest.fn(),
  createNonCycleWorkout: jest.fn(),
  deleteLiftRecord: jest.fn(),
  deleteNonCycleWorkout: jest.fn(),
  fetchNonCycleReference: jest.fn(),
  updateLiftRecord: jest.fn(),
}));
// The timer's sounds and wake lock reach for browser APIs jsdom lacks.
jest.mock('@/lib/timerAlerts', () => ({
  beep: jest.fn(),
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
  return render(
    <NonCycleWorkout program="5-3-1" catalog={['Squat']} complexes={complexes} unit="lbs" workout={workout} />,
  );
}

async function addComplex(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.selectOptions(screen.getByLabelText('Add a complex'), name);
  await user.click(screen.getByRole('button', { name: 'Add complex' }));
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
    // It's no longer offered, and the other complex still is.
    expect(within(screen.getByLabelText('Add a complex')).queryByRole('option', { name: COMPLEX.name })).toBeNull();
    expect(within(screen.getByLabelText('Add a complex')).getByRole('option', { name: 'Bear' })).toBeInTheDocument();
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
    expect(screen.queryByRole('link', { name: /Full timer/ })).not.toBeInTheDocument();
  });

  it('offers no timer for a complex without timing, and leaves its weight empty without a max of its own', async () => {
    const user = userEvent.setup();
    renderWorkout(null);

    await addComplex(user, 'Bear');

    const card = within(screen.getByRole('region', { name: 'Bear' }));
    expect(card.getByLabelText('Weight (lbs) for Bear')).toHaveValue(null);
    expect(card.queryByRole('button', { name: '▶ Time the rounds' })).not.toBeInTheDocument();
  });

  it('opens a saved workout with its complex’s logged rounds on the complex’s card', () => {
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

    const card = within(screen.getByRole('region', { name: COMPLEX.name }));
    expect(card.getByText(/Round 1: Barbell Row × 8, Power Clean × 8 at 67\.5 lbs/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Squat set 1' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Barbell Row set 1' })).not.toBeInTheDocument();
  });

  it('shows no complexes section when the lifter has none', () => {
    renderWorkout(null, []);
    expect(screen.queryByRole('heading', { name: 'Barbell complexes' })).not.toBeInTheDocument();
  });
});
