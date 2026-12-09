import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@lifting-logbook/api-client';
import { createMacrocycle, fetchTrainingMaxes } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import EndMacrocycle from './EndMacrocycle';

jest.mock('@/lib/client-api', () => ({
  createMacrocycle: jest.fn(),
  fetchTrainingMaxes: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const create = createMacrocycle as jest.Mock;
const maxes = fetchTrainingMaxes as jest.Mock;

const max = (lift: string, weight: number) => ({ lift, weight, unit: 'lbs', dateUpdated: '2025-01-01' });

function renderControl() {
  return render(
    <EndMacrocycle
      program="5-3-1"
      macrocycleNum={2}
      completedWorkouts={5}
      totalWorkouts={12}
      unit="lbs"
      customLifts={[]}
    >
      <p>the grid</p>
    </EndMacrocycle>,
  );
}

async function confirm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Start next macrocycle…' }));
  await user.click(screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' }));
}

beforeEach(() => {
  jest.resetAllMocks();
  create.mockResolvedValue({ macrocycleNum: 3 });
});

describe('EndMacrocycle (#1862)', () => {
  it('writes nothing until the lifter confirms, and says what confirming does', async () => {
    const user = userEvent.setup();
    renderControl();

    await user.click(screen.getByRole('button', { name: 'Start next macrocycle…' }));

    expect(screen.getByText(/with 5 of 12 workouts logged/)).toBeInTheDocument();
    expect(screen.getByLabelText('Start date')).toHaveValue(localToday());
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(create).not.toHaveBeenCalled();
  });

  it('starts the next macrocycle and shows each training max before and after', async () => {
    maxes
      .mockResolvedValueOnce([max('squat', 300), max('bench-press', 200)])
      .mockResolvedValueOnce([max('squat', 310), max('bench-press', 200)]);
    const user = userEvent.setup();
    renderControl();

    await confirm(user);

    expect(await screen.findByRole('heading', { name: 'Macrocycle 3 has started' })).toBeInTheDocument();
    expect(create).toHaveBeenCalledWith('5-3-1', {
      macrocycleDate: localToday(),
      expectedMacrocycleNum: 2,
    });
    const squat = screen.getByRole('row', { name: /squat/i });
    expect(within(squat).getAllByRole('cell').map((c) => c.textContent)).toEqual(['300 lbs', '310 lbs']);
    expect(screen.getByRole('link', { name: 'Go to Macrocycle 3' })).toHaveAttribute('href', '/macrocycle/3');
    // The grid links into the ended macrocycle, so it goes.
    expect(screen.queryByText('the grid')).not.toBeInTheDocument();
  });

  it('says so when another tab already started the next one', async () => {
    maxes.mockResolvedValue([]);
    create.mockRejectedValue(new ApiClientError('stale', 409, 'macrocycle-not-current'));
    const user = userEvent.setup();
    renderControl();

    await confirm(user);

    const heading = await screen.findByRole('heading', { name: 'Macrocycle 2 has already ended' });
    expect(heading).toHaveFocus();
    expect(logClientError).not.toHaveBeenCalled();
  });

  it('still starts, showing only the new maxes, when the earlier ones cannot be read', async () => {
    maxes.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce([max('squat', 310)]);
    const user = userEvent.setup();
    renderControl();

    await confirm(user);

    expect(await screen.findByRole('heading', { name: 'Macrocycle 3 has started' })).toHaveFocus();
    expect(screen.getByText(/earlier training maxes couldn’t be loaded/)).toBeInTheDocument();
    const squat = screen.getByRole('row', { name: /squat/i });
    expect(within(squat).getAllByRole('cell').map((c) => c.textContent)).toEqual(['—', '310 lbs']);
    expect(logClientError).toHaveBeenCalledWith('fetchTrainingMaxes', expect.any(Error), { program: '5-3-1' });
  });

  it('reports a failed start and leaves the dashboard in place', async () => {
    maxes.mockResolvedValue([]);
    create.mockRejectedValue(new Error('boom'));
    const user = userEvent.setup();
    renderControl();

    await confirm(user);

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('the grid')).toBeInTheDocument();
    expect(logClientError).toHaveBeenCalledWith('createMacrocycle', expect.any(Error), { program: '5-3-1' });
  });

  it('still says it started when the new maxes cannot be read back', async () => {
    maxes.mockResolvedValueOnce([max('squat', 300)]).mockRejectedValueOnce(new Error('boom'));
    const user = userEvent.setup();
    renderControl();

    await confirm(user);

    expect(await screen.findByRole('heading', { name: 'Macrocycle 3 has started' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('couldn’t be loaded');
  });
});
