import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SkipForm from './SkipForm';
import { skipWorkout, unskipWorkout } from '@/lib/client-api';

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}));

jest.mock('@/lib/client-api', () => ({
  skipWorkout: jest.fn(),
  unskipWorkout: jest.fn(),
}));

const mockSkip = skipWorkout as jest.MockedFunction<typeof skipWorkout>;
const mockUnskip = unskipWorkout as jest.MockedFunction<typeof unskipWorkout>;

const form = (skipped: boolean) => (
  <SkipForm program="5-3-1" macrocycleNum={1} workoutNum={2} skipped={skipped} />
);

describe('SkipForm: the result is said and keyboard focus is kept (#2472)', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  it('says a workout was skipped, and focuses the button through the refresh', async () => {
    const user = userEvent.setup();
    mockSkip.mockResolvedValue(undefined);
    const { rerender } = render(form(false));
    const status = screen.getByRole('status');
    expect(status).toBeEmptyDOMElement();

    await user.click(screen.getByRole('button', { name: /Mark as Skipped/ }));
    await user.click(screen.getByRole('button', { name: 'Skip Workout' }));

    // The same element, or a screen reader wouldn't announce it.
    expect(status).toHaveTextContent('Workout skipped.');
    expect(status).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Mark as Skipped/ })).toHaveFocus();
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    rerender(form(true));
    expect(screen.getByRole('button', { name: /Undo Skip/ })).toHaveFocus();
    expect(status).toHaveTextContent('Workout skipped.');
  });

  it('says a skip was undone, and focuses the button', async () => {
    const user = userEvent.setup();
    mockUnskip.mockResolvedValue(undefined);
    render(form(true));
    await user.click(screen.getByRole('button', { name: /Undo Skip/ }));
    await user.click(screen.getByRole('button', { name: 'Undo Skip' }));

    expect(screen.getByRole('status')).toHaveTextContent('Skip undone.');
    expect(screen.getByRole('button', { name: /Undo Skip/ })).toHaveFocus();
  });

  it('keeps focus on the button that failed, and says nothing worked', async () => {
    const user = userEvent.setup();
    mockSkip.mockRejectedValue(new Error('API 500'));
    render(form(false));
    await user.click(screen.getByRole('button', { name: /Mark as Skipped/ }));
    await user.click(screen.getByRole('button', { name: 'Skip Workout' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Skip Workout' })).toHaveFocus();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });
});
