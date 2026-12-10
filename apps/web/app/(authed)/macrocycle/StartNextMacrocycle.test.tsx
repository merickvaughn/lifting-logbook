import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import StartNextMacrocycle from './StartNextMacrocycle';
import { initializeMacrocycle } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';

const mockPush = jest.fn();
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));

// Only initializeMacrocycle is provided: a call to any other write, such as the training-max
// PATCH, would fail the test as "not a function".
jest.mock('@/lib/client-api', () => ({
  initializeMacrocycle: jest.fn(),
}));

const mockInitialize = initializeMacrocycle as jest.MockedFunction<typeof initializeMacrocycle>;

function renderStart() {
  return render(<StartNextMacrocycle program="rpt" programName="Reverse Pyramid Training" maxCount={16} />);
}

describe('StartNextMacrocycle (#1550)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('says the stored maxes are kept, and offers a link to review them', () => {
    renderStart();

    expect(screen.getByRole('heading', { name: 'Start your next macrocycle' })).toBeInTheDocument();
    expect(screen.getByText(/You have 16 training maxes for it/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review your training maxes' })).toHaveAttribute(
      'href',
      '/settings/training-maxes',
    );
  });

  // History marks this program "(active)", so this page says so too, or "no macrocycle in
  // progress" reads as "no active program" (#2002).
  it('names the program as the active one with no macrocycle in progress (#2002)', () => {
    renderStart();

    expect(
      screen.getByText(/Reverse Pyramid Training is your active program, and it has no macrocycle in progress\./),
    ).toBeInTheDocument();
  });

  it('offers a non-cycle workout while no macrocycle is current (#1577)', () => {
    renderStart();

    expect(screen.getByRole('link', { name: 'Record a non-cycle workout' })).toHaveAttribute('href', '/non-cycle/new');
  });

  it("starts the macrocycle from today by default and opens it", async () => {
    const user = userEvent.setup();
    mockInitialize.mockResolvedValue({ macrocycleNum: 3 } as Awaited<ReturnType<typeof initializeMacrocycle>>);

    renderStart();
    expect(screen.getByLabelText('Start date')).toHaveValue(localToday());
    await user.click(screen.getByRole('button', { name: 'Start macrocycle' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/3'));
    expect(mockInitialize).toHaveBeenCalledTimes(1);
    expect(mockInitialize).toHaveBeenCalledWith('rpt', { macrocycleDate: localToday() });
  });

  it('starts it on a chosen date', async () => {
    const user = userEvent.setup();
    mockInitialize.mockResolvedValue({ macrocycleNum: 3 } as Awaited<ReturnType<typeof initializeMacrocycle>>);

    renderStart();
    // A type="date" input is unreliable to drive with userEvent.type in jsdom; set it directly.
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-12-07' } });
    await user.click(screen.getByRole('button', { name: 'Start macrocycle' }));

    await waitFor(() => expect(mockInitialize).toHaveBeenCalledWith('rpt', { macrocycleDate: '2026-12-07' }));
  });

  it('goes to /macrocycle when a macrocycle was started elsewhere meanwhile', async () => {
    const user = userEvent.setup();
    mockInitialize.mockResolvedValue(null);

    renderStart();
    await user.click(screen.getByRole('button', { name: 'Start macrocycle' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle'));
  });

  it('logs a failure and says so', async () => {
    const user = userEvent.setup();
    const failure = new Error('API 500 Internal Server Error for /macrocycles/initialize');
    mockInitialize.mockRejectedValue(failure);
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    renderStart();
    await user.click(screen.getByRole('button', { name: 'Start macrocycle' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to start the macrocycle. Please try again.');
    expect(errorSpy).toHaveBeenCalledWith(
      '[client-mutation] initializeMacrocycle failed',
      failure,
      expect.objectContaining({ program: 'rpt' }),
    );
    expect(mockPush).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
