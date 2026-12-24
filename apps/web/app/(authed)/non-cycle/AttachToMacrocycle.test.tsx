import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@/lib/__tests__/fastUserEvent';
import { ApiClientError } from '@lifting-logbook/api-client';
import { attachWorkout } from '@/lib/client-api';
import { browserNavigation } from '@/lib/macrocycleUrl';
import AttachToMacrocycle from './AttachToMacrocycle';
import type { AttachOffer } from './attachTargets';

const mockReplace = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: mockReplace, push: jest.fn(), refresh: jest.fn() }) }));
jest.mock('@/lib/client-api', () => ({ attachWorkout: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const OFFER: AttachOffer = {
  program: '5-3-1',
  macrocycleNum: 4,
  macrocycleId: 'mc-4',
  startDate: '2026-12-07',
  targets: [
    { workoutNum: 2, week: 1, date: '2026-12-09', skipped: false },
    { workoutNum: 3, week: 2, date: '2026-12-14', skipped: true },
    { workoutNum: 4, week: 2, date: '2026-12-16', skipped: false },
  ],
};

const renderIt = (date: string, offer: AttachOffer = OFFER, onMoved = jest.fn()) => {
  render(<AttachToMacrocycle offer={offer} workoutNum={7} nonCycleMacrocycleId="mc-n" date={date} sets={3} onMoved={onMoved} />);
  return onMoved;
};

describe('Add to your macrocycle (#2790)', () => {
  let confirmSpy: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
  });
  afterEach(() => confirmSpy.mockRestore());

  it('lists the empty workouts, offering the one dated the workout’s day first', () => {
    renderIt('2026-12-14');
    const select = screen.getByRole('combobox', { name: 'Workout' });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Workout 2 · Week 1 · planned Wed, Dec 9',
      'Workout 3 · Week 2 · planned Mon, Dec 14 (skipped)',
      'Workout 4 · Week 2 · planned Wed, Dec 16',
    ]);
    expect(select).toHaveValue('3');
  });

  it('says the workout belongs to no macrocycle, that the sets move once, and the date they keep', () => {
    renderIt('2026-12-14');
    const select = screen.getByRole('combobox', { name: 'Workout' });
    expect(select).toHaveAccessibleDescription(expect.stringContaining('belongs to no macrocycle'));
    expect(select).toHaveAccessibleDescription(expect.stringContaining('count once'));
    expect(select).toHaveAccessibleDescription(expect.stringContaining('Mon, Dec 14'));
  });

  it('offers the last workout dated before the day when none is dated on it', () => {
    renderIt('2026-12-15');
    expect(screen.getByRole('combobox', { name: 'Workout' })).toHaveValue('3');
  });

  it('moves the workout to the one picked, after a confirmation, and opens it', async () => {
    const onMoved = renderIt('2026-12-14');
    (attachWorkout as jest.Mock).mockResolvedValue(undefined);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Workout' }), '4');
    await userEvent.click(screen.getByRole('button', { name: 'Move to this workout' }));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('3 sets into workout 4'));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('It belongs to no macrocycle now'));
    expect(attachWorkout).toHaveBeenCalledWith('5-3-1', 4, 4, { sourceMacrocycleId: 'mc-n', sourceWorkoutNum: 7 }, 'mc-4');
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/macrocycle/4/workout/4?moved=1'));
    expect(onMoved).toHaveBeenCalled();
  });

  it('moves nothing when the confirmation is cancelled', async () => {
    renderIt('2026-12-14');
    confirmSpy.mockReturnValue(false);
    await userEvent.click(screen.getByRole('button', { name: 'Move to this workout' }));
    expect(attachWorkout).not.toHaveBeenCalled();
  });

  it('says so when the move fails, and stays on the page', async () => {
    renderIt('2026-12-14');
    (attachWorkout as jest.Mock).mockRejectedValue(new Error('boom'));
    await userEvent.click(screen.getByRole('button', { name: 'Move to this workout' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t move the workout');
    expect(mockReplace).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Move to this workout' })).toBeEnabled();
  });

  it('says why the API refused, for a refusal a retry can’t fix', async () => {
    renderIt('2026-12-14');
    const message = 'Workout 3 already has sets logged. Pick a workout with none.';
    (attachWorkout as jest.Mock).mockRejectedValue(new ApiClientError(message, 409, 'workout-has-sets'));
    await userEvent.click(screen.getByRole('button', { name: 'Move to this workout' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('reloads the page when it has no macrocycle id, as the other move does', async () => {
    const assign = jest.spyOn(browserNavigation, 'assign').mockImplementation(() => {});
    try {
      renderIt('2026-12-14');
      (attachWorkout as jest.Mock).mockRejectedValue(new ApiClientError('Reload', 400, 'macrocycle-id-required'));
      await userEvent.click(screen.getByRole('button', { name: 'Move to this workout' }));
      await waitFor(() => expect(assign).toHaveBeenCalled());
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    } finally {
      assign.mockRestore();
      window.sessionStorage.clear();
    }
  });

  it('explains why a workout before the macrocycle’s start can’t be added', () => {
    renderIt('2026-12-01');
    expect(screen.getByText(/starts on Mon, Dec 7, after this workout/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows nothing when every workout has sets logged', () => {
    const { container } = render(
      <AttachToMacrocycle offer={{ ...OFFER, targets: [] }} workoutNum={7} nonCycleMacrocycleId="mc-n" date="2026-12-14" sets={3} onMoved={jest.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
