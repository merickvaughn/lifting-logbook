import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LiftRecordResponse, NonCycleWorkoutResponse } from '@lifting-logbook/types';
import NonCycleWorkout from './NonCycleWorkout';
import type { NonCycleMaxReset, NonCycleResetBasis } from './nonCycleMaxReset';
import { fetchNonCycleReference, updateLiftRecord, updateTrainingMaxes } from '@/lib/client-api';

// Finish workout on a non-cycle workout (#1719): it offers to raise the active program's max for a
// lift whose sets went past it, then goes to History.

const mockPush = jest.fn();
const mockRefresh = jest.fn();
const mockRouter = { push: mockPush, refresh: mockRefresh };
jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/non-cycle/3',
}));

jest.mock('@/lib/client-api', () => ({
  createLiftRecord: jest.fn(),
  createNonCycleWorkout: jest.fn(),
  deleteNonCycleWorkout: jest.fn(),
  fetchBarbellComplexes: jest.fn(),
  fetchNonCycleReference: jest.fn(),
  fetchTrainingMaxes: jest.fn(),
  updateBarbellComplex: jest.fn(),
  updateLiftRecord: jest.fn(),
  updateTrainingMaxes: jest.fn(),
}));

const mockUpdateLiftRecord = jest.mocked(updateLiftRecord);
const mockUpdateTrainingMaxes = jest.mocked(updateTrainingMaxes);

const set = (id: string, lift: string, setNum: number, weight: number, reps: number): LiftRecordResponse => ({
  id,
  program: 'non-cycle',
  macrocycleNum: 1,
  workoutNum: 3,
  date: '2026-11-10',
  lift,
  setNum,
  weight,
  reps,
  notes: '',
});

const workout = (records: LiftRecordResponse[]): NonCycleWorkoutResponse => ({
  workoutNum: 3,
  date: '2026-11-10',
  macrocycleId: 'mc-non-cycle',
  records,
});

const SQUAT: NonCycleResetBasis = {
  lift: 'Squat',
  type: 'linear',
  target: 5,
  increment: 5,
  loadShare: 1,
  trainingMax: 300,
  added: true,
  planned: [],
};
const MAX_RESET: NonCycleMaxReset = { program: '5-3-1', lifts: [SQUAT] };

function renderWorkout(records: LiftRecordResponse[], maxReset: NonCycleMaxReset | null = MAX_RESET) {
  render(
    <NonCycleWorkout
      program="5-3-1"
      catalog={['Squat']}
      complexes={[]}
      customLifts={[]}
      maxReset={maxReset}
      unit="lbs"
      workout={workout(records)}
    />,
  );
  return userEvent.setup();
}

const dialog = () => screen.getByRole('dialog', { name: 'Reset training maxes?' });

describe('NonCycleWorkout Finish workout (#1719)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(fetchNonCycleReference).mockResolvedValue({ lift: 'Squat', reference: null });
    mockUpdateLiftRecord.mockImplementation(async (_program, id) => ({ ...set(id, 'squat', 1, 0, 0), holdsMax: true }));
    mockUpdateTrainingMaxes.mockResolvedValue([]);
  });

  it('offers a raise for a top set past the max; Yes writes the active program’s max and holds the sets', async () => {
    // Stored under the catalog id, as an import stores it: it still finds the program's Squat.
    const user = renderWorkout([set('s1', 'back-squat', 1, 315, 5), set('s2', 'back-squat', 2, 295, 5)]);

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));

    const row = within(dialog()).getByRole('listitem', { name: 'Squat' });
    expect(row).toHaveTextContent('Squat: 300 lbs → 320 lbs.');
    expect(dialog()).toHaveTextContent('You lifted past these lifts');
    await user.click(within(row).getByRole('button', { name: 'Yes, set 320 lbs' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/history'));
    expect(mockUpdateLiftRecord.mock.calls).toEqual([
      ['non-cycle', 's1', { holdsMax: true }, 'mc-non-cycle'],
      ['non-cycle', 's2', { holdsMax: true }, 'mc-non-cycle'],
    ]);
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledWith('5-3-1', {
      maxes: [{ lift: 'Squat', weight: 320, unit: 'lbs' }],
    });
  });

  it('No holds the sets and writes no max', async () => {
    const user = renderWorkout([set('s1', 'Squat', 1, 315, 5)]);

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    await user.click(within(dialog()).getByRole('button', { name: 'No, keep 300 lbs' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/history'));
    expect(mockUpdateLiftRecord).toHaveBeenCalledWith('non-cycle', 's1', { holdsMax: true }, 'mc-non-cycle');
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
  });

  it('offers nothing for complex sets, sets already held or a lighter top set, and goes to History', async () => {
    const user = renderWorkout([
      { ...set('c1', 'Squat', 1, 400, 5), complex: 'Bear', complexRound: 1 },
      { ...set('h1', 'Squat', 2, 400, 5), holdsMax: true },
      set('l1', 'Squat', 3, 225, 8),
    ]);

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockPush).toHaveBeenCalledWith('/history');
    expect(mockUpdateLiftRecord).not.toHaveBeenCalled();
  });

  it('offers nothing for a lift the active program doesn’t train', async () => {
    const user = renderWorkout([set('r1', 'barbell-row', 1, 400, 5)]);

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockPush).toHaveBeenCalledWith('/history');
  });

  it('with no active program, goes to History without asking', async () => {
    const user = renderWorkout([set('s1', 'Squat', 1, 315, 5)], null);

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockPush).toHaveBeenCalledWith('/history');
    expect(mockRefresh).toHaveBeenCalled();
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
  });

  it('says a max changes only on a yes when you finish', () => {
    renderWorkout([set('s1', 'Squat', 1, 315, 5)]);
    expect(screen.getByText(/change a training max only if you say yes when you finish/)).toBeInTheDocument();
  });
});
