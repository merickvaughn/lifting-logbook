import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LiftModificationResponse, LiftRecordResponse, LiftingProgramSpecResponse } from '@lifting-logbook/types';
import WorkoutLogger from './WorkoutLogger';
import type { LiftData, WorkoutLoggerProps } from './types';
import { buildDayEditsKey, writeDayEdits } from './workoutDraftStorage';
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
  fetchTrainingMaxes: jest.fn().mockResolvedValue([]),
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
    resetBasis: BASIS,
  };
}

/** What the page gives a planned linear squat for the reset: 3 sets planned at 200 against a 200 max. */
const BASIS: NonNullable<LiftData['resetBasis']> = {
  type: 'linear',
  target: 5,
  increment: 5,
  loadShare: 1,
  trainingMax: 200,
  planned: [1, 2, 3].map((setNum) => ({ setNum, weight: 200 })),
};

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

  it('reports a failed max write, undoes the holds, keeps the row to try again, and stays on the workout', async () => {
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
    // The three holds were undone, so leaving now lets the macrocycle's end read the sets.
    const undone = mockUpdateLiftRecord.mock.calls.filter((c) => c[2].holdsMax === false).map((c) => c[1]);
    expect(undone.sort()).toEqual(['rec-1', 'rec-2', 'rec-3']);
    expect(mockPush).not.toHaveBeenCalled();
    // Focus is back on the row's answer, not lost with the disabled button.
    expect(within(dialog).getByRole('button', { name: 'Yes, set 215 lbs' })).toHaveFocus();

    // Trying again holds the sets again and writes the max.
    await user.click(within(dialog).getByRole('button', { name: 'Yes, set 215 lbs' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledTimes(2);
  });

  it('reports a failed hold, undoes the holds that saved, and writes no max', async () => {
    const err = new Error('boom');
    mockUpdateLiftRecord.mockRejectedValueOnce(err);
    const user = await finish();
    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });

    await user.click(within(dialog).getByRole('button', { name: 'Yes, set 215 lbs' }));

    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    expect(mockLogClientError).toHaveBeenCalledWith('updateLiftRecord', err, expect.anything());
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
    // rec-1's hold failed; the other two saved and are undone.
    const undone = mockUpdateLiftRecord.mock.calls.filter((c) => c[2].holdsMax === false).map((c) => c[1]);
    expect(undone.sort()).toEqual(['rec-2', 'rec-3']);
  });

  it('ignores Esc while an answer is saving', async () => {
    let release: () => void = () => undefined;
    mockUpdateLiftRecord.mockImplementation(
      (_p, id) =>
        new Promise((resolve) => {
          const done = () => resolve({ ...record(Number(id.slice(4))), holdsMax: true });
          const before = release;
          release = () => {
            before();
            done();
          };
        }),
    );
    const user = await finish();
    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });

    await user.click(within(dialog).getByRole('button', { name: 'Yes, set 215 lbs' }));
    await user.keyboard('{Escape}');

    expect(resetDialog()).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledTimes(1);
  });

  it('starts focus on the dialog title, not on an answer', async () => {
    await finish();
    expect(await screen.findByRole('heading', { name: 'Reset training maxes?' })).toHaveFocus();
  });

  it('offers nothing for a workout that opened with every set logged', async () => {
    const user = userEvent.setup();
    const lift = squat();
    lift.workingSets[2] = { ...lift.workingSets[2], existing: record(3) };
    render(<WorkoutLogger {...makeProps(lift)} isReadOnly />);

    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('offers nothing for a lift already answered for, whose planned sets are held', async () => {
    await finish(squat(record(1, 210, 5, { holdsMax: true })));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('offers nothing for a lift the page gave no reset basis', async () => {
    await finish({ ...squat(), resetBasis: undefined });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(resetDialog()).not.toBeInTheDocument();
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
    await finish({ ...squat(), plan: { spec: SPEC, liftMax: 0 }, resetBasis: { ...BASIS, trainingMax: null } });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(resetDialog()).not.toBeInTheDocument();
    expect(mockFetchMissingTrainingMaxes).toHaveBeenCalledWith('5-3-1', ['Back Squat']);
  });
});

describe('WorkoutLogger — Finish workout max reset for bodyweight, swapped and added lifts (#1608)', () => {
  /** Renders `props`, logs the lift's set 3 as `created`, and finishes the workout. */
  async function finishWith(props: WorkoutLoggerProps, created: LiftRecordResponse) {
    const user = userEvent.setup();
    render(<WorkoutLogger {...props} />);
    mockCreateLiftRecord.mockResolvedValueOnce(created);
    const row = screen.getByText('Set 3').closest('li');
    if (!row) throw new Error('no row for set 3');
    await user.click(within(row).getByRole('button', { name: 'Log' }));
    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));
    return user;
  }

  /** Dips planned at 3 × 8 @ 200 total against a 200 max: +20 at a 180 lb body weight. Sets 1 and 2 at `added`. */
  function dips(added: number): WorkoutLoggerProps {
    const set = (setNum: number) => record(setNum, added, 8, { id: `dips-${setNum}`, lift: 'Dips' });
    const lift: LiftData = {
      lift: 'Dips',
      isBodyweightComponent: true,
      warmUpSets: [],
      workingSets: [
        { setNum: 1, totalLoad: 200, reps: 8, amrap: false, existing: set(1) },
        { setNum: 2, totalLoad: 200, reps: 8, amrap: false, existing: set(2) },
        { setNum: 3, totalLoad: 200, reps: 8, amrap: false },
      ],
      progressionRule: { type: 'linear', increment: 5 },
      resetBasis: { ...BASIS, target: 8, planned: [1, 2, 3].map((setNum) => ({ setNum, weight: 200 })) },
    };
    return { ...makeProps(lift), hasBodyweightComponent: true, initialBodyWeight: 180 };
  }

  it('offers a bodyweight lift logged heavier a reset in total load, and Yes writes it', async () => {
    const user = await finishWith(dips(30), record(3, 30, 8, { id: 'dips-3', lift: 'Dips' }));
    const row = within(await screen.findByRole('dialog', { name: 'Reset training maxes?' })).getByRole('listitem', {
      name: 'Dips',
    });
    // 180 body weight + 30 added = 210, every set at target: 210 + 5.
    expect(row).toHaveTextContent('200 lbs → 215 lbs');
    expect(row).toHaveTextContent('You hit the target reps at 210 lbs total, with 180 lbs body weight and 30 lbs added.');

    await user.click(within(row).getByRole('button', { name: 'Yes, set 215 lbs' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledWith('5-3-1', { maxes: [{ lift: 'Dips', weight: 215, unit: 'lbs' }] });
    expect(mockUpdateLiftRecord.mock.calls.map((c) => c[1]).sort()).toEqual(['dips-1', 'dips-2', 'dips-3']);
  });

  it('offers nothing for a bodyweight lift logged at its planned added load', async () => {
    await finishWith(dips(20), record(3, 20, 8, { id: 'dips-3', lift: 'Dips' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('offers a swapped-in lift a reset from its own sets and max, leaving a set stored under the slot’s lift', async () => {
    // Front Squat took Back Squat's slot after set 1, which is stored under Back Squat.
    const front = (setNum: number) => record(setNum, 160, 5, { id: `fs-${setNum}`, lift: 'Front Squat' });
    const lift: LiftData = {
      lift: 'Front Squat',
      isBodyweightComponent: false,
      warmUpSets: [],
      workingSets: [
        { setNum: 1, totalLoad: 150, reps: 5, amrap: false, existing: { ...record(1, 210), storedLift: 'Back Squat' } },
        { setNum: 2, totalLoad: 150, reps: 5, amrap: false, existing: front(2) },
        { setNum: 3, totalLoad: 150, reps: 5, amrap: false },
      ],
      progressionRule: { type: 'linear', increment: 5 },
      resetBasis: { ...BASIS, trainingMax: 150, planned: [1, 2, 3].map((setNum) => ({ setNum, weight: 150 })) },
    };
    const user = await finishWith(makeProps(lift), front(3));
    const row = within(await screen.findByRole('dialog', { name: 'Reset training maxes?' })).getByRole('listitem', {
      name: 'Front Squat',
    });
    // Its own sets at 160 hit the target: 160 + 5. Back Squat's 210 isn't read.
    expect(row).toHaveTextContent('150 lbs → 165 lbs');

    await user.click(within(row).getByRole('button', { name: 'Yes, set 165 lbs' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledWith('5-3-1', {
      maxes: [{ lift: 'Front Squat', weight: 165, unit: 'lbs' }],
    });
    expect(mockUpdateLiftRecord.mock.calls.map((c) => c[1]).sort()).toEqual(['fs-2', 'fs-3']);
  });

  it('doesn’t ask again about a lift added for the day that was answered No', async () => {
    // The squat's set 3 was dropped, so the workout finishes without it and opens loggable again.
    writeDayEdits(buildDayEditsKey('5-3-1', 1, 1, 'mc-1'), { added: {}, dropped: ['0:Back Squat-3'] });
    const held = (setNum: number) =>
      record(setNum, 160, 5, { id: `fs-${setNum}`, lift: 'Front Squat', holdsMax: true });
    const added: LiftData = {
      lift: 'Front Squat',
      isBodyweightComponent: false,
      warmUpSets: [],
      workingSets: [1, 2].map((setNum) => ({ setNum, totalLoad: 150, reps: 5, amrap: false, existing: held(setNum) })),
      progressionRule: { type: 'linear', increment: 5 },
      added: true,
      resetBasis: { ...BASIS, trainingMax: 150, planned: [] },
    };
    const props = { ...makeProps(squat(record(1))), lifts: [squat(record(1)), added] };

    const user = userEvent.setup();
    const { unmount } = render(<WorkoutLogger {...props} />);
    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));
    const row = within(await screen.findByRole('dialog', { name: 'Reset training maxes?' })).getByRole('listitem', {
      name: 'Front Squat',
    });
    await user.click(within(row).getByRole('button', { name: 'No, keep 150 lbs' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    unmount();
    mockPush.mockClear();

    render(<WorkoutLogger {...props} />);
    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('asks again about an answered added lift once one of its sets is corrected', async () => {
    writeDayEdits(buildDayEditsKey('5-3-1', 1, 1, 'mc-1'), { added: {}, dropped: ['0:Back Squat-3'] });
    const held = (setNum: number, weight = 160) =>
      record(setNum, weight, 5, { id: `fs-${setNum}`, lift: 'Front Squat', holdsMax: true });
    const added = (first: LiftRecordResponse): LiftData => ({
      lift: 'Front Squat',
      isBodyweightComponent: false,
      warmUpSets: [],
      workingSets: [first, held(2)].map((existing) => ({
        setNum: existing.setNum,
        totalLoad: 150,
        reps: 5,
        amrap: false,
        existing,
      })),
      progressionRule: { type: 'linear', increment: 5 },
      added: true,
      resetBasis: { ...BASIS, trainingMax: 150, planned: [] },
    });
    const props = (first: LiftRecordResponse) => ({
      ...makeProps(squat(record(1))),
      lifts: [squat(record(1)), added(first)],
    });

    const user = userEvent.setup();
    const { unmount } = render(<WorkoutLogger {...props(held(1))} />);
    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));
    const first = within(await screen.findByRole('dialog', { name: 'Reset training maxes?' })).getByRole('listitem', {
      name: 'Front Squat',
    });
    await user.click(within(first).getByRole('button', { name: 'No, keep 150 lbs' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    unmount();

    // Set 1 corrected from 160 to 185 on a later visit: the answer read 160, so 185 is asked about.
    render(<WorkoutLogger {...props(held(1, 185))} />);
    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));

    const again = within(await screen.findByRole('dialog', { name: 'Reset training maxes?' })).getByRole('listitem', {
      name: 'Front Squat',
    });
    expect(again).toHaveTextContent('150 lbs → 190 lbs');
  });

  it('keeps reading an edited set as stored under the slot’s earlier lift', async () => {
    const front = (setNum: number) => record(setNum, 160, 5, { id: `fs-${setNum}`, lift: 'Front Squat' });
    const lift: LiftData = {
      lift: 'Front Squat',
      isBodyweightComponent: false,
      warmUpSets: [],
      workingSets: [
        { setNum: 1, totalLoad: 150, reps: 5, amrap: false, existing: { ...record(1, 210), storedLift: 'Back Squat' } },
        { setNum: 2, totalLoad: 150, reps: 5, amrap: false, existing: front(2) },
        { setNum: 3, totalLoad: 150, reps: 5, amrap: false },
      ],
      progressionRule: { type: 'linear', increment: 5 },
      resetBasis: { ...BASIS, trainingMax: 150, planned: [1, 2, 3].map((setNum) => ({ setNum, weight: 150 })) },
    };
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps(lift)} />);
    // The saved record, as the API returns it, doesn't say which lift it's listed under.
    mockUpdateLiftRecord.mockResolvedValueOnce(record(1, 210));
    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockUpdateLiftRecord).toHaveBeenCalledTimes(1));

    mockCreateLiftRecord.mockResolvedValueOnce(front(3));
    const row = screen.getByText('Set 3').closest('li');
    if (!row) throw new Error('no row for set 3');
    await user.click(within(row).getByRole('button', { name: 'Log' }));
    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));

    const reset = within(await screen.findByRole('dialog', { name: 'Reset training maxes?' })).getByRole('listitem', {
      name: 'Front Squat',
    });
    // Still its own sets at 160, not Back Squat's 210.
    expect(reset).toHaveTextContent('150 lbs → 165 lbs');
    await user.click(within(reset).getByRole('button', { name: 'No, keep 150 lbs' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    const holds = mockUpdateLiftRecord.mock.calls.filter((c) => c[2].holdsMax === true).map((c) => c[1]);
    expect(holds.sort()).toEqual(['fs-2', 'fs-3']);
  });

  it('asks for the body weight when a swap or + Lift brings in a bodyweight lift', () => {
    const props = makeProps(squat());
    const { rerender } = render(<WorkoutLogger {...props} />);
    expect(screen.queryByRole('heading', { name: 'Body Weight' })).not.toBeInTheDocument();

    const dips: LiftData = {
      lift: 'Dips',
      isBodyweightComponent: true,
      warmUpSets: [],
      workingSets: [{ setNum: 1, totalLoad: 200, reps: 8, amrap: false }],
      progressionRule: { type: 'linear', increment: 5 },
      added: true,
    };
    // The page reloads with the lift added: the logger stays mounted with the new lifts.
    rerender(<WorkoutLogger {...props} lifts={[squat(), dips]} hasBodyweightComponent />);

    expect(screen.getByRole('heading', { name: 'Body Weight' })).toBeInTheDocument();
  });
});

describe('WorkoutLogger — Finish workout reads each set against the weight it was offered at (#1609)', () => {
  /** Logs set 3 as `created` (at its prefill) and finishes the workout. */
  async function finishWith(props: WorkoutLoggerProps, created: LiftRecordResponse) {
    const user = userEvent.setup();
    render(<WorkoutLogger {...props} />);
    mockCreateLiftRecord.mockResolvedValueOnce(created);
    const row = screen.getByText('Set 3').closest('li');
    if (!row) throw new Error('no row for set 3');
    await user.click(within(row).getByRole('button', { name: 'Log' }));
    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));
  }

  it('reads sets logged at their offer as unchanged after the max moved mid-workout', async () => {
    // Sets 1 and 2 were offered and logged at 200; the max has since moved to 210, so the page now
    // plans 210 for every set.
    const at200 = (setNum: number) => record(setNum, 200, 5, { plannedWeight: 200 });
    const lift: LiftData = {
      ...squat(),
      workingSets: [
        { setNum: 1, totalLoad: 210, reps: 5, amrap: false, existing: at200(1) },
        { setNum: 2, totalLoad: 210, reps: 5, amrap: false, existing: at200(2) },
        { setNum: 3, totalLoad: 210, reps: 5, amrap: false },
      ],
      plan: { spec: SPEC, liftMax: 210 },
      resetBasis: { ...BASIS, trainingMax: 210, planned: [1, 2, 3].map((setNum) => ({ setNum, weight: 210 })) },
    };
    await finishWith(makeProps(lift), record(3, 210, 5, { plannedWeight: 210 }));

    expect(mockCreateLiftRecord).toHaveBeenCalledWith(
      '5-3-1',
      expect.objectContaining({ setNum: 3, weight: 210, plannedWeight: 210 }),
      'mc-1',
    );
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('reads a bodyweight lift’s sets at their stored offer after the body weight changed', async () => {
    // Offered +20 at a 180 body weight on an earlier visit; today's 185 plans +15.
    const dips = (setNum: number, added: number) =>
      record(setNum, added, 8, { id: `dips-${setNum}`, lift: 'Dips', plannedWeight: added });
    const lift: LiftData = {
      lift: 'Dips',
      isBodyweightComponent: true,
      warmUpSets: [],
      workingSets: [
        { setNum: 1, totalLoad: 200, reps: 8, amrap: false, existing: dips(1, 20) },
        { setNum: 2, totalLoad: 200, reps: 8, amrap: false, existing: dips(2, 20) },
        { setNum: 3, totalLoad: 200, reps: 8, amrap: false },
      ],
      progressionRule: { type: 'linear', increment: 5 },
      resetBasis: { ...BASIS, target: 8 },
    };
    await finishWith({ ...makeProps(lift), hasBodyweightComponent: true, initialBodyWeight: 185 }, dips(3, 15));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1'));
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('offers a reset for a set added past the plan on a visit to a fully logged workout', async () => {
    // Set 4 was added on an earlier visit and left; every planned set is logged, from before the
    // planned weight was stored.
    writeDayEdits(buildDayEditsKey('5-3-1', 1, 1, 'mc-1'), {
      added: { '0:Back Squat': [{ setNum: 4, totalLoad: 200, reps: 5 }] },
      dropped: [],
    });
    const lift = squat(record(1));
    lift.workingSets[2] = { ...lift.workingSets[2], existing: record(3) };
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps(lift)} isReadOnly />);

    const row = (await screen.findByText('Set 4')).closest('li');
    if (!row) throw new Error('no row for set 4');
    await user.clear(within(row).getByLabelText('Weight in lbs'));
    await user.type(within(row).getByLabelText('Weight in lbs'), '230');
    mockCreateLiftRecord.mockResolvedValueOnce(record(4, 230, 5, { holdsMax: true }));
    await user.click(within(row).getByRole('button', { name: 'Log' }));
    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));

    const reset = within(await screen.findByRole('dialog', { name: 'Reset training maxes?' })).getByRole('listitem', {
      name: 'Back Squat',
    });
    // The planned sets read as planned; the added 230 at target proposes 230 + 5.
    expect(reset).toHaveTextContent('200 lbs → 235 lbs');
  });
});
