import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@lifting-logbook/api-client';
import StartNextMacrocycle from './StartNextMacrocycle';
import { getNextMacrocycle, startNextMacrocycle } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';

const mockPush = jest.fn();
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));

// Only the next-macrocycle calls are provided: a call to any other write, such as the training-max
// PATCH, would fail the test as "not a function".
jest.mock('@/lib/client-api', () => ({
  fetchCustomPrograms: () => Promise.resolve([]),
  fetchEquipment: () => Promise.resolve({ equipment: null }),
  fetchFocusBlocks: () => Promise.resolve([]),
  fetchLatestBodyWeight: () => Promise.resolve(null),
  fetchPhaseStretches: () => Promise.resolve([]),
  fetchProgramSpec: () => Promise.resolve([]),
  fetchStrengthGoals: () => Promise.resolve([]),
  getNextMacrocycle: jest.fn(),
  startNextMacrocycle: jest.fn(),
}));
jest.mock('@/app/(authed)/settings/strength-goals/actions', () => ({
  saveStrengthGoal: jest.fn(),
  removeStrengthGoal: jest.fn(),
  saveBodyWeight: jest.fn(),
}));
jest.mock('@/app/(authed)/settings/schedule/actions', () => ({
  saveSchedule: jest.fn(),
  redateMacrocycle: jest.fn(),
}));

const mockPreview = getNextMacrocycle as jest.Mock;
const mockStart = startNextMacrocycle as jest.Mock;

function renderStart() {
  return render(
    <StartNextMacrocycle
      program="rpt"
      programName="Reverse Pyramid Training"
      maxCount={16}
      programs={[
        { id: 'rpt', name: 'Reverse Pyramid Training' },
        { id: 'gvt-10x10', name: 'German Volume Training' },
      ]}
      schedule={null}
      unit="lbs"
    />,
  );
}

describe('StartNextMacrocycle (#1550, #2317)', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockPreview.mockResolvedValue({
      program: 'rpt',
      ending: null,
      alsoEnding: null,
      maxes: [
        {
          lift: 'bench-press',
          name: 'Bench Press',
          stored: 180,
          suggested: { weight: 180, source: { kind: 'stored', program: 'rpt', date: '2026-08-01' } },
          unit: 'lbs',
        },
      ],
    });
    mockStart.mockResolvedValue({ activeProgram: 'rpt', dashboard: { macrocycleNum: 3 } });
  });

  it('says the stored maxes are kept and shows them for review', async () => {
    renderStart();

    expect(screen.getByRole('heading', { level: 1, name: 'Start your next macrocycle' })).toBeInTheDocument();
    expect(screen.getByText(/You have 16 training maxes for it/)).toBeInTheDocument();
    expect(await screen.findByText(/Bench Press: 180 lbs/)).toBeInTheDocument();
    expect(mockPreview).toHaveBeenCalledWith('rpt', 'rpt');
  });

  // History marks this program "(active)", so this page says so too, or "no macrocycle in
  // progress" reads as "no active program" (#2002).
  it('names the program as the active one with no macrocycle in progress (#2002)', () => {
    renderStart();

    expect(
      screen.getByText(/Reverse Pyramid Training is your active program, and it has no macrocycle in progress\./),
    ).toBeInTheDocument();
  });

  // A first-time reader's hesitations on this card (#2003).
  it('explains a macrocycle, how to switch programs, and the start date (#2003)', async () => {
    const user = userEvent.setup();
    renderStart();
    await screen.findByText(/Bench Press: 180 lbs/);

    // Point 1: the term links to the glossary, in a sentence saying what it is.
    expect(screen.getByRole('link', { name: 'macrocycle' })).toHaveAttribute('href', '/glossary#macrocycle');
    expect(screen.getByText(/is one run through a program/)).toBeInTheDocument();
    // Point 4: switching is a Change on the page itself, not a trip to Programs.
    expect(screen.getByRole('button', { name: 'Change program' })).toBeInTheDocument();
    // Point 5: the maxes are kept unless the lifter changes one here.
    expect(screen.getByText(/stay as they are unless you change a max below/)).toBeInTheDocument();
    // Point 3: the start date says its default and that it may be past or future.
    await user.click(screen.getByRole('button', { name: 'Change start date and training days' }));
    expect(screen.getByLabelText('Start date')).toHaveAccessibleDescription(
      /Today unless you change it\. It can be in the past or the future/,
    );
  });

  it('offers a non-cycle workout while no macrocycle is current (#1577)', () => {
    renderStart();

    expect(screen.getByRole('link', { name: 'Record a non-cycle workout' })).toHaveAttribute('href', '/non-cycle/new');
  });

  it('starts the active program from today in one click and opens the macrocycle', async () => {
    const user = userEvent.setup();
    renderStart();
    await screen.findByText(/Bench Press: 180 lbs/);

    await user.click(screen.getByRole('button', { name: 'Start Reverse Pyramid Training macrocycle' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/3'));
    expect(mockRefresh).toHaveBeenCalled();
    // Nothing is ending, so no expected macrocycle; the maxes are unchanged, so none are sent.
    expect(mockStart).toHaveBeenCalledWith({ fromProgram: 'rpt', program: 'rpt', macrocycleDate: localToday() });
  });

  it('goes to /macrocycle when a macrocycle was started elsewhere meanwhile', async () => {
    mockStart.mockRejectedValue(new ApiClientError('stale', 409, 'macrocycle-not-current'));
    const user = userEvent.setup();
    renderStart();
    await screen.findByText(/Bench Press: 180 lbs/);

    await user.click(screen.getByRole('button', { name: 'Start Reverse Pyramid Training macrocycle' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle'));
  });

  it('logs a failure and says so', async () => {
    const user = userEvent.setup();
    const failure = new Error('API 500 Internal Server Error for /macrocycles/next');
    mockStart.mockRejectedValue(failure);
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    renderStart();
    await screen.findByText(/Bench Press: 180 lbs/);

    await user.click(screen.getByRole('button', { name: 'Start Reverse Pyramid Training macrocycle' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Failed to start the next macrocycle|500/);
    expect(errorSpy).toHaveBeenCalledWith(
      '[client-mutation] startNextMacrocycle failed',
      failure,
      expect.objectContaining({ program: 'rpt' }),
    );
    expect(mockPush).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
