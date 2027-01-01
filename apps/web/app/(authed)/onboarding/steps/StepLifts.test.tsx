import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { StepLifts } from './StepLifts';
import { DEFAULT_LIFTS, type DiscoveryMethod, type LiftRow } from '@lifting-logbook/view-models/onboarding';

const CATALOG = [
  'Bench Press',
  'Squat',
  'Deadlift',
  'Overhead Press',
  'Barbell Row',
];

/** Wrapper wiring the same add/remove/update reducers OnboardingFlow uses, so
 *  picker interactions actually mutate the rendered row list. */
function Harness({ method = 'estimate' as DiscoveryMethod }: { method?: DiscoveryMethod }) {
  const [lifts, setLifts] = useState<LiftRow[]>(
    DEFAULT_LIFTS.map((lift) => ({ lift, weight: '', reps: '' })),
  );
  return (
    <StepLifts
      method={method}
      lifts={lifts}
      catalog={CATALOG}
      onChange={(index, field, value) =>
        setLifts((prev) =>
          prev.map((row, i) => (i === index ? { ...row, [field]: value } : row)),
        )
      }
      onAdd={(lift) =>
        setLifts((prev) =>
          prev.some((row) => row.lift === lift)
            ? prev
            : [...prev, { lift, weight: '', reps: '' }],
        )
      }
      onRemove={(index) => setLifts((prev) => prev.filter((_, i) => i !== index))}
      removed={null}
      onUndo={() => {}}
    />
  );
}

describe('StepLifts — rendered rows', () => {
  it('renders each lift row with weight and reps inputs', () => {
    render(<Harness />);
    for (const lift of DEFAULT_LIFTS) {
      expect(screen.getByText(lift)).toBeInTheDocument();
      expect(screen.getByLabelText(`${lift} weight`)).toBeInTheDocument();
      expect(screen.getByLabelText(`${lift} reps`)).toBeInTheDocument();
    }
  });
});

describe('StepLifts — add a lift', () => {
  // #1859: a dumbbell lift's max didn't say whether it was one dumbbell or both.
  it('asks for one dumbbell’s weight on a dumbbell lift, and only there', () => {
    render(
      <StepLifts
        method="manual"
        lifts={[
          { lift: 'Dumbbell Bench Press', weight: '', reps: '' },
          { lift: 'Squat', weight: '', reps: '' },
          { lift: 'Walking Lunge (Dumbbells)', weight: '', reps: '' },
        ]}
        catalog={CATALOG}
        onChange={() => {}}
        onAdd={() => {}}
        onRemove={() => {}}
        removed={null}
        onUndo={() => {}}
      />,
    );
    expect(screen.getByRole('spinbutton', { name: 'Dumbbell Bench Press weight, one dumbbell' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Walking Lunge (Dumbbells) weight, one dumbbell' })).toBeInTheDocument();
    expect(screen.getAllByText('lb, one dumbbell')).toHaveLength(2);
    expect(screen.getByRole('spinbutton', { name: 'Squat weight' })).toBeInTheDocument();
  });

  it('exposes combobox role and aria-expanded on the search input', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const input = screen.getByRole('combobox', { name: 'Add a lift' });
    expect(input).toHaveAttribute('aria-expanded', 'false');

    await user.click(input);
    expect(input).toHaveAttribute('aria-expanded', 'true');
  });

  it('shows available catalog lifts when the input is focused with no query', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    // Before focus: no picker items visible
    expect(screen.queryByRole('option', { name: 'Overhead Press' })).not.toBeInTheDocument();

    await user.click(screen.getByLabelText('Add a lift'));

    // After focus with empty query: unselected catalog lifts appear immediately
    expect(screen.getByRole('option', { name: 'Overhead Press' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Barbell Row' })).toBeInTheDocument();
    // Already-selected lifts are not offered
    expect(screen.queryByRole('option', { name: 'Squat' })).not.toBeInTheDocument();
  });

  it('appends a catalog lift selected from the picker', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    // Overhead Press is not a default row yet
    expect(screen.queryByText('Overhead Press')).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Add a lift'), 'overhead');
    await user.click(screen.getByRole('option', { name: 'Overhead Press' }));

    expect(screen.getByText('Overhead Press')).toBeInTheDocument();
    expect(screen.getByLabelText('Overhead Press weight')).toBeInTheDocument();
  });

  it('does not offer lifts that are already added', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.type(screen.getByLabelText('Add a lift'), 'squat');
    // 'Squat' is already a default row, so no picker option for it
    expect(screen.queryByRole('option', { name: 'Squat' })).not.toBeInTheDocument();
  });

  it('adds a free-text custom lift that is not in the catalog', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    // 'Zercher Carry' is not in CATALOG — the picker should offer it as custom
    await user.type(screen.getByLabelText('Add a lift'), 'Zercher Carry');
    await user.click(
      screen.getByRole('option', { name: /Add .*Zercher Carry.* as a custom lift/i }),
    );

    expect(screen.getByText('Zercher Carry')).toBeInTheDocument();
    expect(screen.getByLabelText('Zercher Carry weight')).toBeInTheDocument();
  });

  it('offers the catalog lift an alias names, not a custom lift (#2117)', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    // 'OH Press' is a spelling of Overhead Press, which isn't added yet.
    await user.type(screen.getByLabelText('Add a lift'), 'OH Press');
    expect(screen.getByRole('option', { name: 'Overhead Press' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /as a custom lift/i })).not.toBeInTheDocument();
  });

  it('does not offer a custom-add when the query exactly matches a catalog lift', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    // 'Overhead Press' is a catalog lift not yet added — it is offered as a
    // normal catalog option, never as a "custom lift".
    await user.type(screen.getByLabelText('Add a lift'), 'Overhead Press');
    expect(screen.getByRole('option', { name: 'Overhead Press' })).toBeInTheDocument();
    expect(
      screen.queryByRole('option', { name: /as a custom lift/i }),
    ).not.toBeInTheDocument();
  });

  it('does not offer custom-add when the query partially matches a catalog lift', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    // 'overhead' partially matches 'Overhead Press' — the catalog option appears
    // but the custom-add option must not, since there are catalog results.
    await user.type(screen.getByLabelText('Add a lift'), 'overhead');
    expect(screen.getByRole('option', { name: 'Overhead Press' })).toBeInTheDocument();
    expect(
      screen.queryByRole('option', { name: /as a custom lift/i }),
    ).not.toBeInTheDocument();
  });
});

describe('StepLifts — remove a lift', () => {
  it('drops a row when its remove button is clicked', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    expect(screen.getByText('Deadlift')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove Deadlift' }));
    expect(screen.queryByText('Deadlift')).not.toBeInTheDocument();
  });
});

describe('StepLifts — manual method', () => {
  it('hides the reps input when method is manual', () => {
    render(<Harness method="manual" />);
    expect(screen.getByLabelText('Bench Press weight')).toBeInTheDocument();
    expect(screen.queryByLabelText('Bench Press reps')).not.toBeInTheDocument();
  });
});

describe('StepLifts — training-max method', () => {
  it('hides the reps input and shows the training-max hint when method is tm', () => {
    render(<Harness method="tm" />);
    expect(screen.getByLabelText('Bench Press weight')).toBeInTheDocument();
    expect(screen.queryByLabelText('Bench Press reps')).not.toBeInTheDocument();
    expect(screen.getByText(/enter your current training max/i)).toBeInTheDocument();
    // The Brzycki helper text references reps and must not show for a TM entry.
    expect(screen.queryByText(/brzycki formula/i)).not.toBeInTheDocument();
  });
});
