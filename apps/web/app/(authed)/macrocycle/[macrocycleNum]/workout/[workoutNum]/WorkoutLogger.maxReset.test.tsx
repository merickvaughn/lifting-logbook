import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LiftModificationResponse, LiftRecordResponse, LiftingProgramSpecResponse } from '@lifting-logbook/types';
import WorkoutLogger from './WorkoutLogger';
import type { LiftData, WorkoutLoggerProps } from './types';
import {
  createLiftRecord,
  fetchLiftModificationsByLift,
  fetchMissingTrainingMaxes,
  updateLiftRecord,
  updateTrainingMaxes,
} from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

// Finish workout's training-max reset (#1580): a lift whose working sets changed today is offered
// a new max, and either answer holds its sets. The rest of Finish workout is tested in
// WorkoutLogger.test.tsx, whose cases plan no lift this offer reads.

const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, refresh: jest.fn() }),
}));

jest.mock('@/lib/client-api', () => ({
  createLiftRecord: jest.fn(),
  updateLiftRecord: jest.fn(),
  updateTrainingMaxes: jest.fn(),
  recordBodyWeight: jest.fn(),
  rescheduleWorkout: jest.fn(),
  fetchLiftModifications: jest.fn(),
  fetchLiftModificationsByLift: jest.fn(),
  createLiftModification: jest.fn(),
  fetchMissingTrainingMaxes: jest.fn(),
  upsertLiftOverride: jest.fn(),
}));

jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockCreateLiftRecord = jest.mocked(createLiftRecord);
const mockUpdateLiftRecord = jest.mocked(updateLiftRecord);
const mockUpdateTrainingMaxes = jest.mocked(updateTrainingMaxes);
const mockFetchMissingTrainingMaxes = jest.mocked(fetchMissingTrainingMaxes);
const mockLogClientError = jest.mocked(logClientError);

const SPEC: LiftingProgramSpecResponse = {
  week: 1,
  lift: 'Back Squat',
  order: 1,
  offset: 0,
  increment: 5,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '0.5',
  wtDecrementPct: 0,
  activation: '',
};

function record(setNum: number, weight = 200, reps = 5, extra: Partial<LiftRecordResponse> = {}): LiftRecordResponse {
  return {
    id: `rec-${setNum}`,
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-12-03',
    lift: 'Back Squat',
    setNum,
    weight,
    reps,
    notes: '',
    ...extra,
  };
}

/**
 * A linear squat planned at 3 × 5 @ 200 against a 200 max, with sets 1 and 2 already logged: set 1
 * as `first`, set 2 as planned. Set 3 is logged in the test, which leaves the workout ready to finish.
 */
function squat(first: LiftRecordResponse = record(1, 210)): LiftData {
  return {
    lift: 'Back Squat',
    isBodyweightComponent: false,
    warmUpSets: [],
    workingSets: [
      { setNum: 1, totalLoad: 200, reps: 5, amrap: false, existing: first },
      { setNum: 2, totalLoad: 200, reps: 5, amrap: false, existing: record(2) },
      { setNum: 3, totalLoad: 200, reps: 5, amrap: false },
    ],
    plan: { spec: SPEC, liftMax: 200 },
    progressionRule: { type: 'linear', increment: 5 },
  };
}

function makeProps(lift: LiftData): WorkoutLoggerProps {
  return {
    program: '5-3-1',
    macrocycleNum: 1,
    macrocycleId: 'mc-1',
    workoutNum: 1,
    date: '2026-12-03',
    lifts: [lift],
    hasBodyweightComponent: false,
    isReadOnly: false,
    initialBodyWeight: null,
    unit: 'lbs',
    ownMaxes: {},
  };
}

/** Logs set 3 as planned and finishes the workout. */
async function finish(lift: LiftData = squat()) {
  const user = userEvent.setup();
  render(<WorkoutLogger {...makeProps(lift)} />);
  mockCreateLiftRecord.mockResolvedValueOnce(record(3));
  const row = screen.getByText('Set 3').closest('li');
  if (!row) throw new Error('no row for set 3');
  await user.click(within(row).getByRole('button', { name: 'Log' }));
  await user.click(await screen.findByRole('button', { name: 'Finish workout' }));
  return user;
}

const resetDialog = () => screen.queryByRole('dialog', { name: 'Reset training maxes?' });

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({});
  mockFetchMissingTrainingMaxes.mockResolvedValue([]);
  mockUpdateLiftRecord.mockImplementation(async (_p, id) => ({ ...record(Number(id.slice(4))), holdsMax: true }));
  mockUpdateTrainingMaxes.mockResolvedValue([]);
  window.localStorage.clear();
});

describe('WorkoutLogger — Finish workout max reset (#1580)', () => {
  it('Yes writes the proposed max and holds every set of the lift, then finishes', async () => {
    const user = await finish();
    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });
    const row = within(dialog).getByRole('listitem', { name: 'Back Squat' });
    // Set 1 went up to 210 and every set at 210 reached 5 reps: 210 + 5.
    expect(row).toHaveTextContent('200 lbs → 215 lbs');
    expect(row).toHaveTextContent('You hit the target reps at 210 lbs.');

    await user.click(within(row).getByRole('button', { name: 'Yes, set 215 lbs' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    for (const id of ['rec-1', 'rec-2', 'rec-3']) {
      expect(mockUpdateLiftRecord).toHaveBeenCalledWith('5-3-1', id, { holdsMax: true }, 'mc-1');
    }
    expect(mockUpdateLiftRecord).toHaveBeenCalledTimes(3);
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledWith('5-3-1', {
      maxes: [{ lift: 'Back Squat', weight: 215, unit: 'lbs' }],
    });
    // The missing-max offer still follows.
    expect(mockFetchMissingTrainingMaxes).toHaveBeenCalled();
  });

  it('No holds every set of the lift and leaves the max alone', async () => {
    // Set 1 at 210 missed: the offer is 210 itself.
    const user = await finish(squat(record(1, 210, 3)));
    const row = within(await screen.findByRole('dialog', { name: 'Reset training maxes?' })).getByRole('listitem', {
      name: 'Back Squat',
    });
    expect(row).toHaveTextContent('200 lbs → 210 lbs');
    expect(row).toHaveTextContent('You missed the target reps at 210 lbs.');

    await user.click(within(row).getByRole('button', { name: 'No, keep 200 lbs' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(mockUpdateLiftRecord.mock.calls.map((c) => c[1]).sort()).toEqual(['rec-1', 'rec-2', 'rec-3']);
    expect(mockUpdateLiftRecord).toHaveBeenCalledWith('5-3-1', 'rec-1', { holdsMax: true }, 'mc-1');
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
  });

  it('finishes as before, with no reset offer, when every set was logged as planned', async () => {
    await finish(squat(record(1)));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(resetDialog()).not.toBeInTheDocument();
    expect(mockUpdateLiftRecord).not.toHaveBeenCalled();
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
  });

  it('reports a failed max write, keeps the row to try again, and stays on the workout', async () => {
    const err = new Error('boom');
    mockUpdateTrainingMaxes.mockRejectedValueOnce(err);
    const user = await finish();
    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });

    await user.click(within(dialog).getByRole('button', { name: 'Yes, set 215 lbs' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      "Couldn't save your answer for Back Squat. Try again, or choose Not now.",
    );
    expect(mockLogClientError).toHaveBeenCalledWith('updateTrainingMaxes', err, {
      program: '5-3-1',
      source: 'finish-max-reset',
      lift: 'Back Squat',
      accept: true,
    });
    expect(mockPush).not.toHaveBeenCalled();

    // Trying again holds the sets again, which changes nothing, and writes the max.
    await user.click(within(dialog).getByRole('button', { name: 'Yes, set 215 lbs' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledTimes(2);
  });

  it('reports a failed hold without writing the max', async () => {
    const err = new Error('boom');
    mockUpdateLiftRecord.mockRejectedValueOnce(err);
    const user = await finish();
    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });

    await user.click(within(dialog).getByRole('button', { name: 'Yes, set 215 lbs' }));

    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    expect(mockLogClientError).toHaveBeenCalledWith('updateLiftRecord', err, expect.anything());
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
  });

  it('Not now leaves without writing anything', async () => {
    const user = await finish();
    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });

    await user.click(within(dialog).getByRole('button', { name: 'Not now' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(mockUpdateLiftRecord).not.toHaveBeenCalled();
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
  });

  it('leaves out a set whose modification plans from its own max', async () => {
    const wide: LiftModificationResponse = {
      id: 'm-wide',
      lift: 'back-squat',
      name: 'Wide stance',
      description: '',
      maxMode: 'own',
      createdAt: '2026-11-01T00:00:00.000Z',
    };
    jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({ 'Back Squat': [wide] });
    // Set 1's 210 moves the modification's own max, not the squat's, so nothing changed for the squat.
    await finish(squat(record(1, 210, 5, { modifications: [{ id: 'm-wide', name: 'Wide stance' }] })));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('offers no reset for a lift with no training max, which the missing-max offer asks about', async () => {
    await finish({ ...squat(), plan: { spec: SPEC, liftMax: 0 } });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(resetDialog()).not.toBeInTheDocument();
    expect(mockFetchMissingTrainingMaxes).toHaveBeenCalledWith('5-3-1', ['Back Squat']);
  });
});
