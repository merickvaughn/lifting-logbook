import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RescheduleForm from './RescheduleForm';
import { rescheduleWorkout } from '@/lib/client-api';

// The headline case from #783: this form used to `catch {}` and discard the error, so a
// production reschedule failure surfaced only as a generic string with nothing logged.
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}));

jest.mock('@/lib/client-api', () => ({
  rescheduleWorkout: jest.fn(),
}));

const mockReschedule = rescheduleWorkout as jest.MockedFunction<typeof rescheduleWorkout>;

function renderForm() {
  return render(
    <RescheduleForm program="5-3-1" macrocycleNum={1} workoutNum={2} currentDate="2026-07-08" />,
  );
}

async function openAndPickDate(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /Reschedule/ }));
  // A type="date" input is unreliable to drive with userEvent.type in jsdom; set it directly.
  fireEvent.change(screen.getByLabelText('New date'), { target: { value: '2026-07-15' } });
}

describe('RescheduleForm — mutation failure logging (#783)', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  it('captures the underlying error and still shows the generic message on failure', async () => {
    const user = userEvent.setup();
    const failure = new Error('API 500 Internal Server Error for /reschedule');
    mockReschedule.mockRejectedValue(failure);

    renderForm();
    await openAndPickDate(user);
    await user.click(screen.getByRole('button', { name: 'Move' }));

    // Generic user-facing message is preserved — no UX regression.
    await waitFor(() =>
      expect(screen.getByText('Failed to reschedule. Please try again.')).toBeInTheDocument(),
    );
    // ...and the real error is captured for production diagnosis rather than swallowed.
    expect(errorSpy).toHaveBeenCalledWith(
      '[client-mutation] rescheduleWorkout failed',
      failure,
      expect.objectContaining({ program: '5-3-1', macrocycleNum: 1, workoutNum: 2 }),
    );
  });

  it('refreshes on success without logging an error', async () => {
    const user = userEvent.setup();
    mockReschedule.mockResolvedValue(undefined);

    renderForm();
    await openAndPickDate(user);
    await user.click(screen.getByRole('button', { name: 'Move' }));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
    expect(mockReschedule).toHaveBeenCalledWith('5-3-1', 1, 2, '2026-07-15', undefined);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('says nothing was moved when the write fails (#2472)', async () => {
    const user = userEvent.setup();
    mockReschedule.mockRejectedValue(new Error('API 500'));

    renderForm();
    await openAndPickDate(user);
    await user.click(screen.getByRole('button', { name: 'Move' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });
});

describe('RescheduleForm: the result is said and keyboard focus is kept (#2472)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('names the new day and focuses Reschedule, until the form is opened again', async () => {
    const user = userEvent.setup();
    mockReschedule.mockResolvedValue(undefined);

    renderForm();
    const status = screen.getByRole('status');
    expect(status).toBeEmptyDOMElement();
    await openAndPickDate(user);
    await user.click(screen.getByRole('button', { name: 'Move' }));

    // The same element, or a screen reader wouldn't announce it.
    expect(status).toHaveTextContent('Workout moved to 2026-07-15.');
    expect(status).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reschedule/ })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: /Reschedule/ }));
    expect(status).toBeEmptyDOMElement();
    expect(screen.getByLabelText('New date')).toHaveValue('');
  });

  it('Tab goes from the opened form to New date, past the current date (#2492)', async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(screen.getByRole('button', { name: /Reschedule/ }));
    const form = screen.getByRole('group', { name: 'Reschedule workout' });
    expect(form).toHaveFocus();
    expect(form).toHaveTextContent('Current date: 2026-07-08');
    await user.tab();
    expect(screen.getByLabelText('New date')).toHaveFocus();
  });

  it('focuses the form on opening and Reschedule on Cancel, and neither when the page first loads', async () => {
    const user = userEvent.setup();
    renderForm();
    expect(document.body).toHaveFocus();
    await openAndPickDate(user);
    expect(screen.getByRole('group', { name: 'Reschedule workout' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: /Reschedule/ })).toHaveFocus();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });
});
