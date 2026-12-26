import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@/lib/__tests__/fastUserEvent';
import type { LiftModificationResponse, LiftRecordResponse, LiftingProgramSpecResponse } from '@lifting-logbook/types';
import WorkoutLogger from './WorkoutLogger';
import { sendQueued, setOutboxOwner } from '@/lib/setOutbox';
import type { ComplexSlot, LiftData, WorkoutLoggerProps } from './types';
import { buildDayEditsKey, writeDayEdits } from '@/lib/workoutDayEdits';
import {
  createLiftRecord,
  fetchLiftModificationsByLift,
  fetchMissingTrainingMaxes,
  updateBarbellComplex,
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
  endWorkout: jest.fn(() => Promise.resolve()),
  createLiftRecord: jest.fn(),
  deleteLiftRecord: jest.fn(),
  fetchBarbellComplexes: jest.fn().mockResolvedValue([]),
  updateBarbellComplex: jest.fn(),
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
  await user.click(within(row).getByRole('button', { name: /^Log set \d+$/ }));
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
  window.sessionStorage.clear();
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

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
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

  it('names a lift the program stores under a custom lift’s id, and writes its max under the id (#1758)', async () => {
    const user = userEvent.setup();
    const custom = { lift: 'custom-lift-7' };
    const base = squat(record(1, 210, 5, custom));
    const lift: LiftData = {
      ...base,
      lift: 'custom-lift-7',
      workingSets: base.workingSets.map((ws) => (ws.existing ? { ...ws, existing: { ...ws.existing, ...custom } } : ws)),
    };
    render(<WorkoutLogger {...makeProps(lift)} customLifts={[{ id: 'custom-lift-7', name: 'Landmine Press' }]} />);
    mockCreateLiftRecord.mockResolvedValueOnce(record(3, 200, 5, custom));
    const setRow = screen.getByText('Set 3').closest('li');
    if (!setRow) throw new Error('no row for set 3');
    await user.click(within(setRow).getByRole('button', { name: /^Log set \d+$/ }));
    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));

    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });
    const row = within(dialog).getByRole('listitem', { name: 'Landmine Press' });
    expect(row).toHaveTextContent('Landmine Press: 200 lbs → 215 lbs.');
    await user.click(within(row).getByRole('button', { name: 'Yes, set 215 lbs' }));

    await waitFor(() => expect(mockUpdateTrainingMaxes).toHaveBeenCalledWith('5-3-1', {
      maxes: [{ lift: 'custom-lift-7', weight: 215, unit: 'lbs' }],
    }));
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

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(mockUpdateLiftRecord.mock.calls.map((c) => c[1]).sort()).toEqual(['rec-1', 'rec-2', 'rec-3']);
    expect(mockUpdateLiftRecord).toHaveBeenCalledWith('5-3-1', 'rec-1', { holdsMax: true }, 'mc-1');
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
  });

  it('finishes as before, with no reset offer, when every set was logged as planned', async () => {
    await finish(squat(record(1)));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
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
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Yes, set 215 lbs' })).toHaveFocus());

    // Trying again holds the sets again and writes the max.
    await user.click(within(dialog).getByRole('button', { name: 'Yes, set 215 lbs' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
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
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledTimes(1);
  });

  it('starts focus on the dialog title, not on an answer', async () => {
    await finish();
    const title = await screen.findByRole('heading', { name: 'Reset training maxes?' });
    await waitFor(() => expect(title).toHaveFocus());
  });

  it('offers nothing for a workout that opened with every set logged', async () => {
    const user = userEvent.setup();
    const lift = squat();
    lift.workingSets[2] = { ...lift.workingSets[2], existing: record(3) };
    render(<WorkoutLogger {...makeProps(lift)} isReadOnly />);

    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('offers nothing for a lift already answered for, whose planned sets are held', async () => {
    await finish(squat(record(1, 210, 5, { holdsMax: true })));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('offers nothing for a lift with a set not sent yet, whose record it can’t hold (#2878)', async () => {
    setOutboxOwner('user-a');
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps(squat())} />);
    mockCreateLiftRecord.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await user.click(screen.getByRole('button', { name: 'Log set 3' }));
    await screen.findByText('Not sent yet');
    await user.click(screen.getByRole('button', { name: 'Finish workout' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(resetDialog()).not.toBeInTheDocument();
    expect(mockUpdateLiftRecord).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('offers a lift whose waiting set is sent while Finish asks, and holds the stored set (#2898)', async () => {
    setOutboxOwner('user-a');
    // The queue is sent while the lifter reads Finish's question, as `SetOutboxSender` would.
    const confirm = jest.spyOn(window, 'confirm').mockImplementation(() => {
      void sendQueued(
        { create: async () => record(3), update: async () => record(3), remove: async () => undefined },
        { refusal: () => 'refused' },
      );
      return true;
    });
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps(squat())} />);
    mockCreateLiftRecord.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await user.click(screen.getByRole('button', { name: 'Log set 3' }));
    await screen.findByText('Not sent yet');
    await user.click(screen.getByRole('button', { name: 'Finish workout' }));

    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });
    const row = within(dialog).getByRole('listitem', { name: 'Back Squat' });
    await user.click(within(row).getByRole('button', { name: 'Yes, set 215 lbs' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    // The sent set is held by the id the server gave it, not the one it waited under.
    for (const id of ['rec-1', 'rec-2', 'rec-3']) {
      expect(mockUpdateLiftRecord).toHaveBeenCalledWith('5-3-1', id, { holdsMax: true }, 'mc-1');
    }
    expect(mockUpdateLiftRecord).toHaveBeenCalledTimes(3);
    confirm.mockRestore();
  });

  it('offers nothing for a lift the page gave no reset basis', async () => {
    await finish({ ...squat(), resetBasis: undefined });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('Not now leaves without writing anything', async () => {
    const user = await finish();
    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });

    await user.click(within(dialog).getByRole('button', { name: 'Not now' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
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
      takesAmount: false,
      defaultAmount: null,
      createdAt: '2026-11-01T00:00:00.000Z',
    };
    jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({ 'Back Squat': [wide] });
    // Set 1's 210 moves the modification's own max, not the squat's, so nothing changed for the squat.
    await finish(squat(record(1, 210, 5, { modifications: [{ id: 'm-wide', name: 'Wide stance' }] })));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('offers no reset for a lift with no training max, which the missing-max offer asks about', async () => {
    await finish({ ...squat(), plan: { spec: SPEC, liftMax: 0 }, resetBasis: { ...BASIS, trainingMax: null } });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(resetDialog()).not.toBeInTheDocument();
    expect(mockFetchMissingTrainingMaxes).toHaveBeenCalledWith('5-3-1', ['Back Squat']);
  });
});

const mockUpdateBarbellComplex = jest.mocked(updateBarbellComplex);

/**
 * The Bear complex with a max of its own of 100, planned at 2 working sets of 100 on a row with no
 * load percentage, and nothing logged.
 */
function bear(overrides: Partial<ComplexSlot> = {}): ComplexSlot {
  return {
    complex: {
      found: true,
      name: 'Bear',
      components: [
        { lift: 'deadlift', reps: 1, name: 'Deadlift' },
        { lift: 'front-squat', reps: 2, name: 'Front Squat' },
      ],
      ownMax: true,
      missing: [],
    },
    tm: 100,
    workWeights: [100, 100],
    ordinal: 0,
    logged: [],
    timerAvailable: false,
    resetBasis: { complexId: 'c-bear', trainingMax: 100, loadShare: 1, increment: 5, added: false, planned: [100, 100] },
    ...overrides,
  };
}

/** Saves complex sets as `<slot ordinal>-<round>-<setNum>`, after `gate` when one is given. */
function saveComplexSets(gate?: Promise<void>) {
  mockCreateLiftRecord.mockImplementation(async (_p, body) => {
    if (body.complex === undefined) return record(3);
    await gate;
    const id = `bear-${body.complexRound}-${body.setNum}`;
    return { ...record(body.setNum, body.weight, body.reps), id, lift: body.lift };
  });
}

/** Adds a round of Bear at `weight` on the `index`th Bear card and saves it. */
async function logRound(user: ReturnType<typeof userEvent.setup>, weight: number, index = 0) {
  const card = screen.getAllByRole('region', { name: 'Bear' })[index];
  const load = within(card).getByLabelText('Weight (lbs) for Bear');
  await user.clear(load);
  await user.type(load, String(weight));
  await user.click(within(card).getByRole('button', { name: 'Add a round of Bear' }));
  await user.click(within(card).getByRole('button', { name: 'Save Bear rounds' }));
  return card;
}

/** Logs the squat's set 3 as planned and finishes: the squat, logged as planned, is offered nothing. */
async function logSquatAndFinish(user: ReturnType<typeof userEvent.setup>) {
  const row = screen.getByText('Set 3').closest('li');
  if (!row) throw new Error('no row for set 3');
  await user.click(within(row).getByRole('button', { name: /^Log set \d+$/ }));
  await user.click(await screen.findByRole('button', { name: 'Finish workout' }));
}

/** Logs a round of Bear at `weight` on its card, then logs the squat and finishes. */
async function finishWithComplex(weight: number, slot: ComplexSlot = bear()) {
  const user = userEvent.setup();
  saveComplexSets();
  render(<WorkoutLogger {...makeProps(squat(record(1)))} complexes={[slot]} />);
  const card = await logRound(user, weight);
  await within(card).findByRole('list', { name: 'Bear logged rounds' });
  await logSquatAndFinish(user);
  return user;
}

const BEAR_CONTEXT = { program: '5-3-1', lift: 'Bear', complexId: 'c-bear' };

describe('WorkoutLogger — Finish workout complex-max reset (#1594)', () => {
  beforeEach(() => {
    mockUpdateBarbellComplex.mockResolvedValue({
      ok: true,
      data: { id: 'c-bear', name: 'Bear', components: [], interval: null, trainingMax: 115, createdAt: '2026-11-01' },
    });
  });

  it('lists a complex logged over plan; Yes writes its max and holds one of its sets, and no lift max', async () => {
    const user = await finishWithComplex(115);
    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(1);
    const row = within(dialog).getByRole('listitem', { name: 'Bear' });
    expect(row).toHaveTextContent('100 lbs → 115 lbs');
    expect(row).toHaveTextContent('Your heaviest round was at 115 lbs.');
    expect(dialog).toHaveTextContent('You changed these lifts and complexes today.');

    await user.click(within(row).getByRole('button', { name: 'Yes, set 115 lbs' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(mockUpdateBarbellComplex).toHaveBeenCalledWith('c-bear', { trainingMax: 115 });
    expect(mockUpdateLiftRecord.mock.calls.map((c) => [c[1], c[2]])).toEqual([['bear-1-1', { holdsMax: true }]]);
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
  });

  it('No holds one of the complex’s sets and leaves its max alone', async () => {
    const user = await finishWithComplex(115);
    const row = within(await screen.findByRole('dialog', { name: 'Reset training maxes?' })).getByRole('listitem', {
      name: 'Bear',
    });

    await user.click(within(row).getByRole('button', { name: 'No, keep 100 lbs' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(mockUpdateLiftRecord.mock.calls.map((c) => c[1])).toEqual(['bear-1-1']);
    expect(mockUpdateBarbellComplex).not.toHaveBeenCalled();
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
  });

  it('reports a failed complex-max write, undoes the holds, and stays on the workout', async () => {
    const err = new Error('boom');
    mockUpdateBarbellComplex.mockRejectedValueOnce(err);
    const user = await finishWithComplex(115);
    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });

    await user.click(within(dialog).getByRole('button', { name: 'Yes, set 115 lbs' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      "Couldn't save your answer for Bear. Try again, or choose Not now.",
    );
    expect(mockLogClientError).toHaveBeenCalledWith('updateBarbellComplex', err, {
      ...BEAR_CONTEXT,
      source: 'finish-max-reset',
      accept: true,
    });
    const undone = mockUpdateLiftRecord.mock.calls.filter((c) => c[2].holdsMax === false).map((c) => c[1]);
    expect(undone).toEqual(['bear-1-1']);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('holds a set of the heaviest round, not a lighter one before it', async () => {
    const user = userEvent.setup();
    saveComplexSets();
    render(<WorkoutLogger {...makeProps(squat(record(1)))} complexes={[bear()]} />);
    await logRound(user, 80);
    const card = await logRound(user, 115);
    await within(card).findByText('Saved round 2.');
    await logSquatAndFinish(user);
    const row = within(await screen.findByRole('dialog', { name: 'Reset training maxes?' })).getByRole('listitem', {
      name: 'Bear',
    });

    await user.click(within(row).getByRole('button', { name: 'No, keep 100 lbs' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    // Set numbers run on across rounds: round 2's sets are 3 and 4.
    expect(mockUpdateLiftRecord.mock.calls.map((c) => c[1])).toEqual(['bear-2-3']);
  });

  it('asks once about a complex the day plans twice, from the slot whose rounds changed', async () => {
    const user = userEvent.setup();
    saveComplexSets();
    const second = bear({ ordinal: 1 });
    render(<WorkoutLogger {...makeProps(squat(record(1)))} complexes={[bear(), second]} />);
    await logRound(user, 100, 0);
    const card = await logRound(user, 115, 1);
    await within(card).findByRole('list', { name: 'Bear logged rounds' });
    await logSquatAndFinish(user);

    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(1);
    expect(within(dialog).getByRole('listitem', { name: 'Bear' })).toHaveTextContent('100 lbs → 115 lbs');
  });

  it('asks once about a complex changed in both its slots, from the first', async () => {
    const user = userEvent.setup();
    saveComplexSets();
    render(<WorkoutLogger {...makeProps(squat(record(1)))} complexes={[bear(), bear({ ordinal: 1 })]} />);
    await logRound(user, 110, 0);
    const card = await logRound(user, 115, 1);
    await within(card).findByRole('list', { name: 'Bear logged rounds' });
    await logSquatAndFinish(user);

    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(1);
    expect(within(dialog).getByRole('listitem', { name: 'Bear' })).toHaveTextContent('100 lbs → 110 lbs');
  });

  it('offers nothing for a complex already answered for in its other slot today', async () => {
    const held = { id: 'old', setNum: 1, weight: 120, reps: 1, lift: 'deadlift', complexRound: 1, holdsMax: true as const };
    const user = userEvent.setup();
    saveComplexSets();
    render(
      <WorkoutLogger {...makeProps(squat(record(1)))} complexes={[bear({ logged: [held] }), bear({ ordinal: 1 })]} />,
    );
    const card = await logRound(user, 115, 1);
    await within(card).findByRole('list', { name: 'Bear logged rounds' });
    await logSquatAndFinish(user);

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('reads a round whose save finished after the overview unmounted its card', async () => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const user = userEvent.setup();
    saveComplexSets(gate);
    render(<WorkoutLogger {...makeProps(squat(record(1)))} complexes={[bear()]} />);
    await logRound(user, 115);
    await user.click(screen.getByRole('button', { name: /^Overview/ }));
    expect(screen.queryByRole('region', { name: 'Bear' })).not.toBeInTheDocument();
    open();
    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(2));
    await user.click(screen.getByRole('button', { name: 'Switch to per-lift view' }));
    await within(screen.getByRole('region', { name: 'Bear' })).findByRole('list', { name: 'Bear logged rounds' });

    await logSquatAndFinish(user);

    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });
    expect(within(dialog).getByRole('listitem', { name: 'Bear' })).toHaveTextContent('100 lbs → 115 lbs');
  });

  it('does not offer a round again when the overview is closed before its save ends (#2180)', async () => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const user = userEvent.setup();
    saveComplexSets(gate);
    render(<WorkoutLogger {...makeProps(squat(record(1)))} complexes={[bear()]} />);
    await logRound(user, 115);
    await user.click(screen.getByRole('button', { name: /^Overview/ }));
    await user.click(screen.getByRole('button', { name: 'Switch to per-lift view' }));
    const card = screen.getByRole('region', { name: 'Bear' });
    expect(within(card).getByRole('button', { name: 'Add a round of Bear' })).toBeDisabled();

    open();
    await within(card).findByRole('list', { name: 'Bear logged rounds' });
    expect(within(card).queryByText(/not saved yet|partly saved/)).not.toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Add a round of Bear' })).toBeEnabled();
    expect(mockCreateLiftRecord).toHaveBeenCalledTimes(2);
  });

  it('keeps a round added but not saved through Finish workout (#2180)', async () => {
    const user = userEvent.setup();
    saveComplexSets();
    const { unmount } = render(<WorkoutLogger {...makeProps(squat(record(1)))} complexes={[bear()]} />);
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    await logSquatAndFinish(user);
    await waitFor(() => expect(mockPush).toHaveBeenCalled());
    unmount();

    render(<WorkoutLogger {...makeProps(squat(record(1)))} complexes={[bear()]} />);
    expect(screen.getByText('Round 1, not saved yet')).toBeInTheDocument();
  });

  it('offers nothing for a complex logged at its planned weight', async () => {
    await finishWithComplex(100);
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('offers nothing for a complex the page gave no reset basis, as one with no max of its own', async () => {
    await finishWithComplex(115, bear({ resetBasis: undefined }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('offers nothing for a complex on a visit to a fully logged workout, though its lifts are read', async () => {
    // Bear's rounds were logged over plan on an earlier visit. A complex set stores no weight it was
    // offered at, so on a visit to a fully logged workout its rounds aren't read.
    const round = { id: 'old', setNum: 1, weight: 115, reps: 1, lift: 'deadlift', complexRound: 1 };
    const lift = squat();
    lift.workingSets[2] = { ...lift.workingSets[2], existing: record(3) };
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps(lift)} isReadOnly complexes={[bear({ logged: [round] })]} />);

    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('offers nothing for a complex already answered for, whose sets are held', async () => {
    const held = { id: 'old', setNum: 1, weight: 120, reps: 1, lift: 'deadlift', complexRound: 1, holdsMax: true as const };
    await finishWithComplex(115, bear({ logged: [held] }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(resetDialog()).not.toBeInTheDocument();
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
    await user.click(within(row).getByRole('button', { name: /^Log set \d+$/ }));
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

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledWith('5-3-1', { maxes: [{ lift: 'Dips', weight: 215, unit: 'lbs' }] });
    expect(mockUpdateLiftRecord.mock.calls.map((c) => c[1]).sort()).toEqual(['dips-1', 'dips-2', 'dips-3']);
  });

  it('offers nothing for a bodyweight lift logged at its planned added load', async () => {
    await finishWith(dips(20), record(3, 20, 8, { id: 'dips-3', lift: 'Dips' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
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

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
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
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    unmount();
    mockPush.mockClear();

    render(<WorkoutLogger {...props} />);
    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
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
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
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
    await user.click(screen.getByRole('button', { name: /^Save set \d+$/ }));
    await waitFor(() => expect(mockUpdateLiftRecord).toHaveBeenCalledTimes(1));

    mockCreateLiftRecord.mockResolvedValueOnce(front(3));
    const row = screen.getByText('Set 3').closest('li');
    if (!row) throw new Error('no row for set 3');
    await user.click(within(row).getByRole('button', { name: /^Log set \d+$/ }));
    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));

    const reset = within(await screen.findByRole('dialog', { name: 'Reset training maxes?' })).getByRole('listitem', {
      name: 'Front Squat',
    });
    // Still its own sets at 160, not Back Squat's 210.
    expect(reset).toHaveTextContent('150 lbs → 165 lbs');
    await user.click(within(reset).getByRole('button', { name: 'No, keep 150 lbs' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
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
    await user.click(within(row).getByRole('button', { name: /^Log set \d+$/ }));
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
      expect.any(String),
    );
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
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

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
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
    await user.clear(within(row).getByLabelText(/^Set \d+ weight in lbs$/));
    await user.type(within(row).getByLabelText(/^Set \d+ weight in lbs$/), '230');
    mockCreateLiftRecord.mockResolvedValueOnce(record(4, 230, 5, { holdsMax: true }));
    await user.click(within(row).getByRole('button', { name: /^Log set \d+$/ }));
    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));

    const reset = within(await screen.findByRole('dialog', { name: 'Reset training maxes?' })).getByRole('listitem', {
      name: 'Back Squat',
    });
    // The planned sets read as planned; the added 230 at target proposes 230 + 5.
    expect(reset).toHaveTextContent('200 lbs → 235 lbs');
  });
});

// spec: rule-318
describe('WorkoutLogger — asks the max reset when a logged workout moved in (#2790)', () => {
  /** Every planned set logged, as a moved-in workout arrives; set 1 heavier than planned. */
  function moved(first: LiftRecordResponse = record(1, 210)): LiftData {
    const lift = squat(first);
    return { ...lift, workingSets: lift.workingSets.map((ws) => (ws.existing ? ws : { ...ws, existing: record(ws.setNum) })) };
  }

  it('asks on opening, and Yes writes the max, holds the sets and stays on the workout', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps(moved())} isReadOnly askMaxesOnOpen />);
    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });
    // Not "today": the sets came from another day.
    expect(dialog).toHaveAccessibleDescription(expect.stringContaining('sets moved in with the workout'));
    const row = within(dialog).getByRole('listitem', { name: 'Back Squat' });
    expect(row).toHaveTextContent('200 lbs → 215 lbs');

    await user.click(within(row).getByRole('button', { name: 'Yes, set 215 lbs' }));

    await waitFor(() => expect(resetDialog()).not.toBeInTheDocument());
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledWith('5-3-1', { maxes: [{ lift: 'Back Squat', weight: 215, unit: 'lbs' }] });
    expect(mockUpdateLiftRecord.mock.calls.map((c) => c[1]).sort()).toEqual(['rec-1', 'rec-2', 'rec-3']);
    // Not Finish workout: no missing-max question and no leaving.
    expect(mockFetchMissingTrainingMaxes).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('Not now leaves the sets unheld, for the end of the macrocycle, and stays on the workout', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps(moved())} isReadOnly askMaxesOnOpen />);
    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });
    await user.click(within(dialog).getByRole('button', { name: 'Not now' }));

    await waitFor(() => expect(resetDialog()).not.toBeInTheDocument());
    expect(mockUpdateLiftRecord).not.toHaveBeenCalled();
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('puts focus back on the shown lift’s heading once answered, on a workout with sets still to log', async () => {
    const user = userEvent.setup();
    // Sets 1 and 2 moved in; set 3 is still to log, so the logger, not the overview, shows.
    render(<WorkoutLogger {...makeProps(squat())} askMaxesOnOpen />);
    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });
    await user.click(within(dialog).getByRole('button', { name: 'Not now' }));

    await waitFor(() => expect(document.activeElement).toHaveAttribute('data-position-heading'));
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('asks nothing for sets that moved in already held', () => {
    render(<WorkoutLogger {...makeProps(moved(record(1, 210, 5, { holdsMax: true })))} isReadOnly askMaxesOnOpen />);
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('asks nothing on opening without the flag', () => {
    render(<WorkoutLogger {...makeProps(moved())} isReadOnly />);
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('asks once: Back to the workout restores the flag’s props but asks nothing again', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<WorkoutLogger {...makeProps(moved())} isReadOnly askMaxesOnOpen />);
    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });
    await user.click(within(dialog).getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(resetDialog()).not.toBeInTheDocument());
    unmount();

    // The router's cache brings the page back as it arrived, with the sets unheld.
    render(<WorkoutLogger {...makeProps(moved())} isReadOnly askMaxesOnOpen />);
    expect(resetDialog()).not.toBeInTheDocument();
  });

  it('doesn’t ask again on Finish workout about a lift answered on arrival', async () => {
    const user = userEvent.setup();
    // Sets 1 and 2 moved in; set 3 is still to log.
    render(<WorkoutLogger {...makeProps(squat())} askMaxesOnOpen />);
    const dialog = await screen.findByRole('dialog', { name: 'Reset training maxes?' });
    await user.click(within(dialog).getByRole('button', { name: 'Yes, set 215 lbs' }));
    await waitFor(() => expect(resetDialog()).not.toBeInTheDocument());

    mockCreateLiftRecord.mockResolvedValueOnce(record(3));
    const row = screen.getByText('Set 3').closest('li');
    if (!row) throw new Error('no row for set 3');
    await user.click(within(row).getByRole('button', { name: /^Log set \d+$/ }));
    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(resetDialog()).not.toBeInTheDocument();
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledTimes(1);
  });
});
