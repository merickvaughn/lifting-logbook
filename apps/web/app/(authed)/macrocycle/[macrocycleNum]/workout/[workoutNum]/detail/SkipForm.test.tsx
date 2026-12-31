import { render, screen, waitFor } from '@testing-library/react';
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

describe('SkipForm: what a skip changes, and the reason it sends (#2492)', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([
    [false, /Mark as Skipped/, 'The dashboard will show this workout as skipped. It won’t count as done in your progress.'],
    [true, /Undo Skip/, 'The workout will go back to Upcoming, or to Missed if its day has passed. Any reason you gave is removed.'],
  ])('skipped %s: says what will happen', async (skipped, button, text) => {
    render(form(skipped));
    await userEvent.click(screen.getByRole('button', { name: button }));
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it.each([
    ['  Tweaked a knee ', { reason: 'Tweaked a knee' }],
    ['   ', {}],
  ])('sends the note %j as %j', async (typed, sent) => {
    mockSkip.mockResolvedValue(undefined);
    render(form(false));
    await userEvent.click(screen.getByRole('button', { name: /Mark as Skipped/ }));
    await userEvent.type(screen.getByLabelText(/Note/), typed);
    await userEvent.click(screen.getByRole('button', { name: 'Skip Workout' }));
    expect(mockSkip).toHaveBeenCalledWith('5-3-1', 1, 2, sent, undefined);
  });

  // spec: requirement-320
  it('offers the six reasons from the list, none chosen, and sends the one picked beside the note (#3339)', async () => {
    mockSkip.mockResolvedValue(undefined);
    render(form(false));
    await userEvent.click(screen.getByRole('button', { name: /Mark as Skipped/ }));
    const reason = screen.getByRole('combobox', { name: /Reason/ });
    expect(reason).toHaveValue('');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'No reason',
      'Injury',
      'Excessive fatigue',
      'Illness',
      'Travel',
      'Schedule conflict',
      'Other',
    ]);
    expect(reason).toHaveAccessibleDescription('Injury, excessive fatigue and illness still count as missed, but History shows them apart.');
    await userEvent.selectOptions(reason, 'Illness');
    await userEvent.type(screen.getByLabelText(/Note/), 'Flu');
    await userEvent.click(screen.getByRole('button', { name: 'Skip Workout' }));
    expect(mockSkip).toHaveBeenCalledWith('5-3-1', 1, 2, { reason: 'Flu', reasonCode: 'illness' }, undefined);
  });
});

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
    expect(screen.getByRole('group', { name: 'Skip workout' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Skip Workout' }));

    // The same element, or a screen reader wouldn't announce it.
    expect(status).toHaveTextContent('Workout skipped.');
    expect(status).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /Mark as Skipped/ })).toHaveFocus());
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
    // useFormFocus moves focus in an effect, which can run after the status under load (#2820).
    await waitFor(() => expect(screen.getByRole('button', { name: /Undo Skip/ })).toHaveFocus());
  });

  it('says nothing was skipped when the write fails', async () => {
    const user = userEvent.setup();
    mockSkip.mockRejectedValue(new Error('API 500'));
    render(form(false));
    await user.click(screen.getByRole('button', { name: /Mark as Skipped/ }));
    await user.click(screen.getByRole('button', { name: 'Skip Workout' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });
});
