import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BarbellComplexResponse, LiftRecordResponse } from '@lifting-logbook/types';
import MaxResetDialog, { type MaxResetRow } from './MaxResetDialog';
import {
  fetchBarbellComplexes,
  fetchTrainingMaxes,
  updateBarbellComplex,
  updateLiftRecord,
  updateTrainingMaxes,
} from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

// The dialog on its own (#1580). WorkoutLogger.maxReset.test.tsx covers how Finish workout builds
// its rows and what follows it.

jest.mock('@/lib/client-api', () => ({
  endWorkout: jest.fn(() => Promise.resolve()),
  fetchBarbellComplexes: jest.fn(),
  fetchTrainingMaxes: jest.fn(),
  updateBarbellComplex: jest.fn(),
  updateLiftRecord: jest.fn(),
  updateTrainingMaxes: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockFetchBarbellComplexes = jest.mocked(fetchBarbellComplexes);
const mockUpdateBarbellComplex = jest.mocked(updateBarbellComplex);
const mockFetchTrainingMaxes = jest.mocked(fetchTrainingMaxes);
const mockUpdateLiftRecord = jest.mocked(updateLiftRecord);
const mockUpdateTrainingMaxes = jest.mocked(updateTrainingMaxes);

const SQUAT: MaxResetRow = {
  lift: 'Back Squat',
  currentMax: 200,
  proposedMax: 215,
  topWeight: 210,
  targetHit: true,
  recordIds: ['sq-1', 'sq-2', 'sq-3'],
  readSets: [],
};
const BENCH: MaxResetRow = {
  lift: 'Bench Press',
  currentMax: 150,
  proposedMax: 160,
  topWeight: 160,
  targetHit: false,
  recordIds: ['bp-1'],
  readSets: [],
};

const held = (id: string) => ({ id, holdsMax: true }) as LiftRecordResponse;

function renderDialog(proposals: MaxResetRow[] = [SQUAT, BENCH]) {
  const onDone = jest.fn();
  render(<MaxResetDialog program="5-3-1" macrocycleId="mc-1" proposals={proposals} unit="lbs" onDone={onDone} />);
  return { onDone, user: userEvent.setup() };
}

const rowFor = (lift: string) => within(screen.getByRole('dialog')).getByRole('listitem', { name: lift });

beforeEach(() => {
  jest.clearAllMocks();
  mockUpdateLiftRecord.mockImplementation(async (_p, id) => held(id));
  mockUpdateTrainingMaxes.mockResolvedValue([]);
  mockFetchTrainingMaxes.mockResolvedValue([]);
});

describe('MaxResetDialog (#1580)', () => {
  it('moves focus to the title after an answer, above the rows left', async () => {
    const { user, onDone } = renderDialog();

    await user.click(within(rowFor('Back Squat')).getByRole('button', { name: 'Yes, set 215 lbs' }));

    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Back Squat' })).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { name: 'Reset training maxes?' })).toHaveFocus();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('once every question is answered, says so and offers nothing more to press (#2400)', async () => {
    // `onDone` does nothing here, as while the next page loads.
    const { user, onDone } = renderDialog([SQUAT]);

    await user.click(within(rowFor('Back Squat')).getByRole('button', { name: 'No, keep 200 lbs' }));

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    const dialog = screen.getByRole('dialog', { name: 'Your answers are saved' });
    expect(within(dialog).queryByRole('button')).not.toBeInTheDocument();
    expect(dialog).toHaveAccessibleDescription('Finishing your workout…');
    expect(within(dialog).getByRole('status')).toHaveTextContent("Back Squat's training max stays 200 lbs.");
    expect(within(dialog).getByRole('heading', { name: 'Your answers are saved' })).toHaveFocus();
  });

  it('sends every hold before any of them answers', async () => {
    const pending: (() => void)[] = [];
    mockUpdateLiftRecord.mockImplementation(
      (_p, id) => new Promise((resolve) => pending.push(() => resolve(held(id)))),
    );
    const { user, onDone } = renderDialog([SQUAT]);

    await user.click(within(rowFor('Back Squat')).getByRole('button', { name: 'No, keep 200 lbs' }));

    await waitFor(() => expect(mockUpdateLiftRecord).toHaveBeenCalledTimes(3));
    for (const resolve of pending) resolve();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  });

  it('after a failed No, puts focus back on No, so Enter tries No again and never writes the max', async () => {
    mockUpdateLiftRecord.mockRejectedValueOnce(new Error('boom'));
    const { user } = renderDialog([SQUAT]);

    await user.click(within(rowFor('Back Squat')).getByRole('button', { name: 'No, keep 200 lbs' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(within(rowFor('Back Squat')).getByRole('button', { name: 'No, keep 200 lbs' })).toHaveFocus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Back Squat' })).not.toBeInTheDocument());
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
  });

  it('keeps the holds when a max write that reported failure landed anyway', async () => {
    const err = new Error('timeout');
    mockUpdateTrainingMaxes.mockRejectedValueOnce(err);
    mockFetchTrainingMaxes.mockResolvedValueOnce([
      { lift: 'Back Squat', weight: 215, unit: 'lbs', dateUpdated: '2026-12-03' },
    ] as Awaited<ReturnType<typeof fetchTrainingMaxes>>);
    const { user, onDone } = renderDialog([SQUAT]);

    await user.click(within(rowFor('Back Squat')).getByRole('button', { name: 'Yes, set 215 lbs' }));

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(mockUpdateLiftRecord.mock.calls.filter((c) => c[2].holdsMax === false)).toEqual([]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(logClientError).toHaveBeenCalledWith('updateTrainingMaxes', err, expect.objectContaining({ lift: 'Back Squat' }));
  });

  it('undoes the holds when the read-back shows the old max, or fails', async () => {
    mockUpdateTrainingMaxes.mockRejectedValue(new Error('boom'));
    mockFetchTrainingMaxes
      .mockResolvedValueOnce([
        { lift: 'Back Squat', weight: 200, unit: 'lbs', dateUpdated: '2026-11-01' },
      ] as Awaited<ReturnType<typeof fetchTrainingMaxes>>)
      .mockRejectedValueOnce(new Error('offline'));
    const { user } = renderDialog([SQUAT]);
    const undone = () => mockUpdateLiftRecord.mock.calls.filter((c) => c[2].holdsMax === false).length;

    await user.click(within(rowFor('Back Squat')).getByRole('button', { name: 'Yes, set 215 lbs' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(undone()).toBe(3);

    await user.click(within(rowFor('Back Squat')).getByRole('button', { name: 'Yes, set 215 lbs' }));
    await waitFor(() => expect(undone()).toBe(6));
    expect(within(rowFor('Back Squat')).getByRole('button', { name: 'Yes, set 215 lbs' })).toHaveFocus();
  });

  it('reports each saved answer, and not a failed one (#1608)', async () => {
    mockUpdateLiftRecord.mockRejectedValueOnce(new Error('boom'));
    const onAnswered = jest.fn();
    const user = userEvent.setup();
    render(
      <MaxResetDialog
        program="5-3-1"
        proposals={[SQUAT, BENCH]}
        unit="lbs"
        onAnswered={onAnswered}
        onDone={jest.fn()}
      />,
    );

    await user.click(within(rowFor('Bench Press')).getByRole('button', { name: 'No, keep 150 lbs' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(onAnswered).not.toHaveBeenCalled();

    await user.click(within(rowFor('Back Squat')).getByRole('button', { name: 'No, keep 200 lbs' }));
    await waitFor(() => expect(onAnswered).toHaveBeenCalledWith(SQUAT));
    expect(onAnswered).toHaveBeenCalledTimes(1);
  });

  it('says a bodyweight row reads total load, with the body weight and the added load (#1608)', () => {
    renderDialog([{ ...SQUAT, lift: 'Dips', topWeight: 210.5, bodyweight: { bodyWeight: 180.25, addedWeight: 30.25 } }]);
    expect(rowFor('Dips')).toHaveTextContent(
      'You hit the target reps at 210.5 lbs total, with 180.25 lbs body weight and 30.25 lbs added.',
    );
  });
});

describe('MaxResetDialog — a complex row (#1594)', () => {
  const BEAR: MaxResetRow = {
    lift: 'Bear',
    complexId: 'c-bear',
    currentMax: 100,
    proposedMax: 115,
    topWeight: 115,
    // The logger holds one set of a complex: its sets move no max, so one marks it answered.
    recordIds: ['bear-1'],
    readSets: [],
  };
  const CONTEXT = { program: '5-3-1', lift: 'Bear', complexId: 'c-bear' };
  const complex = (trainingMax: number): BarbellComplexResponse[] => [
    { id: 'c-bear', name: 'Bear', components: [], interval: null, trainingMax, createdAt: '2026-11-01' },
  ];

  beforeEach(() => {
    mockUpdateBarbellComplex.mockResolvedValue({ ok: true, data: complex(115)[0] });
    mockFetchBarbellComplexes.mockResolvedValue(complex(100));
  });

  it('Yes writes the complex’s own max, not a lift’s, after holding its sets', async () => {
    const { user, onDone } = renderDialog([BEAR]);
    expect(rowFor('Bear')).toHaveTextContent('Your heaviest round was at 115 lbs.');

    await user.click(within(rowFor('Bear')).getByRole('button', { name: 'Yes, set 115 lbs' }));

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(mockUpdateBarbellComplex).toHaveBeenCalledWith('c-bear', { trainingMax: 115 });
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
    expect(mockUpdateLiftRecord.mock.calls.map((c) => c[1])).toEqual(['bear-1']);
  });

  it('reports a write the API refused and undoes the hold, without reading the max back', async () => {
    mockUpdateBarbellComplex.mockResolvedValueOnce({ ok: false, conflictMessage: 'taken' });
    const { user, onDone } = renderDialog([BEAR]);

    await user.click(within(rowFor('Bear')).getByRole('button', { name: 'Yes, set 115 lbs' }));

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save your answer for Bear.");
    expect(logClientError).toHaveBeenCalledWith('updateBarbellComplex', expect.objectContaining({ message: 'taken' }), {
      ...CONTEXT,
      source: 'finish-max-reset',
      accept: true,
    });
    expect(mockFetchBarbellComplexes).not.toHaveBeenCalled();
    expect(mockUpdateLiftRecord.mock.calls.filter((c) => c[2].holdsMax === false).map((c) => c[1])).toEqual(['bear-1']);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('undoes the hold when a write that failed didn’t land, and logs an undo that fails with the complex’s id', async () => {
    const timeout = new Error('timeout');
    const undoFailed = new Error('offline');
    mockUpdateBarbellComplex.mockRejectedValueOnce(timeout);
    mockUpdateLiftRecord.mockImplementation(async (_p, id, body) => {
      if (body.holdsMax === false) throw undoFailed;
      return held(id);
    });
    const { user, onDone } = renderDialog([BEAR]);

    await user.click(within(rowFor('Bear')).getByRole('button', { name: 'Yes, set 115 lbs' }));

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save your answer for Bear.");
    expect(mockFetchBarbellComplexes).toHaveBeenCalledTimes(1);
    expect(logClientError).toHaveBeenCalledWith('updateLiftRecord', undoFailed, {
      ...CONTEXT,
      source: 'finish-max-reset-undo',
    });
    expect(logClientError).toHaveBeenCalledWith('updateBarbellComplex', timeout, {
      ...CONTEXT,
      source: 'finish-max-reset',
      accept: true,
    });
    expect(onDone).not.toHaveBeenCalled();
  });

  it('keeps the holds when a complex-max write that reported failure landed anyway', async () => {
    mockUpdateBarbellComplex.mockRejectedValueOnce(new Error('timeout'));
    mockFetchBarbellComplexes.mockResolvedValueOnce(complex(115));
    const { user, onDone } = renderDialog([BEAR]);

    await user.click(within(rowFor('Bear')).getByRole('button', { name: 'Yes, set 115 lbs' }));

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(mockUpdateLiftRecord.mock.calls.filter((c) => c[2].holdsMax === false)).toEqual([]);
  });

  it('keeps a complex and a lift of the same name apart', async () => {
    const { user } = renderDialog([{ ...SQUAT, lift: 'Bear' }, BEAR]);
    const [liftRow, complexRow] = within(screen.getByRole('dialog')).getAllByRole('listitem');

    await user.click(within(complexRow).getByRole('button', { name: 'No, keep 100 lbs' }));

    await waitFor(() => expect(complexRow).not.toBeInTheDocument());
    expect(liftRow).toBeInTheDocument();
    expect(mockUpdateLiftRecord.mock.calls.map((c) => c[1])).toEqual(['bear-1']);
    expect(screen.getByRole('dialog')).toHaveTextContent('You changed these lifts and complexes today.');
  });
});
