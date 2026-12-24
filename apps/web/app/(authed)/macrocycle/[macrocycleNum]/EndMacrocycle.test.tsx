import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@lifting-logbook/api-client';
import type { NextMacrocycleResponse } from '@lifting-logbook/types';
import { fetchTrainingMaxes, getNextMacrocycle, startNextMacrocycle } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import EndMacrocycle from './EndMacrocycle';

jest.mock('@/lib/client-api', () => ({
  fetchCustomPrograms: () => Promise.resolve([]),
  fetchEquipment: () => Promise.resolve({ equipment: null }),
  fetchFocusBlocks: () => Promise.resolve([]),
  fetchLatestBodyWeight: () => Promise.resolve(null),
  fetchPhaseStretches: () => Promise.resolve([]),
  fetchProgramSpec: () => Promise.resolve([]),
  fetchStrengthGoals: () => Promise.resolve([]),
  fetchTrainingMaxes: jest.fn(),
  getNextMacrocycle: jest.fn(),
  startNextMacrocycle: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
jest.mock('@/app/(authed)/settings/strength-goals/actions', () => ({
  saveStrengthGoal: jest.fn(),
  removeStrengthGoal: jest.fn(),
  saveBodyWeight: jest.fn(),
}));
jest.mock('@/app/(authed)/settings/schedule/actions', () => ({
  saveSchedule: jest.fn(),
  redateMacrocycle: jest.fn(),
}));
jest.mock('@/components/ProgramDetails', () => ({
  __esModule: true,
  default: () => null,
}));
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

const maxes = fetchTrainingMaxes as jest.Mock;
const preview = getNextMacrocycle as jest.Mock;
const start = startNextMacrocycle as jest.Mock;

const max = (lift: string, weight: number) => ({ lift, weight, unit: 'lbs', dateUpdated: '2025-01-01' });
const entry = (lift: string, name: string, stored: number | null, suggested: number) => ({
  lift,
  name,
  stored,
  suggested: { weight: suggested, source: { kind: 'recalculated', program: '5-3-1', macrocycleNum: 2 } },
  unit: 'lbs',
});

const PREVIEW: NextMacrocycleResponse = {
  program: '5-3-1',
  ending: { program: '5-3-1', macrocycleNum: 2 },
  alsoEnding: null,
  maxes: [entry('squat', 'Squat', 300, 310), entry('bench-press', 'Bench Press', 200, 200)] as NextMacrocycleResponse['maxes'],
};

function renderControl() {
  return render(
    <EndMacrocycle
      program="5-3-1"
      macrocycleNum={2}
      completedWorkouts={5}
      totalWorkouts={12}
      loggedDates={[]}
      unit="lbs"
      customLifts={[]}
      programs={[
        { id: '5-3-1', name: '5/3/1' },
        { id: 'rpt', name: 'Reverse Pyramid Training (Lyle/Eric Helms)' },
      ]}
      schedule={null}
    >
      <p>the grid</p>
    </EndMacrocycle>,
  );
}

async function openAndStart(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Start next macrocycle…' }));
  await screen.findByText(/Squat: 310 lbs/);
  await user.click(screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' }));
}

beforeEach(() => {
  jest.resetAllMocks();
  preview.mockResolvedValue(PREVIEW);
  start.mockResolvedValue({ activeProgram: '5-3-1', dashboard: { macrocycleNum: 3 } });
});

describe('EndMacrocycle (#1862, #2317)', () => {
  it('writes nothing until the lifter starts, says what starting does, and Cancel returns focus', async () => {
    const user = userEvent.setup();
    renderControl();

    await user.click(screen.getByRole('button', { name: 'Start next macrocycle…' }));

    expect(screen.getByRole('heading', { name: 'Next macrocycle' })).toHaveFocus();
    expect(await screen.findByText(/with 5 of 12 workouts logged/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(start).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Start next macrocycle…' })).toHaveFocus();
  });

  it('starts the next macrocycle and shows each training max before and after', async () => {
    maxes.mockResolvedValue([max('squat', 310), max('bench-press', 200)]);
    const user = userEvent.setup();
    renderControl();

    await openAndStart(user);

    expect(await screen.findByRole('heading', { name: 'Macrocycle 3 has started' })).toHaveFocus();
    expect(start).toHaveBeenCalledWith({
      fromProgram: '5-3-1',
      program: '5-3-1',
      macrocycleDate: localToday(),
      expectedMacrocycleNum: 2,
    });
    const squat = screen.getByRole('row', { name: /squat/i });
    expect(within(squat).getAllByRole('cell').map((c) => c.textContent)).toEqual(['300 lbs', '310 lbs']);
    expect(screen.getByRole('link', { name: 'Go to Macrocycle 3' })).toHaveAttribute('href', '/macrocycle/3');
    // This answer carries no closing status, so the page claims none (#2457).
    expect(screen.queryByText(/listed in History/)).not.toBeInTheDocument();
    // The grid links into the ended macrocycle, so it goes.
    expect(screen.queryByText('the grid')).not.toBeInTheDocument();
  });

  it.each([
    ['abandoned', 'Unfinished'],
    ['completed', 'Completed'],
  ])('says a macrocycle that closed as %s is in History as %s (#2457)', async (endedStatus, label) => {
    start.mockResolvedValue({ activeProgram: '5-3-1', dashboard: { macrocycleNum: 3 }, endedStatus });
    maxes.mockResolvedValue([max('squat', 310)]);
    const user = userEvent.setup();
    renderControl();

    await openAndStart(user);

    await screen.findByRole('heading', { name: 'Macrocycle 3 has started' });
    expect(screen.getByText(`The macrocycle you ended is listed in History as “${label}”.`)).toBeInTheDocument();
  });

  it('names the new active program after a switch', async () => {
    preview.mockImplementation((program: string) =>
      Promise.resolve(
        program === 'rpt'
          ? { ...PREVIEW, program: 'rpt', maxes: [entry('bench-press', 'Bench Press', 180, 200)] }
          : PREVIEW,
      ),
    );
    start.mockResolvedValue({ activeProgram: 'rpt', dashboard: { macrocycleNum: 1 } });
    maxes.mockResolvedValue([max('bench-press', 200)]);
    const user = userEvent.setup();
    renderControl();

    await user.click(screen.getByRole('button', { name: 'Start next macrocycle…' }));
    await user.click(await screen.findByRole('button', { name: 'Change program' }));
    await user.click(screen.getByRole('radio', { name: 'Reverse Pyramid Training (Lyle/Eric Helms)' }));
    await user.click(screen.getByRole('button', { name: 'Back to review' }));
    // A switch starts once the chosen program's maxes have loaded.
    const startRpt = await screen.findByRole('button', { name: 'Start Reverse Pyramid Training (Lyle/Eric Helms) macrocycle' });
    // Start is aria-disabled until then (#2833); toBeEnabled would pass at once.
    await waitFor(() => expect(startRpt).not.toHaveAttribute('aria-disabled'));
    await user.click(startRpt);
    await user.click(screen.getByRole('button', { name: 'Switch and start Reverse Pyramid Training (Lyle/Eric Helms)' }));

    expect(
      await screen.findByRole('heading', { name: 'Reverse Pyramid Training (Lyle/Eric Helms) Macrocycle 1 has started' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Reverse Pyramid Training (Lyle/Eric Helms) is now your active program.')).toBeInTheDocument();
    expect(maxes).toHaveBeenCalledWith('rpt');
    const bench = screen.getByRole('row', { name: /bench press/i });
    expect(within(bench).getAllByRole('cell').map((c) => c.textContent)).toEqual(['180 lbs', '200 lbs']);
  });

  // The page is at /macrocycle/2; a switch that starts the new program's Macrocycle 2 links to
  // that same URL, which a plain link would leave showing this result.
  it('reloads the page, not the URL, when the new macrocycle has this page’s number', async () => {
    preview.mockImplementation((program: string) =>
      Promise.resolve(program === 'rpt' ? { ...PREVIEW, program: 'rpt' } : PREVIEW),
    );
    start.mockResolvedValue({ activeProgram: 'rpt', dashboard: { macrocycleNum: 2 } });
    maxes.mockResolvedValue([max('squat', 310)]);
    mockRefresh.mockClear();
    const user = userEvent.setup();
    renderControl();

    await user.click(screen.getByRole('button', { name: 'Start next macrocycle…' }));
    await user.click(await screen.findByRole('button', { name: 'Change program' }));
    await user.click(screen.getByRole('radio', { name: 'Reverse Pyramid Training (Lyle/Eric Helms)' }));
    await user.click(screen.getByRole('button', { name: 'Back to review' }));
    // A switch starts once the chosen program's maxes have loaded.
    const startRpt = await screen.findByRole('button', { name: 'Start Reverse Pyramid Training (Lyle/Eric Helms) macrocycle' });
    // Start is aria-disabled until then (#2833); toBeEnabled would pass at once.
    await waitFor(() => expect(startRpt).not.toHaveAttribute('aria-disabled'));
    await user.click(startRpt);
    await user.click(screen.getByRole('button', { name: 'Switch and start Reverse Pyramid Training (Lyle/Eric Helms)' }));
    await user.click(await screen.findByRole('link', { name: 'Go to Macrocycle 2' }));

    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('says so when another tab already started the next one', async () => {
    start.mockRejectedValue(new ApiClientError('stale', 409, 'macrocycle-not-current'));
    const user = userEvent.setup();
    renderControl();

    await openAndStart(user);

    const heading = await screen.findByRole('heading', { name: 'Macrocycle 2 has already ended' });
    expect(heading).toHaveFocus();
    expect(logClientError).not.toHaveBeenCalled();
  });

  it('still starts, showing only the new maxes, when the earlier ones cannot be read', async () => {
    preview.mockRejectedValue(new Error('boom'));
    maxes.mockResolvedValue([max('squat', 310)]);
    const user = userEvent.setup();
    renderControl();

    await user.click(screen.getByRole('button', { name: 'Start next macrocycle…' }));
    await screen.findByText(/couldn’t be loaded/);
    await user.click(screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' }));

    expect(await screen.findByRole('heading', { name: 'Macrocycle 3 has started' })).toHaveFocus();
    expect(screen.getByText(/earlier training maxes couldn’t be loaded/)).toBeInTheDocument();
    const squat = screen.getByRole('row', { name: /squat/i });
    expect(within(squat).getAllByRole('cell').map((c) => c.textContent)).toEqual(['—', '310 lbs']);
  });

  it('reports a failed start and leaves the dashboard in place', async () => {
    start.mockRejectedValue(new Error('boom'));
    const user = userEvent.setup();
    renderControl();

    await openAndStart(user);

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('the grid')).toBeInTheDocument();
    expect(logClientError).toHaveBeenCalledWith('startNextMacrocycle', expect.any(Error), {
      program: '5-3-1',
      fromProgram: '5-3-1',
    });
  });

  it('still says it started when the new maxes cannot be read back', async () => {
    maxes.mockRejectedValue(new Error('boom'));
    const user = userEvent.setup();
    renderControl();

    await openAndStart(user);

    expect(await screen.findByRole('heading', { name: 'Macrocycle 3 has started' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('couldn’t be loaded');
    expect(logClientError).toHaveBeenCalledWith('fetchTrainingMaxes', expect.any(Error), { program: '5-3-1' });
  });
});
