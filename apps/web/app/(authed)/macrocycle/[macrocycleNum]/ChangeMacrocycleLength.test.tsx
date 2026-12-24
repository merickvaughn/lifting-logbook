import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PRESET_BASE_SPECS } from '@lifting-logbook/core';
import type { ApiErrorCode, ChangeMacrocycleLengthResponse, LiftingProgramSpecResponse } from '@lifting-logbook/types';
import { ApiClientError } from '@lifting-logbook/api-client';
import { changeMacrocycleLength } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import ChangeMacrocycleLength from './ChangeMacrocycleLength';

jest.mock('@/lib/client-api', () => ({ changeMacrocycleLength: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

const change = changeMacrocycleLength as jest.Mock;
const spec = PRESET_BASE_SPECS['5-3-1'] as unknown as LiftingProgramSpecResponse[];

const response = (overrides: Partial<ChangeMacrocycleLengthResponse> = {}): ChangeMacrocycleLengthResponse => ({
  macrocycleNum: 2,
  lengthWeeks: 15,
  workouts: 60,
  lastDate: '2026-12-18',
  loggedPastEnd: [],
  shortestHoldingWeeks: null,
  canMove: false,
  moved: [],
  dropped: 0,
  applied: false,
  ...overrides,
});

function renderControl(props: Partial<React.ComponentProps<typeof ChangeMacrocycleLength>> = {}) {
  return render(
    <ChangeMacrocycleLength
      program="5-3-1"
      macrocycleNum={2}
      spec={spec}
      lengthWeeks={undefined}
      lastDate="2026-11-27"
      scheduled
      today="2026-10-01"
      {...props}
    />,
  );
}

async function openWithLength(mesocycles: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Change length…' }));
  const field = screen.getByRole('spinbutton', { name: 'Mesocycles (3 weeks each)' });
  await user.clear(field);
  await user.type(field, mesocycles);
  return user;
}

beforeEach(() => {
  change.mockReset();
  mockRefresh.mockReset();
  (logClientError as jest.Mock).mockReset();
});

describe('ChangeMacrocycleLength', () => {
  it('says how long the macrocycle runs and through when', () => {
    renderControl();
    expect(screen.getByRole('heading', { name: 'Length' })).toBeInTheDocument();
    expect(screen.getByText(/Macrocycle 2 runs 4 mesocycles \(12 weeks\), last workout/)).toBeInTheDocument();
  });

  it('a chosen length is the one it runs now', () => {
    renderControl({ lengthWeeks: 15 });
    expect(screen.getByText(/runs 5 mesocycles \(15 weeks\)/)).toBeInTheDocument();
  });

  it('lengthening: checks the change, shows the new last workout and extends by default', async () => {
    change.mockResolvedValueOnce(response());
    renderControl();
    const user = await openWithLength('5');
    await waitFor(() => expect(screen.getByText(/15 weeks, last workout/)).toBeInTheDocument());
    expect(change).toHaveBeenCalledWith(
      '5-3-1',
      2,
      { lengthWeeks: 15, schedule: 'extend', today: '2026-10-01', dryRun: true },
      expect.any(AbortSignal),
    );
    expect(screen.getByRole('radio', { name: 'Extend the end' })).toBeChecked();
    expect(screen.queryByText(/logged past week/)).not.toBeInTheDocument();

    change.mockResolvedValueOnce(response({ applied: true }));
    await user.click(screen.getByRole('button', { name: 'Save length' }));
    expect(change).toHaveBeenLastCalledWith('5-3-1', 2, {
      lengthWeeks: 15,
      schedule: 'extend',
      today: '2026-10-01',
      expectedLoggedPastEnd: [],
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Saved: Macrocycle 2 now runs 5 mesocycles (15 weeks).');
    expect(mockRefresh).toHaveBeenCalled();
    // Focus goes back to the button the form replaced.
    expect(screen.getByRole('button', { name: 'Change length…' })).toHaveFocus();
  });

  it('redistribute is a choice, checked again', async () => {
    change.mockResolvedValue(response());
    renderControl();
    const user = await openWithLength('5');
    await user.click(screen.getByRole('radio', { name: 'Redistribute' }));
    await waitFor(() =>
      expect(change).toHaveBeenLastCalledWith('5-3-1', 2, {
        lengthWeeks: 15,
        schedule: 'redistribute',
        today: '2026-10-01',
        dryRun: true,
      }, expect.any(AbortSignal)),
    );
  });

  it('without a schedule there is no schedule choice', async () => {
    change.mockResolvedValue(response());
    renderControl({ scheduled: false });
    await openWithLength('5');
    expect(screen.queryByRole('radio', { name: 'Redistribute' })).not.toBeInTheDocument();
  });

  it('Save stays disabled, and says why, while the change is being checked', async () => {
    change.mockReturnValue(new Promise(() => {}));
    renderControl();
    await openWithLength('5');
    await waitFor(() => expect(change).toHaveBeenCalled());
    const save = screen.getByRole('button', { name: 'Save length' });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription('Checking the change…');
  });

  it('shortening past logged workouts asks what to do with them, and names the shortest length that holds them', async () => {
    change.mockResolvedValue(
      response({ lengthWeeks: 6, loggedPastEnd: [29], shortestHoldingWeeks: 9, canMove: true }),
    );
    renderControl();
    const user = await openWithLength('2');
    expect(await screen.findByRole('group', { name: 'Workout 29 is logged past week 6' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Trim the end' })).toBeChecked();
    // Save says why it can't be pressed until the lifter chooses.
    const save = screen.getByRole('button', { name: 'Save length' });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription('Choose what happens to the logged workouts to save.');

    await user.click(screen.getByRole('radio', { name: 'Move onto the last scheduled days' }));
    change.mockResolvedValueOnce(response({ lengthWeeks: 6, applied: true, moved: [{ from: 29, to: 24 }] }));
    await user.click(save);
    expect(change).toHaveBeenLastCalledWith('5-3-1', 2, {
      lengthWeeks: 6,
      schedule: 'extend',
      today: '2026-10-01',
      loggedPastEnd: 'move',
      expectedLoggedPastEnd: [29],
    });
  });

  it('Shorten less sets the shortest length that holds the logged workouts', async () => {
    change.mockResolvedValue(response({ lengthWeeks: 6, loggedPastEnd: [29], shortestHoldingWeeks: 9, canMove: true }));
    renderControl();
    const user = await openWithLength('2');
    await user.click(await screen.findByRole('button', { name: /Shorten less: 3 mesocycles \(9 weeks\), through week 9/ }));
    expect(screen.getByRole('spinbutton', { name: 'Mesocycles (3 weeks each)' })).toHaveValue(3);
  });

  it('Move is unavailable, and says why, when the shorter run has no room', async () => {
    change.mockResolvedValue(response({ lengthWeeks: 3, loggedPastEnd: [29], shortestHoldingWeeks: 9, canMove: false }));
    renderControl();
    await openWithLength('1');
    const move = await screen.findByRole('radio', { name: 'Move onto the last scheduled days' });
    expect(move).toBeDisabled();
    expect(move).toHaveAccessibleDescription(/too few days you haven’t logged/);
  });

  it('a length the program cannot run is refused before any check', async () => {
    renderControl();
    await openWithLength('20');
    expect(screen.getByText(/Enter a whole number of mesocycles from 1 to 17/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save length' })).toHaveAccessibleDescription('Fix the length to save.');
    await new Promise((r) => setTimeout(r, 400));
    expect(change).not.toHaveBeenCalled();
  });

  it('a failed save says nothing changed and logs the error', async () => {
    change.mockResolvedValueOnce(response());
    renderControl();
    const user = await openWithLength('5');
    await screen.findByText(/15 weeks, last workout/);
    change.mockRejectedValueOnce(new Error('boom'));
    await user.click(screen.getByRole('button', { name: 'Save length' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The length couldn’t be changed. Nothing was changed; try again.');
    expect(logClientError).toHaveBeenCalledWith('changeMacrocycleLength', expect.any(Error), { program: '5-3-1', macrocycleNum: 2 });
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('a failed check offers to try again', async () => {
    change.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(response());
    renderControl();
    const user = await openWithLength('5');
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/15 weeks, last workout/)).toBeInTheDocument();
  });

  it('a failed check is shown only for its own length', async () => {
    change.mockRejectedValueOnce(new Error('down')).mockReturnValue(new Promise(() => {}));
    renderControl();
    const user = await openWithLength('5');
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    const field = screen.getByRole('spinbutton', { name: 'Mesocycles (3 weeks each)' });
    await user.clear(field);
    await user.type(field, '6');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save length' })).toHaveAccessibleDescription('Checking the change…');
  });

  it('a Move chosen for one length is not carried to a length with no room to move', async () => {
    change.mockImplementation(async (_p: string, _n: number, body: { lengthWeeks: number }) =>
      body.lengthWeeks === 6
        ? response({ lengthWeeks: 6, loggedPastEnd: [29], shortestHoldingWeeks: 9, canMove: true })
        : response({ lengthWeeks: 3, loggedPastEnd: [29], shortestHoldingWeeks: 9, canMove: false }),
    );
    renderControl();
    const user = await openWithLength('2');
    await user.click(await screen.findByRole('radio', { name: 'Move onto the last scheduled days' }));
    const field = screen.getByRole('spinbutton', { name: 'Mesocycles (3 weeks each)' });
    await user.clear(field);
    await user.type(field, '1');
    const move = await screen.findByRole('radio', { name: 'Move onto the last scheduled days' });
    await waitFor(() => expect(move).toBeDisabled());
    expect(move).not.toBeChecked();
    const save = screen.getByRole('button', { name: 'Save length' });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription('Choose what happens to the logged workouts to save.');
  });

  it('a save refused because workouts were logged since the check sends what it saw, and checks again', async () => {
    change
      .mockResolvedValueOnce(response({ lengthWeeks: 6, loggedPastEnd: [29], shortestHoldingWeeks: 9, canMove: true }))
      .mockRejectedValueOnce(
        new ApiClientError('Workouts were logged since you checked this change. Check it again before saving.', 409, 'length-plan-changed'),
      )
      .mockResolvedValue(response({ lengthWeeks: 6, loggedPastEnd: [29, 30], shortestHoldingWeeks: 12, canMove: true }));
    renderControl();
    const user = await openWithLength('2');
    await user.click(await screen.findByRole('radio', { name: 'Keep as extra' }));
    await user.click(screen.getByRole('button', { name: 'Save length' }));
    expect(change).toHaveBeenNthCalledWith(2, '5-3-1', 2, expect.objectContaining({ loggedPastEnd: 'keep', expectedLoggedPastEnd: [29] }));
    expect(await screen.findByText(/Check it again before saving/)).toBeInTheDocument();
    // Checked again, it asks about both workouts, and the earlier choice doesn't carry over.
    expect(await screen.findByRole('group', { name: 'Workouts 29, 30 are logged past week 6' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Keep as extra' })).not.toBeChecked();
  });

  it.each<ApiErrorCode>(['logged-past-end', 'logged-past-end-no-room'])('a save refused with %s checks again too', async (code) => {
    change
      .mockResolvedValueOnce(response({ lengthWeeks: 6, loggedPastEnd: [29], shortestHoldingWeeks: 9, canMove: true }))
      .mockRejectedValueOnce(new ApiClientError('Choose what happens to the logged workouts.', 400, code))
      .mockResolvedValue(response({ lengthWeeks: 6, loggedPastEnd: [29, 30], shortestHoldingWeeks: 12, canMove: true }));
    renderControl();
    const user = await openWithLength('2');
    await user.click(await screen.findByRole('radio', { name: 'Keep as extra' }));
    await user.click(screen.getByRole('button', { name: 'Save length' }));
    expect(await screen.findByRole('group', { name: 'Workouts 29, 30 are logged past week 6' })).toBeInTheDocument();
    expect(change).toHaveBeenCalledTimes(3);
  });

  it('a check the lifter has typed past is aborted', async () => {
    change.mockReturnValue(new Promise(() => {}));
    renderControl();
    const user = await openWithLength('5');
    await waitFor(() => expect(change).toHaveBeenCalledTimes(1));
    const first = change.mock.calls[0][3] as AbortSignal;
    expect(first.aborted).toBe(false);
    const field = screen.getByRole('spinbutton', { name: 'Mesocycles (3 weeks each)' });
    await user.clear(field);
    await user.type(field, '6');
    expect(first.aborted).toBe(true);
  });

  it('with Move chosen, the last workout is given as scheduled, before the logged workouts move', async () => {
    change.mockResolvedValue(response({ lengthWeeks: 6, loggedPastEnd: [29], shortestHoldingWeeks: 9, canMove: true }));
    renderControl();
    const user = await openWithLength('2');
    await user.click(await screen.findByRole('radio', { name: 'Move onto the last scheduled days' }));
    expect(screen.getByText(/as scheduled, before the logged workouts move/)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Keep as extra' }));
    expect(screen.queryByText(/before the logged workouts move/)).not.toBeInTheDocument();
  });

  it('Cancel puts the length back and closes', async () => {
    change.mockReturnValue(new Promise(() => {}));
    renderControl();
    const user = await openWithLength('5');
    // A slow machine can let the dry-run check fire before Cancel; wait past it so it always does (#2883).
    await waitFor(() => expect(change).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Change length…' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Change length…' }));
    expect(screen.getByRole('spinbutton', { name: 'Mesocycles (3 weeks each)' })).toHaveValue(4);
  });
});
