import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CustomProgramResponse } from '@lifting-logbook/types';
import ProgramEditor from './ProgramEditor';

jest.mock('./actions', () => ({
  createCustomProgram: jest.fn(),
  updateCustomProgram: jest.fn(),
  switchProgram: jest.fn(),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));

/** The guide's disclosure around its summary text. */
function guideOf(summary: HTMLElement | undefined): HTMLElement {
  const details = summary?.closest('details');
  if (!details) throw new Error('no field guide');
  return details;
}

async function renderWithTwoLifts() {
  const user = userEvent.setup();
  render(
    <ProgramEditor
      mode="new"
      activeProgram={null}
      defaultWeightIncrement={null}
      onSaved={() => {}}
      onCancel={() => {}}
    />,
  );
  await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), 'Back Squat');
  await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), 'Bench Press');
  return user;
}

// spec: requirement-276
// #2909: a lifter new to the editor had to guess what these fields mean, and the notes on
// Activation and group letters sat below all the day's lifts, far from the controls.
describe('ProgramEditor — field guide', () => {
  it.each([
    ['Week 1 sets', /^How many working sets that week, and the reps each set aims for\.$/],
    ['Week 1 reps', /^How many working sets that week, and the reps each set aims for\.$/],
    ['Week 1 AMRAP', /on the heaviest working set: keep going past the target\./],
    ['Week 1 increment', /^How much the lift's training max goes up when it earns a raise/],
    ['Week 1 warmup percents', /^The warm-up sets before the working sets.*0\.4,0\.5,0\.6 is 40×5, 50×4, 60×3\./],
    ['Week 1 load percent', /^How heavy the top working set is, as a percent of the lift's training max/],
    ['Week 2 holds max', /^When ticked, sets logged that week don't change the lift's training max/],
    ['Week 3 last set', /^Whether the week's last working set goes on past its target/],
    ['Week 1 back-off percent', /^How much lighter each set is than the one before/],
  ])('ties %s to its meaning', async (field, meaning) => {
    await renderWithTwoLifts();
    expect(screen.getByLabelText(`Back Squat #1 Day 1 ${field}`)).toHaveAccessibleDescription(meaning);
  });

  it("ties a last set plan's stage fields to the Last set entry, which explains them", async () => {
    const user = await renderWithTwoLifts();
    const field = 'Back Squat #1 Day 1 Week 1';
    await user.selectOptions(screen.getByLabelText(`${field} last set`), 'drop');
    for (const name of ['stages', 'stage reps', 'drop percent', 'stage rule']) {
      expect(screen.getByLabelText(`${field} ${name}`)).toHaveAccessibleDescription(/Stages is how many follow the set/);
    }
    await user.selectOptions(screen.getByLabelText(`${field} last set`), 'rest_pause');
    expect(screen.getByLabelText(`${field} stage rest seconds`)).toHaveAccessibleDescription(
      /Stage rest, the seconds before each stage/,
    );
  });

  it('ties the Activation and Group controls to their meanings', async () => {
    await renderWithTwoLifts();
    expect(screen.getByLabelText('Back Squat #1 Day 1 activation')).toHaveAccessibleDescription(
      /^A movement you do before the lift's first set, such as Glute Bridge\./,
    );
    expect(screen.getByLabelText('Back Squat #1 Day 1 group')).toHaveAccessibleDescription(
      // jsdom's description puts a space after the inline glossary link.
      /^Lifts of this day with the same letter are done together: two make a superset ?, three or more a circuit\./,
    );
  });

  it("puts each lift's guide next to that lift's controls, not below the day", async () => {
    await renderWithTwoLifts();
    const guides = screen.getAllByText('What these fields mean');
    expect(guides).toHaveLength(2);
    // Bench Press's guide comes after Back Squat's controls and before Bench Press's own.
    const benchGuide = guideOf(guides[1]);
    const squatGroup = screen.getByLabelText('Back Squat #1 Day 1 group');
    const benchGroup = screen.getByLabelText('Bench Press #2 Day 1 group');
    expect(squatGroup.compareDocumentPosition(benchGuide) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(benchGuide.compareDocumentPosition(benchGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Each field names its own lift's guide, so the two lifts' ids don't collide.
    const benchActivation = screen.getByLabelText('Bench Press #2 Day 1 activation');
    expect(benchGuide).toContainElement(document.getElementById(benchActivation.getAttribute('aria-describedby') ?? ''));
    // The old note beneath the day's lifts is gone.
    expect(screen.queryByText(/^Activation: a movement/)).not.toBeInTheDocument();
  });

  it("names the program's own warm-up basis", async () => {
    await renderWithTwoLifts();
    expect(screen.getByLabelText('Back Squat #1 Day 1 Week 1 warmup percents')).toHaveAccessibleDescription(
      /In this program each is a percent of the top working set's weight\./,
    );
  });

  it('says a training-max program warms up from the training max', () => {
    const program: CustomProgramResponse = {
      id: 'p1', name: 'TM warm-ups', description: null, baseTemplate: null, lengthWeeks: null, createdAt: '',
      specs: [1, 2, 3].map((week) => ({
        week, offset: 0, order: 1, lift: 'Bench Press', increment: 5, sets: 3, reps: 5, amrap: false,
        warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0, activation: '', warmUpBasis: 'training_max' as const,
      })),
    };
    render(
      <ProgramEditor mode="edit" existing={program} activeProgram={null} defaultWeightIncrement={null}
        onSaved={() => {}} onCancel={() => {}} />,
    );
    expect(screen.getByLabelText('Bench Press #1 Day 1 Week 1 warmup percents')).toHaveAccessibleDescription(
      /In this program each is a percent of the training max\./,
    );
  });

  it('links the glossary terms it uses', async () => {
    await renderWithTwoLifts();
    const guide = guideOf(screen.getAllByText('What these fields mean')[0]);
    expect(within(guide).getByRole('link', { name: 'training max' })).toHaveAttribute('href', '/glossary#training-max');
    expect(within(guide).getByRole('link', { name: 'superset' })).toHaveAttribute('href', '/glossary#superset');
  });
});
