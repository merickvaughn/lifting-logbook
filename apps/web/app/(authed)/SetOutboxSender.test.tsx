import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@/lib/__tests__/fastUserEvent';
import { ApiClientError } from '@lifting-logbook/api-client';
import type { CreateLiftRecordRequest, LiftRecordResponse } from '@lifting-logbook/types';
import { createLiftRecord, deleteLiftRecord, updateLiftRecord } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { deleteQueued, editQueued, queueChange, queueSet, readOutbox, setOutboxOwner } from '@/lib/setOutbox';
import SetOutboxSender, { RESEND_INTERVAL_MS, SENT_NOTICE_MS } from './SetOutboxSender';

// Sets whose Log didn't reach the server are sent from every signed-in page (#2878).

jest.mock('@/lib/client-api', () => ({
  createLiftRecord: jest.fn(),
  updateLiftRecord: jest.fn(),
  deleteLiftRecord: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockCreate = jest.mocked(createLiftRecord);

const REQUEST: CreateLiftRecordRequest = {
  program: '5-3-1',
  macrocycleNum: 1,
  workoutNum: 1,
  lift: 'Back Squat',
  setNum: 1,
  weight: 225,
  reps: 5,
};

const STORED = { ...REQUEST, id: 'rec-1', date: '2026-12-23' } as unknown as LiftRecordResponse;

beforeEach(() => {
  jest.clearAllMocks();
  window.localStorage.clear();
  setOutboxOwner('user-a');
});

afterEach(() => {
  jest.useRealTimers();
});

describe('SetOutboxSender (#2878)', () => {
  it('shows nothing, and sends nothing, with no set waiting', () => {
    render(<SetOutboxSender owner="user-a" />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('says how many sets wait while they can’t be sent', async () => {
    mockCreate.mockRejectedValue(new TypeError('Failed to fetch'));
    queueSet({ id: 'key-1', program: '5-3-1', macrocycleId: 'mc-a', request: REQUEST });
    queueSet({ id: 'key-2', program: '5-3-1', macrocycleId: 'mc-a', request: { ...REQUEST, setNum: 2 } });

    render(<SetOutboxSender owner="user-a" />);

    expect(await screen.findByRole('status')).toHaveTextContent(
      '2 sets waiting to send. They’re kept on this device and sent when the connection returns.',
    );
  });

  it('speaks of one waiting set in the singular', async () => {
    mockCreate.mockRejectedValue(new TypeError('Failed to fetch'));
    queueSet({ id: 'key-3', program: '5-3-1', macrocycleId: 'mc-a', request: REQUEST });

    render(<SetOutboxSender owner="user-a" />);

    expect(await screen.findByRole('status')).toHaveTextContent(
      '1 set waiting to send. It’s kept on this device and sent when the connection returns.',
    );
  });

  it('sends a waiting set on load with its id as the idempotency key, then clears the notice', async () => {
    mockCreate.mockResolvedValue(STORED);
    const queued = queueSet({ id: 'key-4', program: '5-3-1', macrocycleId: 'mc-a', request: REQUEST });

    render(<SetOutboxSender owner="user-a" />);

    await waitFor(() => expect(readOutbox()).toEqual([]));
    expect(mockCreate).toHaveBeenCalledWith('5-3-1', REQUEST, 'mc-a', queued?.id);
    // The waiting count goes; what stands says they were sent (#2891). The notice renders after the
    // queue empties, so wait for it rather than reading it at once (#3172).
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Sets that waited are sent.'));
    expect(screen.queryByText(/waiting to send/)).not.toBeInTheDocument();
  });

  it('sends again when the connection returns', async () => {
    mockCreate.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(STORED);
    queueSet({ id: 'key-5', program: '5-3-1', request: REQUEST });
    render(<SetOutboxSender owner="user-a" />);
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));

    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => expect(readOutbox()).toEqual([]));
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it('sends again when the page is shown again', async () => {
    mockCreate.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(STORED);
    queueSet({ id: 'key-6', program: '5-3-1', request: REQUEST });
    render(<SetOutboxSender owner="user-a" />);
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await waitFor(() => expect(readOutbox()).toEqual([]));
  });

  it('tries again on an interval while sets wait', async () => {
    jest.useFakeTimers();
    mockCreate.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(STORED);
    queueSet({ id: 'key-7', program: '5-3-1', request: REQUEST });
    render(<SetOutboxSender owner="user-a" />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockCreate).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(RESEND_INTERVAL_MS);
    });

    await waitFor(() => expect(readOutbox()).toEqual([]));
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it('lists a set the server refused, with its message, and discards it once confirmed', async () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    mockCreate.mockRejectedValue(new ApiClientError('This macrocycle is read-only.', 409, 'macrocycle-read-only'));
    queueSet({ id: 'key-8', program: '5-3-1', request: REQUEST });
    render(<SetOutboxSender owner="user-a" />);

    const list = await screen.findByRole('list', { name: 'Sets that couldn’t be saved' });
    expect(list).toHaveTextContent('Back Squat set 1 (225 × 5) couldn’t be saved: This macrocycle is read-only.');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Discard Back Squat set 1' }));

    expect(confirm).toHaveBeenCalledWith('Discard Back Squat set 1? It won’t be saved.');
    expect(readOutbox()).toEqual([]);
    // A set lost on purpose is said, with ids only (quality-6).
    expect(logClientError).toHaveBeenCalledWith('discardQueuedSet', expect.any(Error), {
      program: '5-3-1',
      workoutNum: 1,
      setNum: 1,
    });
    expect(screen.queryByRole('list', { name: 'Sets that couldn’t be saved' })).not.toBeInTheDocument();
    confirm.mockRestore();
  });

  it('says why a kept change wasn’t saved when its set is no longer there (#3017)', async () => {
    jest.mocked(updateLiftRecord).mockRejectedValue(new ApiClientError('Lift record not found', 404));
    const place = { program: '5-3-1', macrocycleNum: 1, workoutNum: 1, lift: 'Back Squat', date: '2026-12-23', setNum: 2 };
    queueChange({ id: 'key-g', place, logged: { id: 'rec-2', weight: 225, reps: 5, notes: '' } }, { edit: { weight: 230 } });
    render(<SetOutboxSender owner="user-a" />);

    const list = await screen.findByRole('list', { name: 'Sets that couldn’t be saved' });
    expect(list).toHaveTextContent(
      'Back Squat set 2 (change to 230 × 5) couldn’t be saved: it was moved to another date or deleted since you changed it. Discard the change, then make it again where the set is now.',
    );
  });

  it('says a kept delete couldn’t be done when its set is no longer there, and what Discard does (#3017)', async () => {
    jest.mocked(deleteLiftRecord).mockRejectedValue(new ApiClientError('Lift record not found', 404));
    const place = { program: '5-3-1', macrocycleNum: 1, workoutNum: 1, lift: 'Back Squat', date: '2026-12-23', setNum: 2 };
    queueChange({ id: 'key-h', place, logged: { id: 'rec-2', weight: 225, reps: 5, notes: '' } }, { deleted: true });
    render(<SetOutboxSender owner="user-a" />);

    const list = await screen.findByRole('list', { name: 'Sets that couldn’t be saved' });
    expect(list).toHaveTextContent(
      'Back Squat set 2 (delete) couldn’t be done: it was moved to another date or deleted since. If it moved, delete it again on its new date. Discard clears this and changes nothing.',
    );
  });

  it('sends an edit made while waiting, and a delete, to the stored set', async () => {
    mockCreate.mockImplementation(async (_p, request) => ({ ...STORED, id: `rec-${request.setNum}` }));
    jest.mocked(updateLiftRecord).mockResolvedValue({ ...STORED, weight: 235 });
    jest.mocked(deleteLiftRecord).mockResolvedValue(undefined);
    const edited = queueSet({ id: 'key-9', program: '5-3-1', macrocycleId: 'mc-a', request: REQUEST });
    const deleted = queueSet({ id: 'key-10', program: '5-3-1', macrocycleId: 'mc-a', request: { ...REQUEST, setNum: 2 } });
    if (!edited || !deleted) throw new Error('not queued');
    editQueued(edited.id, { weight: 235 });
    deleteQueued(deleted.id);

    render(<SetOutboxSender owner="user-a" />);

    await waitFor(() => expect(readOutbox()).toEqual([]));
    expect(updateLiftRecord).toHaveBeenCalledWith('5-3-1', 'rec-1', { weight: 235 }, 'mc-a');
    expect(deleteLiftRecord).toHaveBeenCalledWith('5-3-1', 'rec-2', 'mc-a');
  });

  it('names each set waiting: a Log, a change to a saved set and a delete (#2891)', async () => {
    mockCreate.mockRejectedValue(new TypeError('Failed to fetch'));
    jest.mocked(updateLiftRecord).mockRejectedValue(new TypeError('Failed to fetch'));
    jest.mocked(deleteLiftRecord).mockRejectedValue(new TypeError('Failed to fetch'));
    queueSet({ id: 'key-a', program: '5-3-1', request: { ...REQUEST, date: '2026-12-23' } });
    const saved = { id: 'rec-2', weight: 225, reps: 5, notes: '' };
    const place = { program: '5-3-1', macrocycleNum: 1, workoutNum: 1, lift: 'Back Squat', date: '2026-12-23' };
    queueChange({ id: 'key-b', place: { ...place, setNum: 2 }, logged: saved }, { edit: { weight: 230 } });
    queueChange({ id: 'key-c', place: { ...place, setNum: 3 }, logged: { ...saved, id: 'rec-3' } }, { deleted: true });
    // Deleted while its Log waited: nothing of it stays, so it isn't named.
    const dropped = queueSet({ id: 'key-d', program: '5-3-1', request: { ...REQUEST, setNum: 4 } });
    if (!dropped) throw new Error('not queued');
    deleteQueued(dropped.id);

    render(<SetOutboxSender owner="user-a" />);

    expect(await screen.findByRole('status')).toHaveTextContent(/^3 sets waiting to send\./);
    const items = within(screen.getByRole('list', { name: 'Sets waiting to send' })).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      'Back Squat set 1: 225 × 5, workout of Wed, Dec 23',
      'Back Squat set 2: change to 230 × 5, workout of Wed, Dec 23',
      'Back Squat set 3: delete, workout of Wed, Dec 23',
    ]);
  });

  it('says the sets that waited are sent, for a while (#2891)', async () => {
    jest.useFakeTimers();
    mockCreate.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(STORED);
    queueSet({ id: 'key-e', program: '5-3-1', request: REQUEST });
    render(<SetOutboxSender owner="user-a" />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('status')).toHaveTextContent(/^1 set waiting to send\./);

    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Sets that waited are sent.'));

    await act(async () => {
      jest.advanceTimersByTime(SENT_NOTICE_MS);
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('doesn’t say they were sent when the waiting set is deleted with no connection', async () => {
    mockCreate.mockRejectedValue(new TypeError('Failed to fetch'));
    const queued = queueSet({ id: 'key-g', program: '5-3-1', request: REQUEST });
    if (!queued) throw new Error('not queued');
    render(<SetOutboxSender owner="user-a" />);
    expect(await screen.findByRole('status')).toHaveTextContent(/^1 set waiting to send\./);

    // Deleted before it could be sent: its Log and delete still wait, so nothing has gone yet.
    act(() => {
      deleteQueued(queued.id);
    });

    expect(screen.queryByText(/waiting to send/)).not.toBeInTheDocument();
    expect(screen.queryByText('Sets that waited are sent.')).not.toBeInTheDocument();
  });

  it('doesn’t say they were sent once a set deleted while it waited goes', async () => {
    mockCreate.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(STORED);
    jest.mocked(deleteLiftRecord).mockResolvedValue(undefined);
    const queued = queueSet({ id: 'key-i', program: '5-3-1', request: REQUEST });
    if (!queued) throw new Error('not queued');
    render(<SetOutboxSender owner="user-a" />);
    expect(await screen.findByRole('status')).toHaveTextContent(/^1 set waiting to send\./);
    act(() => {
      deleteQueued(queued.id);
    });

    // The connection returns: its Log and delete go, leaving nothing the lifter kept.
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
    });
    await waitFor(() => expect(readOutbox()).toEqual([]));
    expect(screen.queryByText('Sets that waited are sent.')).not.toBeInTheDocument();
  });

  it('doesn’t tell the next user that the last one’s sets were sent', async () => {
    mockCreate.mockRejectedValue(new TypeError('Failed to fetch'));
    queueSet({ id: 'key-h', program: '5-3-1', request: REQUEST });
    const { rerender } = render(<SetOutboxSender owner="user-a" />);
    expect(await screen.findByRole('status')).toHaveTextContent(/^1 set waiting to send\./);

    rerender(<SetOutboxSender owner="user-b" />);

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByText('Sets that waited are sent.')).not.toBeInTheDocument();
  });

  it('doesn’t say they were sent when one was refused', async () => {
    mockCreate.mockRejectedValue(new ApiClientError('Not a lift', 400));
    queueSet({ id: 'key-f', program: '5-3-1', request: REQUEST });

    render(<SetOutboxSender owner="user-a" />);

    expect(await screen.findByRole('list', { name: 'Sets that couldn’t be saved' })).toBeInTheDocument();
    expect(screen.queryByText('Sets that waited are sent.')).not.toBeInTheDocument();
  });

  it('sends only the signed-in user’s sets', async () => {
    queueSet({ id: 'key-11', program: '5-3-1', request: REQUEST });

    render(<SetOutboxSender owner="user-b" />);

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockCreate).not.toHaveBeenCalled();
  });
});
