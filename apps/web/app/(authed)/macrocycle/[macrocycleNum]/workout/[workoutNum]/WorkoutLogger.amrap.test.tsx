import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { glossaryTerm } from '@lifting-logbook/view-models';
import WorkoutLogger from './WorkoutLogger';
import type { LiftData, WorkingSetData, WorkoutLoggerProps } from './types';
import { fetchLiftModificationsByLift, fetchMissingTrainingMaxes } from '@/lib/client-api';

// The AMRAP set's badge explains itself on the workout (#2204): its accessible name spells the
// letters out, and tapping it opens the Glossary's definition under the set.

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));

jest.mock('@/lib/client-api', () => ({
  endWorkout: jest.fn(() => Promise.resolve()),
  createLiftRecord: jest.fn(),
  updateLiftRecord: jest.fn(),
  recordBodyWeight: jest.fn(),
  rescheduleWorkout: jest.fn(),
  fetchLiftModifications: jest.fn(),
  fetchLiftModificationsByLift: jest.fn(),
  createLiftModification: jest.fn(),
  fetchMissingTrainingMaxes: jest.fn(),
  upsertLiftOverride: jest.fn(),
  fetchLiftCatalog: jest.fn(),
  fetchBarbellComplexes: jest.fn(),
}));

jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const workingSets: WorkingSetData[] = [
  { setNum: 1, totalLoad: 200, reps: 5, amrap: false },
  { setNum: 2, totalLoad: 200, reps: 5, amrap: true },
];

function makeLift(overrides: Partial<LiftData> = {}): LiftData {
  return {
    lift: 'Back Squat',
    isBodyweightComponent: false,
    warmUpSets: [],
    workingSets,
    progressionRule: { type: 'linear', increment: 10 },
    ...overrides,
  };
}

function makeProps(): WorkoutLoggerProps {
  return {
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-12-03',
    lifts: [makeLift()],
    hasBodyweightComponent: false,
    isReadOnly: false,
    initialBodyWeight: null,
    unit: 'lbs',
    ownMaxes: {},
  };
}

/** The `<li>` of set `n` of the lift on screen. */
function setRow(n: number): HTMLElement {
  const row = screen.getByText(`Set ${n}`).closest('li');
  if (!row) throw new Error(`no row for set ${n}`);
  return row;
}

const definition = glossaryTerm('amrap').definition;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({});
  jest.mocked(fetchMissingTrainingMaxes).mockResolvedValue([]);
  window.localStorage.clear();
});

describe('WorkoutLogger — the AMRAP badge (#2204)', () => {
  it('tells a screen reader what the letters mean', () => {
    render(<WorkoutLogger {...makeProps()} />);
    const badge = within(setRow(2)).getByRole('button', { name: 'AMRAP, as many reps as possible, set 2' });
    expect(badge).toHaveAttribute('aria-expanded', 'false');
    // Only the AMRAP set carries it.
    expect(within(setRow(1)).queryByRole('button', { name: /AMRAP/ })).not.toBeInTheDocument();
  });

  it('opens the Glossary definition under the set without leaving the page, and closes it again', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);
    const row = within(setRow(2));
    const badge = row.getByRole('button', { name: /^AMRAP/ });
    const explanation = document.getElementById(badge.getAttribute('aria-controls') ?? '');
    if (!explanation) throw new Error('the badge controls no element');
    expect(setRow(2)).toContainElement(explanation);
    expect(explanation).not.toBeVisible();

    await user.click(badge);
    expect(badge).toHaveAttribute('aria-expanded', 'true');
    expect(explanation).toBeVisible();
    expect(explanation).toHaveTextContent(definition);
    expect(within(explanation).getByRole('link', { name: 'More in the Glossary' })).toHaveAttribute(
      'href',
      '/glossary#amrap',
    );

    await user.click(badge);
    expect(badge).toHaveAttribute('aria-expanded', 'false');
    expect(explanation).not.toBeVisible();
  });

  it('closes on Escape from the badge', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);
    const badge = within(setRow(2)).getByRole('button', { name: /^AMRAP/ });
    await user.click(badge);
    expect(badge).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');
    expect(badge).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById(badge.getAttribute('aria-controls') ?? '')).not.toBeVisible();
  });

  it('puts its Glossary link next in keyboard order, and Escape from the link closes it onto the badge', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);
    const row = within(setRow(2));
    const badge = row.getByRole('button', { name: /^AMRAP/ });
    await user.click(badge);
    await user.tab();
    expect(row.getByRole('link', { name: 'More in the Glossary' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(badge).toHaveAttribute('aria-expanded', 'false');
    expect(badge).toHaveFocus();
  });

  it('does not submit the set when tapped', async () => {
    const user = userEvent.setup();
    const { createLiftRecord } = jest.requireMock('@/lib/client-api') as { createLiftRecord: jest.Mock };
    render(<WorkoutLogger {...makeProps()} />);
    await user.click(within(setRow(2)).getByRole('button', { name: /^AMRAP/ }));
    expect(createLiftRecord).not.toHaveBeenCalled();
  });
});

describe('WorkoutLogger — a logged AMRAP set (#2264)', () => {
  const logged = {
    id: 'rec-2', program: '5-3-1', macrocycleNum: 1, workoutNum: 1, date: '2026-12-03',
    lift: 'Back Squat', setNum: 2, weight: 200, reps: 8, notes: '',
  };

  function renderLogged(amrap: boolean) {
    const sets: WorkingSetData[] = [
      { setNum: 1, totalLoad: 200, reps: 5, amrap: false },
      { setNum: 2, totalLoad: 200, reps: 5, amrap, existing: logged },
    ];
    render(<WorkoutLogger {...makeProps()} lifts={[makeLift({ workingSets: sets })]} />);
  }

  it('tells a screen reader what its "(AMRAP)" tag means', () => {
    renderLogged(true);
    const row = setRow(2);
    expect(within(row).queryByRole('button', { name: /^AMRAP/ })).not.toBeInTheDocument();
    expect(row).toHaveTextContent('200 lbs × 8 (AMRAP)');
    expect(row).toHaveTextContent(/as many reps as possible/);
  });

  it('says nothing about AMRAP on a logged set that isn’t one', () => {
    renderLogged(false);
    expect(setRow(2)).not.toHaveTextContent(/AMRAP|as many reps as possible/);
  });
});
