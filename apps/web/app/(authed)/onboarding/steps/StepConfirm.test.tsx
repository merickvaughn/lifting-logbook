import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StepConfirm } from './StepConfirm';

const BASE_PROPS = {
  onConfirm: () => {},
  isPending: false,
};

describe('StepConfirm — 1RM-derived methods', () => {
  it('shows the 1RM with the derived training max alongside it', () => {
    render(
      <StepConfirm
        {...BASE_PROPS}
        method="estimate"
        maxes={[{ lift: 'Squat', oneRm: 225, trainingMax: 203 }]}
      />,
    );
    expect(screen.getByText('Squat')).toBeInTheDocument();
    // Both the 1RM and the derived TM are shown.
    expect(screen.getByText(/225 lb/)).toBeInTheDocument();
    expect(screen.getByText(/TM 203 lb/)).toBeInTheDocument();
    expect(screen.getByText(/90% of the 1RM/i)).toBeInTheDocument();
  });
});

// #1859: typed maxes aren't estimates, and "TM" and its rounding are spelled out.
describe('StepConfirm — what the numbers mean', () => {
  it('calls typed 1-rep maxes entered, not estimated, and says how both are rounded', () => {
    render(
      <StepConfirm {...BASE_PROPS} method="manual" maxes={[{ lift: 'Squat', oneRm: 225, trainingMax: 202.5 }]} />,
    );
    expect(screen.queryByText(/Estimated/)).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'The 1-rep maxes you entered, rounded down to the nearest 2.5 lb. Each training max (TM) is 90% of the 1RM, rounded down to the nearest 2.5 lb.',
      ),
    ).toBeInTheDocument();
  });

  it('calls maxes from a set estimated', () => {
    render(
      <StepConfirm {...BASE_PROPS} method="estimate" maxes={[{ lift: 'Squat', oneRm: 225, trainingMax: 202.5 }]} />,
    );
    expect(screen.getByText(/^Estimated 1-rep maxes from the sets you entered/)).toHaveTextContent(
      'Each training max (TM) is 90% of the 1RM, rounded down to the nearest 2.5 lb.',
    );
  });

  // The entry row said a dumbbell lift's weight is one dumbbell's; the review says it again.
  it('marks a dumbbell lift’s row as one dumbbell, and only that row', () => {
    render(
      <StepConfirm
        {...BASE_PROPS}
        method="manual"
        maxes={[
          { lift: 'Dumbbell Bench Press', oneRm: 70, trainingMax: 62.5 },
          { lift: 'Squat', oneRm: 225, trainingMax: 202.5 },
        ]}
      />,
    );
    expect(screen.getAllByText('(one dumbbell)')).toHaveLength(1);
    expect(screen.getByText('Dumbbell Bench Press')).toHaveTextContent('Dumbbell Bench Press (one dumbbell)');
  });
});

describe('StepConfirm — training-max method', () => {
  it('shows the entered training max as-is with no 1RM or 90% note', () => {
    render(
      <StepConfirm
        {...BASE_PROPS}
        method="tm"
        maxes={[{ lift: 'Squat', oneRm: null, trainingMax: 315 }]}
      />,
    );
    expect(screen.getByText('Squat')).toBeInTheDocument();
    expect(screen.getByText(/TM 315 lb/)).toBeInTheDocument();
    // No 1RM value and no 90% derivation copy for a direct training max.
    expect(screen.queryByText(/90% of the 1RM/i)).not.toBeInTheDocument();
    expect(screen.getByText(/as entered/i)).toBeInTheDocument();
  });
});

describe('StepConfirm — submit action', () => {
  it('renders the "Start My Program" button and calls onConfirm when clicked', async () => {
    const user = userEvent.setup();
    const handleConfirm = jest.fn();
    render(
      <StepConfirm
        method="estimate"
        maxes={[{ lift: 'Squat', oneRm: 225, trainingMax: 203 }]}
        onConfirm={handleConfirm}
        isPending={false}
      />,
    );

    const btn = screen.getByRole('button', { name: /start my program/i });
    expect(btn).toBeInTheDocument();
    expect(btn).not.toBeDisabled();

    await user.click(btn);
    expect(handleConfirm).toHaveBeenCalledTimes(1);
  });

  it('shows "Starting…" and disables the button when isPending is true', () => {
    render(
      <StepConfirm
        method="estimate"
        maxes={[{ lift: 'Squat', oneRm: 225, trainingMax: 203 }]}
        onConfirm={() => {}}
        isPending={true}
      />,
    );

    const btn = screen.getByRole('button', { name: /starting/i });
    expect(btn).toBeDisabled();
    expect(btn).toHaveTextContent('Starting…');
  });

  it('shows a macrocycleError alert when provided', () => {
    render(
      <StepConfirm
        method="estimate"
        maxes={[{ lift: 'Squat', oneRm: 225, trainingMax: 203 }]}
        onConfirm={() => {}}
        isPending={false}
        macrocycleError="Something went wrong"
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong');
  });
});
