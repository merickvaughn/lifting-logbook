import { render, screen, waitFor } from '@testing-library/react';
import { ApiClientError } from '@lifting-logbook/api-client';
import userEvent from '@/lib/__tests__/fastUserEvent';
import { attachWorkout } from '@/lib/client-api';
import UseLoggedWorkout from './UseLoggedWorkout';
import type { LoggedWorkout } from './loggedWorkouts';

const mockReplace = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: mockReplace, push: jest.fn(), refresh: jest.fn() }) }));
jest.mock('@/lib/client-api', () => ({ attachWorkout: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const WORKOUTS: LoggedWorkout[] = [
  { macrocycleId: 'mc-n', workoutNum: 4, date: '2026-12-14', sets: 3, belongsTo: 'a non-cycle workout, in no macrocycle' },
  { macrocycleId: 'mc-2', workoutNum: 7, date: '2026-12-10', sets: 1, belongsTo: 'workout 7 of macrocycle 2' },
];

const renderIt = () =>
  render(<UseLoggedWorkout program="5-3-1" macrocycleNum={3} macrocycleId="mc-3" workoutNum={2} workouts={WORKOUTS} />);

describe('Use a workout you already logged (#2790)', () => {
  let confirmSpy: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
  });
  afterEach(() => confirmSpy.mockRestore());

  it('lists each logged workout with its date, its sets and the macrocycle it belongs to now', async () => {
    renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Use a workout you already logged' }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Mon, Dec 14 · 3 sets · a non-cycle workout, in no macrocycle',
      'Thu, Dec 10 · 1 set · workout 7 of macrocycle 2',
    ]);
    expect(screen.getByRole('combobox', { name: 'Logged workout' })).toHaveAccessibleDescription(
      expect.stringContaining('they count once'),
    );
  });

  it('moves the one picked after a confirmation naming where it is now, then opens the logger to ask about maxes', async () => {
    (attachWorkout as jest.Mock).mockResolvedValue(undefined);
    renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Use a workout you already logged' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Logged workout' }), '1');
    await userEvent.click(screen.getByRole('button', { name: 'Move into this workout' }));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('That workout is workout 7 of macrocycle 2 now'));
    expect(attachWorkout).toHaveBeenCalledWith('5-3-1', 3, 2, { sourceMacrocycleId: 'mc-2', sourceWorkoutNum: 7 }, 'mc-3');
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/macrocycle/3/workout/2?moved=1'));
  });

  it('keeps the button disabled while the logger opens, so a second click can’t move it again', async () => {
    (attachWorkout as jest.Mock).mockResolvedValue(undefined);
    renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Use a workout you already logged' }));
    await userEvent.click(screen.getByRole('button', { name: 'Move into this workout' }));
    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Move into this workout' })).toBeDisabled();
  });

  it('says why the API refused, for a refusal a retry can’t fix', async () => {
    const message = 'That workout is on 2026-12-01, before this macrocycle starts on 2026-12-07. Change the macrocycle’s start date first.';
    (attachWorkout as jest.Mock).mockRejectedValue(new ApiClientError(message, 400, 'workout-before-macrocycle'));
    renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Use a workout you already logged' }));
    await userEvent.click(screen.getByRole('button', { name: 'Move into this workout' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('moves nothing when the confirmation is cancelled', async () => {
    confirmSpy.mockReturnValue(false);
    renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Use a workout you already logged' }));
    await userEvent.click(screen.getByRole('button', { name: 'Move into this workout' }));
    expect(attachWorkout).not.toHaveBeenCalled();
  });

  it('says so when the move fails, and keeps the form open', async () => {
    (attachWorkout as jest.Mock).mockRejectedValue(new Error('boom'));
    renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Use a workout you already logged' }));
    await userEvent.click(screen.getByRole('button', { name: 'Move into this workout' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t move the workout');
    expect(screen.getByRole('button', { name: 'Move into this workout' })).toBeEnabled();
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
