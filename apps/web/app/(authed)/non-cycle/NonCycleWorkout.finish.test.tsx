import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LiftRecordResponse, NonCycleWorkoutResponse } from '@lifting-logbook/types';
import type { NonCycleMaxReset, NonCycleResetBasis } from '@lifting-logbook/view-models';
import NonCycleWorkout from './NonCycleWorkout';
import { readNonCycleMaxReset } from './actions';
import {
  createLiftRecord,
  createNonCycleWorkout,
  deleteLiftRecord,
  fetchNonCycleReference,
  updateLiftRecord,
  updateTrainingMaxes,
} from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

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
  deleteLiftRecord: jest.fn(),
  deleteNonCycleWorkout: jest.fn(),
  fetchBarbellComplexes: jest.fn(),
  fetchNonCycleReference: jest.fn(),
  fetchTrainingMaxes: jest.fn(),
  updateBarbellComplex: jest.fn(),
  updateLiftRecord: jest.fn(),
  updateTrainingMaxes: jest.fn(),
}));
jest.mock('./actions', () => ({ readNonCycleMaxReset: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockRead = jest.mocked(readNonCycleMaxReset);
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
  since: '2026-11-01',
};
const MAX_RESET: NonCycleMaxReset = { program: '5-3-1', lifts: [SQUAT], customLifts: [] };

/** The last field with this label: a set's edit form comes after the form that adds a set. */
const lastField = (label: string) => {
  const fields = screen.getAllByLabelText(label);
  return fields[fields.length - 1];
};

function renderWorkout(records: LiftRecordResponse[]) {
  render(
    <NonCycleWorkout
      program="5-3-1"
      catalog={['Squat']}
      complexes={[]}
      customLifts={[]}
      demoLinks={[]}
      unit="lbs"
      workout={workout(records)}
    />,
  );
  return userEvent.setup();
}

const dialog = () => screen.findByRole('dialog', { name: 'Reset training maxes?' });

describe('NonCycleWorkout Finish workout (#1719)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(fetchNonCycleReference).mockResolvedValue({ lift: 'Squat', reference: null });
    mockRead.mockResolvedValue(MAX_RESET);
    mockUpdateLiftRecord.mockImplementation(async (_program, id) => ({ ...set(id, 'squat', 1, 0, 0), holdsMax: true }));
    mockUpdateTrainingMaxes.mockResolvedValue([]);
  });

  it('offers a raise for a top set past the max; Yes writes the active program’s max and holds the sets', async () => {
    // Stored under the catalog id, as an import stores it: it still finds the program's Squat.
    const user = renderWorkout([set('s1', 'back-squat', 1, 315, 5), set('s2', 'back-squat', 2, 295, 5)]);

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));

    const row = within(await dialog()).getByRole('listitem', { name: 'Squat' });
    expect(row).toHaveTextContent('Squat: 300 lbs → 320 lbs.');
    expect(await dialog()).toHaveTextContent('You lifted past these lifts');
    await user.click(within(row).getByRole('button', { name: 'Yes, set 320 lbs' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/history?finished=3'));
    expect(mockUpdateLiftRecord.mock.calls).toEqual([
      ['non-cycle', 's1', { holdsMax: true }, 'mc-non-cycle'],
      ['non-cycle', 's2', { holdsMax: true }, 'mc-non-cycle'],
    ]);
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledWith('5-3-1', {
      maxes: [{ lift: 'Squat', weight: 320, unit: 'lbs' }],
    });
  });

  it('offers a custom lift the program stores under its id by name, and writes its max under the id (#1750)', async () => {
    mockRead.mockResolvedValue({
      program: '5-3-1',
      lifts: [{ ...SQUAT, lift: 'custom-lift-7', trainingMax: 100 }],
      customLifts: [{ id: 'custom-lift-7', name: 'Landmine Press' }],
    });
    const user = renderWorkout([set('c1', 'custom-lift-7', 1, 115, 5)]);

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));

    const row = within(await dialog()).getByRole('listitem', { name: 'Landmine Press' });
    expect(row).toHaveTextContent('Landmine Press: 100 lbs → 120 lbs.');
    await user.click(within(row).getByRole('button', { name: 'Yes, set 120 lbs' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/history?finished=3'));
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledWith('5-3-1', {
      maxes: [{ lift: 'custom-lift-7', weight: 120, unit: 'lbs' }],
    });
  });

  it('No holds the sets and writes no max', async () => {
    const user = renderWorkout([set('s1', 'Squat', 1, 315, 5)]);

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    await user.click(within(await dialog()).getByRole('button', { name: 'No, keep 300 lbs' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/history?finished=3'));
    expect(mockUpdateLiftRecord).toHaveBeenCalledWith('non-cycle', 's1', { holdsMax: true }, 'mc-non-cycle');
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
  });

  it('logs a hold that fails under the sets’ program, not the max’s', async () => {
    mockUpdateLiftRecord.mockRejectedValue(new Error('API unavailable'));
    const user = renderWorkout([set('s1', 'Squat', 1, 315, 5)]);

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    await user.click(within(await dialog()).getByRole('button', { name: 'No, keep 300 lbs' }));

    await waitFor(() =>
      expect(logClientError).toHaveBeenCalledWith(
        'updateLiftRecord',
        expect.any(Error),
        expect.objectContaining({ program: 'non-cycle', source: 'finish-max-reset' }),
      ),
    );
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('offers nothing for complex sets, sets already held or a lighter top set, and goes to History', async () => {
    const user = renderWorkout([
      { ...set('c1', 'Squat', 1, 400, 5), complex: 'Bear', complexRound: 1 },
      { ...set('h1', 'Squat', 2, 400, 5), holdsMax: true },
      set('l1', 'Squat', 3, 225, 8),
    ]);

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/history?finished=3'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockUpdateLiftRecord).not.toHaveBeenCalled();
  });

  it('offers nothing for a lift the active program doesn’t train', async () => {
    const user = renderWorkout([set('r1', 'barbell-row', 1, 400, 5)]);

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/history?finished=3'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('with no active program, goes to History without asking', async () => {
    mockRead.mockResolvedValue(null);
    const user = renderWorkout([set('s1', 'Squat', 1, 315, 5)]);

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/history?finished=3'));
    // A refresh straight after the push dropped the navigation in the browser (#2127).
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
  });

  it('stays on the page and says so when the maxes can’t be read, and Finish can be tried again', async () => {
    mockRead.mockRejectedValueOnce(new Error('API unavailable'));
    const user = renderWorkout([set('s1', 'Squat', 1, 315, 5)]);

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t check your training maxes.');
    expect(mockPush).not.toHaveBeenCalled();
    expect(logClientError).toHaveBeenCalledWith('readNonCycleMaxReset', expect.any(Error), { workoutNum: 3 });

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    expect(within(await dialog()).getByRole('listitem', { name: 'Squat' })).toHaveTextContent('300 lbs → 320 lbs');
  });

  it('waits for a set still saving, and reads it too', async () => {
    let finishSave: (record: LiftRecordResponse) => void = () => {};
    jest.mocked(createLiftRecord).mockReturnValueOnce(new Promise((resolve) => (finishSave = resolve)));
    const user = renderWorkout([set('s1', 'Squat', 1, 225, 8)]);
    await user.clear(screen.getByLabelText('Lift'));
    await user.type(screen.getByLabelText('Lift'), 'Squat');
    await user.type(screen.getByLabelText('Weight (lbs)'), '315');
    await user.type(screen.getByLabelText('Reps'), '5');

    await user.click(screen.getByRole('button', { name: 'Save set' }));
    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    expect(screen.getByRole('button', { name: 'Checking maxes…' })).toBeDisabled();
    expect(mockRead).not.toHaveBeenCalled();

    finishSave(set('s2', 'Squat', 2, 315, 5));
    const row = within(await dialog()).getByRole('listitem', { name: 'Squat' });
    expect(row).toHaveTextContent('300 lbs → 320 lbs');
    await user.click(within(row).getByRole('button', { name: 'No, keep 300 lbs' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/history?finished=3'));
    expect(mockUpdateLiftRecord.mock.calls.map(([, id]) => id)).toEqual(['s1', 's2']);
  });

  it('stops when a set it waited for failed to save, leaving the save’s error on the page', async () => {
    let failSave: (err: Error) => void = () => {};
    jest.mocked(createLiftRecord).mockReturnValueOnce(new Promise((_resolve, reject) => (failSave = reject)));
    const user = renderWorkout([set('s1', 'Squat', 1, 225, 8)]);
    await user.clear(screen.getByLabelText('Lift'));
    await user.type(screen.getByLabelText('Lift'), 'Squat');
    await user.type(screen.getByLabelText('Weight (lbs)'), '315');
    await user.type(screen.getByLabelText('Reps'), '5');

    await user.click(screen.getByRole('button', { name: 'Save set' }));
    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    failSave(new Error('API unavailable'));

    expect(await screen.findByRole('button', { name: 'Finish workout' })).toBeEnabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t save the set.');
    expect(mockRead).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('waits for an edit still saving, and reads the set as edited', async () => {
    let finishEdit: (record: LiftRecordResponse) => void = () => {};
    mockUpdateLiftRecord.mockReturnValueOnce(new Promise((resolve) => (finishEdit = resolve)));
    const user = renderWorkout([set('s1', 'Squat', 1, 225, 8)]);

    await user.click(screen.getByRole('button', { name: 'Edit Squat set 1' }));
    await user.clear(lastField('Weight (lbs)'));
    await user.type(lastField('Weight (lbs)'), '315');
    await user.clear(lastField('Reps'));
    await user.type(lastField('Reps'), '5');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    expect(mockRead).not.toHaveBeenCalled();

    finishEdit(set('s1', 'Squat', 1, 315, 5));
    const row = within(await dialog()).getByRole('listitem', { name: 'Squat' });
    expect(row).toHaveTextContent('300 lbs → 320 lbs');
  });

  it('stops when an edit it waited for failed to save, leaving the edit’s error on the page', async () => {
    let failEdit: (err: Error) => void = () => {};
    mockUpdateLiftRecord.mockReturnValueOnce(new Promise((_resolve, reject) => (failEdit = reject)));
    const user = renderWorkout([set('s1', 'Squat', 1, 225, 8)]);

    await user.click(screen.getByRole('button', { name: 'Edit Squat set 1' }));
    await user.clear(lastField('Weight (lbs)'));
    await user.type(lastField('Weight (lbs)'), '315');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    failEdit(new Error('API unavailable'));

    expect(await screen.findByRole('button', { name: 'Finish workout' })).toBeEnabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t save the change.');
    expect(mockRead).not.toHaveBeenCalled();
  });

  it('waits for a set still being deleted, and offers no raise from it (#1996)', async () => {
    let finishDelete: () => void = () => {};
    jest.mocked(deleteLiftRecord).mockReturnValueOnce(new Promise((resolve) => (finishDelete = () => resolve())));
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    const user = renderWorkout([set('s1', 'Squat', 1, 315, 5), set('s2', 'Squat', 2, 225, 5)]);

    await user.click(screen.getByRole('button', { name: 'Edit Squat set 1' }));
    await user.click(screen.getByRole('button', { name: 'Delete Squat set 1' }));
    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    expect(mockRead).not.toHaveBeenCalled();

    finishDelete();
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/history?finished=3'));
    expect(screen.queryByRole('dialog', { name: 'Reset training maxes?' })).not.toBeInTheDocument();
    confirm.mockRestore();
  });

  it('says on Finish workout, for a workout opened again, that finishing doesn’t close it (#2278)', () => {
    renderWorkout([set('s1', 'Squat', 1, 315, 5)]);
    expect(screen.getByRole('button', { name: 'Finish workout' })).toHaveAccessibleDescription(
      'Finishing doesn’t close a workout: you can still add sets and finish it again. Once you answer yes or no about a set’s training max, you won’t be asked about that set again.',
    );
  });

  it('leaves that out for a workout started on this page (#2278)', async () => {
    jest.mocked(createNonCycleWorkout).mockResolvedValueOnce(workout([set('s1', 'Squat', 1, 225, 5)]));
    const user = userEvent.setup();
    render(
      <NonCycleWorkout program="5-3-1" catalog={['Squat']} complexes={[]} customLifts={[]} demoLinks={[]} unit="lbs" workout={null} />,
    );
    await user.type(screen.getByLabelText('Lift'), 'Squat');
    await user.type(screen.getByLabelText('Weight (lbs)'), '225');
    await user.type(screen.getByLabelText('Reps'), '5');
    await user.click(screen.getByRole('button', { name: 'Save set' }));

    expect(await screen.findByRole('button', { name: 'Finish workout' })).not.toHaveAccessibleDescription();
    expect(screen.queryByText(/Finishing doesn’t close a workout/)).not.toBeInTheDocument();
  });

  it('says a max changes only on a yes when you finish', () => {
    renderWorkout([set('s1', 'Squat', 1, 315, 5)]);
    expect(screen.getByText(/change a training max only if you say yes when you finish/)).toBeInTheDocument();
  });
});
