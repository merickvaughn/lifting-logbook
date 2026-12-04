import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LiftRecordResponse } from '@lifting-logbook/types';
import MaxResetDialog, { type MaxResetRow } from './MaxResetDialog';
import { fetchTrainingMaxes, updateLiftRecord, updateTrainingMaxes } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

// The dialog on its own (#1580). WorkoutLogger.maxReset.test.tsx covers how Finish workout builds
// its rows and what follows it.

jest.mock('@/lib/client-api', () => ({
  fetchTrainingMaxes: jest.fn(),
  updateLiftRecord: jest.fn(),
  updateTrainingMaxes: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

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
