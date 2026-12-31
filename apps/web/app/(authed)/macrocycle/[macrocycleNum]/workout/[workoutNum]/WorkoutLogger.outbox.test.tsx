import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@/lib/__tests__/fastUserEvent';
import type { LiftRecordResponse } from '@lifting-logbook/types';
import { ApiClientError } from '@lifting-logbook/api-client';
import WorkoutLogger from './WorkoutLogger';
import type { LiftData, WorkoutLoggerProps } from './types';
import {
  createLiftRecord,
  deleteLiftRecord,
  fetchLiftModifications,
  fetchLiftModificationsByLift,
  fetchMissingTrainingMaxes,
  updateLiftRecord,
} from '@/lib/client-api';
import { queueChange, readOutbox, sendQueued, setOutboxOwner } from '@/lib/setOutbox';

// A Log that can't reach the server is kept on the device and sent later (#2878).
// spec: requirement-251

/** Tabs' channels, delivered between instances of one name in this process: jsdom has none. */
class FakeBroadcastChannel {
  static open = new Set<FakeBroadcastChannel>();
  onmessage: ((e: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) {
    FakeBroadcastChannel.open.add(this);
  }
  postMessage(data: unknown) {
    for (const other of FakeBroadcastChannel.open) {
      if (other !== this && other.name === this.name) other.onmessage?.({ data });
    }
  }
  close() {
    FakeBroadcastChannel.open.delete(this);
  }
}
Object.assign(globalThis, { BroadcastChannel: FakeBroadcastChannel });

const mockPush = jest.fn();
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));

jest.mock('@/lib/client-api', () => ({
  endWorkout: jest.fn(() => Promise.resolve()),
  createLiftRecord: jest.fn(),
  updateLiftRecord: jest.fn(),
  deleteLiftRecord: jest.fn(),
  recordBodyWeight: jest.fn(),
  rescheduleWorkout: jest.fn(),
  fetchLiftModifications: jest.fn(),
  fetchLiftModificationsByLift: jest.fn(),
  createLiftModification: jest.fn(),
  fetchMissingTrainingMaxes: jest.fn(),
  updateTrainingMaxes: jest.fn(),
  dismissMissingTrainingMax: jest.fn(),
  undismissMissingTrainingMax: jest.fn(),
}));

jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockCreateLiftRecord = jest.mocked(createLiftRecord);

function makeLift(overrides: Partial<LiftData> = {}): LiftData {
  return {
    lift: 'Back Squat',
    isBodyweightComponent: false,
    warmUpSets: [],
    workingSets: [
      { setNum: 1, totalLoad: 100, reps: 5, amrap: false },
      { setNum: 2, totalLoad: 100, reps: 5, amrap: false },
    ],
    ...overrides,
  };
}

function makeProps(overrides: Partial<WorkoutLoggerProps> = {}): WorkoutLoggerProps {
  return {
    program: '5-3-1',
    macrocycleNum: 1,
    macrocycleId: 'mc-a',
    workoutNum: 1,
    date: '2026-12-23',
    lifts: [makeLift()],
    hasBodyweightComponent: false,
    isReadOnly: false,
    initialBodyWeight: null,
    unit: 'lbs',
    ownMaxes: {},
    ...overrides,
  };
}

const offline = () => new TypeError('Failed to fetch');

function stored(id: string, setNum: number, weight = 100): LiftRecordResponse {
  return {
    id,
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-12-23',
    lift: 'Back Squat',
    setNum,
    weight,
    reps: 5,
    notes: '',
  };
}

/** Sends the queue as `SetOutboxSender` does, with `send` standing in for the API. */
async function sendNow(send: (setNum: number, weight: number) => LiftRecordResponse) {
  await act(async () => {
    await sendQueued(
      {
        create: async (q) => send(q.request.setNum, q.request.weight),
        update: async (q, _id, changes) => send(q.request.setNum, changes.weight ?? q.request.weight),
        remove: async () => undefined,
      },
      { refusal: () => 'refused' },
    );
  });
}

let confirmSpy: jest.SpyInstance<boolean, [string?]>;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchLiftModifications).mockResolvedValue([]);
  jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({ 'Back Squat': [] });
  jest.mocked(fetchMissingTrainingMaxes).mockResolvedValue([]);
  window.localStorage.clear();
  window.sessionStorage.clear();
  setOutboxOwner('user-a');
  confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  confirmSpy.mockRestore();
});

describe('WorkoutLogger — a Log that can’t reach the server (#2878)', () => {
  // spec: requirement-332
  it('stays on a lift whose last set is kept to send later, so Not sent yet stays in sight (#3393)', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockRejectedValue(offline());
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets: [{ setNum: 1, totalLoad: 100, reps: 5, amrap: false }] }), makeLift({ lift: 'Deadlift' })] })} />);

    await user.click(screen.getByRole('button', { name: 'Log set 1' }));

    expect(await screen.findByText('Not sent yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go to Back Squat' })).toHaveAttribute('aria-current', 'true');
  });

  it('keeps the set to send later and shows it as logged, not sent yet', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockRejectedValue(offline());
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: 'Log set 1' }));

    const row = (await screen.findByRole('button', { name: 'Edit set 1' })).closest('li');
    expect(within(row as HTMLElement).getByText('Not sent yet')).toBeInTheDocument();
    expect(screen.queryByText('Failed to log set. Try again.')).not.toBeInTheDocument();
    expect(readOutbox()).toEqual([
      expect.objectContaining({
        program: '5-3-1',
        macrocycleId: 'mc-a',
        request: expect.objectContaining({ lift: 'Back Squat', setNum: 1, weight: 100, reps: 5, workoutNum: 1 }),
      }),
    ]);
  });

  it.each([
    ['a timeout', new DOMException('signal timed out', 'TimeoutError')],
    ['a 503', new ApiClientError('Service Unavailable', 503)],
  ])('keeps the set after %s too', async (_, err) => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockRejectedValue(err);
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: 'Log set 1' }));

    expect(await screen.findByText('Not sent yet')).toBeInTheDocument();
    expect(readOutbox()).toHaveLength(1);
  });

  it('shows a refusal as before, and keeps nothing', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockRejectedValue(new ApiClientError('duplicate', 409));
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: 'Log set 1' }));

    expect(await screen.findByText('Failed to log set. Try again.')).toBeInTheDocument();
    expect(screen.queryByText('Not sent yet')).not.toBeInTheDocument();
    expect(readOutbox()).toEqual([]);
  });

  it('shows the set as the server stored it once it is sent', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockRejectedValue(offline());
    render(<WorkoutLogger {...makeProps()} />);
    await user.click(screen.getByRole('button', { name: 'Log set 1' }));
    await screen.findByText('Not sent yet');

    await sendNow((setNum) => stored('rec-1', setNum));

    expect(screen.queryByText('Not sent yet')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit set 1' })).toBeInTheDocument();
    expect(readOutbox()).toEqual([]);
  });

  it('shows the stored set when another tab sends it, rather than reading it as not logged', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockRejectedValue(offline());
    render(<WorkoutLogger {...makeProps()} />);
    await user.click(screen.getByRole('button', { name: 'Log set 1' }));
    await screen.findByText('Not sent yet');
    const [queued] = readOutbox();
    if (!queued) throw new Error('not queued');

    // The other tab's send: its queue change arrives first, then what the server stored.
    await act(async () => {
      window.localStorage.removeItem('set-outbox:v1:user-a');
      window.dispatchEvent(new StorageEvent('storage', { key: 'set-outbox:v1:user-a' }));
      const otherTab = new FakeBroadcastChannel('set-outbox');
      otherTab.postMessage({ owner: 'user-a', id: queued.id, record: stored('rec-1', 1) });
      otherTab.close();
    });

    expect(screen.getByRole('button', { name: 'Edit set 1' })).toBeInTheDocument();
    expect(screen.queryByText('Not sent yet')).not.toBeInTheDocument();
  });

  it('says a set the server refused on a resend couldn’t be saved', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockRejectedValue(offline());
    render(<WorkoutLogger {...makeProps()} />);
    await user.click(screen.getByRole('button', { name: 'Log set 1' }));
    await screen.findByText('Not sent yet');

    await act(async () => {
      await sendQueued(
        {
          create: () => Promise.reject(new ApiClientError('Weight is too heavy', 400)),
          update: () => Promise.reject(new Error('not called')),
          remove: () => Promise.reject(new Error('not called')),
        },
        { refusal: () => 'Weight is too heavy' },
      );
    });

    expect(screen.getByText('Couldn’t be saved')).toBeInTheDocument();
    expect(screen.queryByText('Not sent yet')).not.toBeInTheDocument();
  });

  it('shows a queued set as logged and not sent yet after a reload', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockRejectedValue(offline());
    const { unmount } = render(<WorkoutLogger {...makeProps()} />);
    await user.click(screen.getByRole('button', { name: 'Log set 1' }));
    await screen.findByText('Not sent yet');
    unmount();

    render(<WorkoutLogger {...makeProps()} />);

    const row = (await screen.findByRole('button', { name: 'Edit set 1' })).closest('li');
    expect(within(row as HTMLElement).getByText('Not sent yet')).toBeInTheDocument();
    // A queued set counts as logged, so the next set doesn't wait on it (#2885).
    expect(screen.getByRole('button', { name: 'Log set 2' })).not.toHaveAttribute('aria-disabled');
  });

  it('doesn’t show another workout’s queued set', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockRejectedValue(offline());
    const { unmount } = render(<WorkoutLogger {...makeProps({ workoutNum: 2 })} />);
    await user.click(screen.getByRole('button', { name: 'Log set 1' }));
    await screen.findByText('Not sent yet');
    unmount();

    render(<WorkoutLogger {...makeProps()} />);

    expect(screen.getByRole('button', { name: 'Log set 1' })).toBeInTheDocument();
    expect(screen.queryByText('Not sent yet')).not.toBeInTheDocument();
  });

  it('edits the waiting copy, with nothing sent to the server until the set is', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockRejectedValue(offline());
    render(<WorkoutLogger {...makeProps()} />);
    await user.click(screen.getByRole('button', { name: 'Log set 1' }));
    await user.click(await screen.findByRole('button', { name: 'Edit set 1' }));

    const weight = screen.getByLabelText(/^Set 1 weight in lbs$/);
    await user.clear(weight);
    await user.type(weight, '105');
    await user.click(screen.getByRole('button', { name: 'Save set 1' }));

    // The set as logged is what's sent first; the edit follows it to the stored set.
    await waitFor(() => expect(readOutbox()[0]?.edit?.weight).toBe(105));
    expect(readOutbox()[0]?.request.weight).toBe(100);
    expect(updateLiftRecord).not.toHaveBeenCalled();
    expect(await screen.findByText('Not sent yet')).toBeInTheDocument();
    expect(screen.getByText(/105 lbs × 5/)).toBeInTheDocument();
    expect(screen.getByText('Saved Back Squat, set 1, not sent yet.')).toBeInTheDocument();
    // Beside "Not sent yet", the row's tag says where the change is saved (#2891).
    expect(screen.getByText('Saved on this device')).toBeInTheDocument();
    expect(screen.queryByText('Saved', { exact: true })).not.toBeInTheDocument();
  });

  it('deletes the waiting copy, with nothing sent to the server until the set is', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockRejectedValue(offline());
    render(<WorkoutLogger {...makeProps()} />);
    await user.click(screen.getByRole('button', { name: 'Log set 1' }));
    await user.click(await screen.findByRole('button', { name: 'Edit set 1' }));

    await user.click(screen.getByRole('button', { name: 'Delete set 1' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Log set 1' })).toBeInTheDocument());
    // Kept, marked, so its delete reaches a server that may have stored it.
    expect(readOutbox()).toEqual([expect.objectContaining({ deleted: true })]);
    expect(deleteLiftRecord).not.toHaveBeenCalled();
    expect(screen.queryByText('Not sent yet')).not.toBeInTheDocument();
  });

  it('says sets are still waiting at Finish workout, and finishes once confirmed', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValueOnce(stored('rec-1', 1)).mockRejectedValue(offline());
    render(<WorkoutLogger {...makeProps()} />);
    await user.click(screen.getByRole('button', { name: 'Log set 1' }));
    await screen.findByRole('button', { name: 'Edit set 1' });
    await user.click(screen.getByRole('button', { name: 'Log set 2' }));
    await screen.findByText('Not sent yet');

    confirmSpy.mockReturnValueOnce(false);
    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    expect(confirmSpy).toHaveBeenCalledWith(
      '1 set hasn’t been sent yet. It’s kept on this device and sent when the connection returns. Finish anyway?',
    );
    expect(mockPush).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalled());
    // Still queued: finishing doesn't drop it.
    expect(readOutbox()).toHaveLength(1);
  });

  it('says sets are still waiting at End workout too, after the question about unlogged sets', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockRejectedValue(offline());
    render(<WorkoutLogger {...makeProps()} />);
    await user.click(screen.getByRole('button', { name: 'Log set 1' }));
    await screen.findByText('Not sent yet');

    confirmSpy.mockReturnValueOnce(true).mockReturnValueOnce(false);
    await user.click(screen.getByRole('button', { name: 'End workout' }));

    expect(confirmSpy).toHaveBeenLastCalledWith(
      '1 set hasn’t been sent yet. It’s kept on this device and sent when the connection returns. Finish anyway?',
    );
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('asks nothing extra at Finish workout when every set was sent', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValueOnce(stored('rec-1', 1)).mockResolvedValueOnce(stored('rec-2', 2));
    render(<WorkoutLogger {...makeProps()} />);
    await user.click(screen.getByRole('button', { name: 'Log set 1' }));
    await screen.findByRole('button', { name: 'Edit set 1' });
    await user.click(screen.getByRole('button', { name: 'Log set 2' }));
    // The last set opens the overview and finish view (#3393).
    await screen.findByRole('button', { name: 'Switch to per-lift view' });

    await user.click(screen.getByRole('button', { name: 'Finish workout' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalled());
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});

describe('WorkoutLogger — an edit or delete of a saved set that can’t reach the server (#2897)', () => {
  /** Set 1 already saved, at 100 lbs. */
  const savedProps = () =>
    makeProps({
      lifts: [
        makeLift({
          workingSets: [
            { setNum: 1, totalLoad: 100, reps: 5, amrap: false, existing: stored('rec-1', 1) },
            { setNum: 2, totalLoad: 100, reps: 5, amrap: false },
          ],
        }),
      ],
    });

  async function editWeight(user: ReturnType<typeof userEvent.setup>, weight: string) {
    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    const field = screen.getByLabelText(/^Set 1 weight in lbs$/);
    await user.clear(field);
    await user.type(field, weight);
    await user.click(screen.getByRole('button', { name: 'Save set 1' }));
  }

  it('keeps the edit, shows the new weight not sent yet, and stores it once the connection returns', async () => {
    const user = userEvent.setup();
    jest.mocked(updateLiftRecord).mockRejectedValue(offline());
    render(<WorkoutLogger {...savedProps()} />);

    await editWeight(user, '105');

    const row = (await screen.findByText(/105 lbs × 5/)).closest('li');
    expect(within(row as HTMLElement).getByText('Not sent yet')).toBeInTheDocument();
    expect(screen.queryByText('Failed to save changes. Try again.')).not.toBeInTheDocument();
    expect(screen.getByText('Saved Back Squat, set 1, not sent yet.')).toBeInTheDocument();

    const writes = { create: jest.fn(), update: jest.fn(), remove: jest.fn() };
    writes.update.mockImplementation(async (_q, id: string, changes: { weight?: number }) => ({
      ...stored(id, 1, changes.weight),
    }));
    await act(async () => {
      await sendQueued(writes, { refusal: () => 'refused' });
    });

    // Sent as the edit alone, to the saved set: never logged a second time.
    expect(writes.create).not.toHaveBeenCalled();
    expect(writes.update).toHaveBeenCalledWith(expect.anything(), 'rec-1', expect.objectContaining({ weight: 105 }));
    expect(readOutbox()).toEqual([]);
    expect(screen.queryByText('Not sent yet')).not.toBeInTheDocument();
    expect(screen.getByText(/105 lbs × 5/)).toBeInTheDocument();
    // The status line no longer says it waits.
    expect(screen.queryByText(/not sent yet\.$/)).not.toBeInTheDocument();
  });

  it('shows the kept edit after a reload, over the set the server still has', async () => {
    const user = userEvent.setup();
    jest.mocked(updateLiftRecord).mockRejectedValue(offline());
    const { unmount } = render(<WorkoutLogger {...savedProps()} />);
    await editWeight(user, '105');
    await screen.findByText('Not sent yet');
    unmount();

    render(<WorkoutLogger {...savedProps()} />);

    const row = (await screen.findByText(/105 lbs × 5/)).closest('li');
    expect(within(row as HTMLElement).getByText('Not sent yet')).toBeInTheDocument();
    expect(screen.queryByText(/100 lbs × 5/)).not.toBeInTheDocument();
  });

  it('keeps the delete, reads the set as not logged, and deletes it once the connection returns', async () => {
    const user = userEvent.setup();
    jest.mocked(deleteLiftRecord).mockRejectedValue(offline());
    const { unmount } = render(<WorkoutLogger {...savedProps()} />);
    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));

    await user.click(screen.getByRole('button', { name: 'Delete set 1' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Log set 1' })).toBeInTheDocument());
    expect(screen.queryByText('Failed to delete set. Try again.')).not.toBeInTheDocument();
    expect(readOutbox()).toEqual([expect.objectContaining({ deleted: true })]);
    expect(screen.getByText('Deleted Back Squat, set 1, not sent yet.')).toBeInTheDocument();
    // Nothing was written, and offline a refresh can't load the page.
    expect(mockRefresh).not.toHaveBeenCalled();

    // Still not logged after a reload, though the server still has it.
    unmount();
    const { rerender } = render(<WorkoutLogger {...savedProps()} />);
    expect(await screen.findByRole('button', { name: 'Log set 1' })).toBeInTheDocument();
    // A refresh that reads the set from the server again doesn't bring it back while its delete waits.
    rerender(<WorkoutLogger {...savedProps()} />);
    expect(screen.getByRole('button', { name: 'Log set 1' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit set 1' })).not.toBeInTheDocument();

    const writes = { create: jest.fn(), update: jest.fn(), remove: jest.fn().mockResolvedValue(undefined) };
    await act(async () => {
      await sendQueued(writes, { refusal: () => 'refused' });
    });
    expect(writes.create).not.toHaveBeenCalled();
    expect(writes.remove).toHaveBeenCalledWith(expect.anything(), 'rec-1');
    expect(readOutbox()).toEqual([]);
  });

  it('keeps a Log of the set behind its kept delete, though the connection is back', async () => {
    const user = userEvent.setup();
    jest.mocked(deleteLiftRecord).mockRejectedValue(offline());
    render(<WorkoutLogger {...savedProps()} />);
    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    await user.click(screen.getByRole('button', { name: 'Delete set 1' }));
    await screen.findByRole('button', { name: 'Log set 1' });

    jest.mocked(createLiftRecord).mockClear();
    await user.click(screen.getByRole('button', { name: 'Log set 1' }));

    // Sent first, the Log would meet the stored set the delete is for.
    expect(await screen.findByText('Logged Back Squat, set 1, not sent yet.')).toBeInTheDocument();
    expect(createLiftRecord).not.toHaveBeenCalled();
    expect(readOutbox()).toEqual([
      expect.objectContaining({ deleted: true }),
      expect.objectContaining({ request: expect.objectContaining({ setNum: 1 }) }),
    ]);
  });

  it('stops saying a kept delete is not sent once it is sent', async () => {
    const user = userEvent.setup();
    jest.mocked(deleteLiftRecord).mockRejectedValue(offline());
    render(<WorkoutLogger {...savedProps()} />);
    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    await user.click(screen.getByRole('button', { name: 'Delete set 1' }));
    expect(await screen.findByText('Deleted Back Squat, set 1, not sent yet.')).toBeInTheDocument();

    // Another workout's change still waits; the line is about this set alone.
    const other = queueChange(
      {
        id: 'other-change',
        place: { program: '5-3-1', macrocycleNum: 1, workoutNum: 2, lift: 'Back Squat', setNum: 1, date: '2026-12-24' },
        logged: stored('rec-other', 1),
      },
      { edit: { weight: 105 } },
    );
    expect(other).not.toBeNull();

    // A sent delete leaves the queue with nothing more to say about it.
    const writes = {
      create: jest.fn(),
      update: jest.fn().mockRejectedValue(offline()),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    await act(async () => {
      await sendQueued(writes, { refusal: () => 'refused' });
    });
    expect(readOutbox()).toEqual([expect.objectContaining({ id: 'other-change' })]);
    expect(screen.queryByText(/not sent yet\.$/)).not.toBeInTheDocument();
  });

  it('shows a refused edit as before, and keeps nothing', async () => {
    const user = userEvent.setup();
    jest.mocked(updateLiftRecord).mockRejectedValue(new ApiClientError('Weight is too heavy', 400));
    render(<WorkoutLogger {...savedProps()} />);

    await editWeight(user, '105');

    expect(await screen.findByText('Failed to save changes. Try again.')).toBeInTheDocument();
    expect(screen.queryByText('Not sent yet')).not.toBeInTheDocument();
    expect(readOutbox()).toEqual([]);
  });
});
