import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@/lib/__tests__/fastUserEvent';
import { ApiClientError } from '@lifting-logbook/api-client';
import type { CreateLiftRecordRequest, LiftRecordResponse } from '@lifting-logbook/types';
import { createLiftRecord } from '@/lib/client-api';
import { queueSet, readOutbox } from '@/lib/setOutbox';
import SetOutboxSender, { RESEND_INTERVAL_MS } from './SetOutboxSender';

// Sets whose Log didn't reach the server are sent from every signed-in page (#2878).

jest.mock('@/lib/client-api', () => ({ createLiftRecord: jest.fn() }));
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
});

afterEach(() => {
  jest.useRealTimers();
});

describe('SetOutboxSender (#2878)', () => {
  it('shows nothing, and sends nothing, with no set waiting', () => {
    render(<SetOutboxSender />);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('says how many sets wait while they can’t be sent', async () => {
    mockCreate.mockRejectedValue(new TypeError('Failed to fetch'));
    queueSet({ program: '5-3-1', macrocycleId: 'mc-a', request: REQUEST });
    queueSet({ program: '5-3-1', macrocycleId: 'mc-a', request: { ...REQUEST, setNum: 2 } });

    render(<SetOutboxSender />);

    expect(await screen.findByRole('status')).toHaveTextContent(
      '2 sets waiting to send. They’re kept on this device and sent when the connection returns.',
    );
  });

  it('speaks of one waiting set in the singular', async () => {
    mockCreate.mockRejectedValue(new TypeError('Failed to fetch'));
    queueSet({ program: '5-3-1', macrocycleId: 'mc-a', request: REQUEST });

    render(<SetOutboxSender />);

    expect(await screen.findByRole('status')).toHaveTextContent(
      '1 set waiting to send. It’s kept on this device and sent when the connection returns.',
    );
  });

  it('sends a waiting set on load with its id as the idempotency key, then clears the notice', async () => {
    mockCreate.mockResolvedValue(STORED);
    const queued = queueSet({ program: '5-3-1', macrocycleId: 'mc-a', request: REQUEST });

    render(<SetOutboxSender />);

    await waitFor(() => expect(readOutbox()).toEqual([]));
    expect(mockCreate).toHaveBeenCalledWith('5-3-1', REQUEST, 'mc-a', queued?.id);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('sends again when the connection returns', async () => {
    mockCreate.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(STORED);
    queueSet({ program: '5-3-1', request: REQUEST });
    render(<SetOutboxSender />);
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));

    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => expect(readOutbox()).toEqual([]));
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it('sends again when the page is shown again', async () => {
    mockCreate.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(STORED);
    queueSet({ program: '5-3-1', request: REQUEST });
    render(<SetOutboxSender />);
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await waitFor(() => expect(readOutbox()).toEqual([]));
  });

  it('tries again on an interval while sets wait', async () => {
    jest.useFakeTimers();
    mockCreate.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(STORED);
    queueSet({ program: '5-3-1', request: REQUEST });
    render(<SetOutboxSender />);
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
    queueSet({ program: '5-3-1', request: REQUEST });
    render(<SetOutboxSender />);

    const list = await screen.findByRole('list', { name: 'Sets that couldn’t be saved' });
    expect(list).toHaveTextContent('Back Squat set 1 (225 × 5) couldn’t be saved: This macrocycle is read-only.');
    expect(screen.getByRole('status')).toBeEmptyDOMElement();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Discard Back Squat set 1' }));

    expect(confirm).toHaveBeenCalledWith('Discard Back Squat set 1? It won’t be saved.');
    expect(readOutbox()).toEqual([]);
    expect(screen.queryByRole('list', { name: 'Sets that couldn’t be saved' })).not.toBeInTheDocument();
    confirm.mockRestore();
  });
});
