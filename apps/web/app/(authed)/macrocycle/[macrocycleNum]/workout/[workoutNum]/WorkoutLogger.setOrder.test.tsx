import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LiftRecordResponse } from '@lifting-logbook/types';
import WorkoutLogger from './WorkoutLogger';
import type { LiftData, WorkingSetData, WorkoutLoggerProps } from './types';
import {
  createLiftRecord,
  deleteLiftRecord,
  fetchEquipment,
  fetchLiftModificationsByLift,
  fetchMissingTrainingMaxes,
  fetchSavedGroups,
} from '@/lib/client-api';

// A set's Log waits until every earlier working set of its lift is logged or skipped (#2885), so a
// mis-tap mid-set can't log set 2 before set 1.

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));

jest.mock('@/lib/client-api', () => ({
  endWorkout: jest.fn(() => Promise.resolve()),
  createLiftRecord: jest.fn(),
  updateLiftRecord: jest.fn(),
  deleteLiftRecord: jest.fn(),
  recordBodyWeight: jest.fn(),
  rescheduleWorkout: jest.fn(),
  fetchLiftModifications: jest.fn(),
  fetchLiftModificationsByLift: jest.fn(),
  createLiftModification: jest.fn(),
  fetchMissingTrainingMaxes: jest.fn(),
  upsertLiftOverride: jest.fn(),
  fetchLiftCatalog: jest.fn(),
  fetchEquipment: jest.fn(),
  fetchBarbellComplexes: jest.fn(),
  fetchSavedGroups: jest.fn(),
  createBarbellComplex: jest.fn(),
  createProgramDayGroup: jest.fn(),
  deleteProgramDayGroup: jest.fn(),
}));

jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockCreateLiftRecord = jest.mocked(createLiftRecord);

function sets(n: number): WorkingSetData[] {
  return Array.from({ length: n }, (_, i) => ({ setNum: i + 1, totalLoad: 200, reps: 5, amrap: false }));
}

function makeLift(lift: string, overrides: Partial<LiftData> = {}): LiftData {
  return { lift, isBodyweightComponent: false, warmUpSets: [], workingSets: sets(3), ...overrides };
}

function makeProps(overrides: Partial<WorkoutLoggerProps> = {}): WorkoutLoggerProps {
  return {
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-12-03',
    lifts: [makeLift('Back Squat')],
    hasBodyweightComponent: false,
    isReadOnly: false,
    initialBodyWeight: null,
    unit: 'lbs',
    ownMaxes: {},
    ...overrides,
  };
}

function record(lift: string, setNum: number, setGroup?: string): LiftRecordResponse {
  return {
    id: `rec-${lift}-${setNum}`,
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-12-03',
    lift,
    setNum,
    weight: 200,
    reps: 5,
    notes: '',
    ...(setGroup !== undefined && { setGroup }),
  };
}

/** The `<li>` whose set label reads `label`, such as "Set 2" or "Bench Press, set 1". */
function row(label: string): HTMLElement {
  const li = screen.getByText(label).closest('li');
  if (!li) throw new Error(`no row for ${label}`);
  return li;
}

async function logSet(user: ReturnType<typeof userEvent.setup>, n: number) {
  mockCreateLiftRecord.mockResolvedValueOnce(record('Back Squat', n));
  await user.click(within(row(`Set ${n}`)).getByRole('button', { name: `Log set ${n}` }));
  await waitFor(() => expect(within(row(`Set ${n}`)).getByText('✓')).toBeInTheDocument());
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({});
  jest.mocked(fetchMissingTrainingMaxes).mockResolvedValue([]);
  jest.mocked(fetchSavedGroups).mockResolvedValue([]);
  jest.mocked(fetchEquipment).mockResolvedValue({ equipment: null });
  window.localStorage.clear();
});

// spec: requirement-257, rule-321
describe('WorkoutLogger — a set waits for the sets before it (#2885)', () => {
  it("marks set 2's Log unavailable, says why, and keeps it focusable", () => {
    render(<WorkoutLogger {...makeProps()} />);

    const log2 = within(row('Set 2')).getByRole('button', { name: 'Log set 2' });
    expect(log2).toHaveAttribute('aria-disabled', 'true');
    expect(log2).not.toBeDisabled();
    expect(log2).toHaveAccessibleDescription('Log set 1 first');
    // One text node: Chrome drops a whitespace-only node from the description, reading "Log set1 first".
    expect(within(row('Set 2')).getByText('Log set 1 first').childNodes).toHaveLength(1);
    // Set 1 has nothing before it.
    const log1 = within(row('Set 1')).getByRole('button', { name: 'Log set 1' });
    expect(log1).not.toHaveAttribute('aria-disabled');
    expect(within(row('Set 1')).queryByText(/first$/)).not.toBeInTheDocument();
  });

  it('sends nothing when a waiting set is submitted, by its button or by Enter in a field', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(within(row('Set 2')).getByRole('button', { name: 'Log set 2' }));
    await user.click(screen.getByRole('spinbutton', { name: 'Set 2 reps' }));
    await user.keyboard('{Enter}');

    expect(mockCreateLiftRecord).not.toHaveBeenCalled();
  });

  it("keeps a waiting set's fields open, so the lifter can type ahead", async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    const reps = screen.getByRole('spinbutton', { name: 'Set 2 reps' });
    await user.clear(reps);
    await user.type(reps, '7');
    expect(reps).toHaveValue(7);
  });

  it('names the earliest open set', () => {
    render(<WorkoutLogger {...makeProps()} />);

    expect(within(row('Set 3')).getByRole('button', { name: 'Log set 3' })).toHaveAccessibleDescription(
      'Log set 1 first',
    );
  });

  it('frees the next set once set 1 is logged', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    await logSet(user, 1);

    const log2 = within(row('Set 2')).getByRole('button', { name: 'Log set 2' });
    expect(log2).not.toHaveAttribute('aria-disabled');
    expect(within(row('Set 3')).getByRole('button', { name: 'Log set 3' })).toHaveAccessibleDescription(
      'Log set 2 first',
    );
    await logSet(user, 2);
    expect(mockCreateLiftRecord).toHaveBeenLastCalledWith(
      '5-3-1',
      expect.objectContaining({ lift: 'Back Squat', setNum: 2 }),
      undefined,
      expect.any(String),
    );
  });

  it('frees the next set once set 1 is skipped', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(within(row('Set 1')).getByRole('button', { name: 'Skip set 1 today' }));

    expect(within(row('Set 2')).getByRole('button', { name: 'Log set 2' })).not.toHaveAttribute('aria-disabled');
  });

  it('holds set 3 again when a logged set 1 is deleted, though set 2 is logged', async () => {
    const user = userEvent.setup();
    jest.mocked(deleteLiftRecord).mockResolvedValueOnce(undefined);
    jest.spyOn(window, 'confirm').mockReturnValueOnce(true);
    render(<WorkoutLogger {...makeProps()} />);
    await logSet(user, 1);
    await logSet(user, 2);

    await user.click(within(row('Set 1')).getByRole('button', { name: 'Edit set 1' }));
    await user.click(within(row('Set 1')).getByRole('button', { name: 'Delete set 1' }));

    await waitFor(() =>
      expect(within(row('Set 3')).getByRole('button', { name: 'Log set 3' })).toHaveAccessibleDescription(
        'Log set 1 first',
      ),
    );
  });

  it("waits on a set's own lift only on a superset card, not on the other lift's round", async () => {
    const user = userEvent.setup();
    const lifts = [
      makeLift('Bench Press', { workingSets: sets(2), group: 'A' }),
      makeLift('Barbell Row', { workingSets: sets(2), group: 'A' }),
    ];
    render(<WorkoutLogger {...makeProps({ lifts })} />);

    const bench2 = within(row('Bench Press, set 2')).getByRole('button', { name: 'Log Bench Press, set 2' });
    expect(bench2).toHaveAccessibleDescription('Log Bench Press set 1 first');

    mockCreateLiftRecord.mockResolvedValueOnce(record('Bench Press', 1, 'A'));
    await user.click(within(row('Bench Press, set 1')).getByRole('button', { name: 'Log Bench Press, set 1' }));
    await waitFor(() => expect(within(row('Bench Press, set 1')).getByText('✓')).toBeInTheDocument());

    // Barbell Row set 1 is still open, and Bench Press set 2 doesn't wait on it.
    expect(
      within(row('Bench Press, set 2')).getByRole('button', { name: 'Log Bench Press, set 2' }),
    ).not.toHaveAttribute('aria-disabled');
  });
});

// spec: requirement-273
describe('WorkoutLogger — a blocked Log says why and leads to the open set (#2929)', () => {
  it('answers a tap on a waiting Log: the note stands out and says which set to log', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);
    expect(within(row('Set 2')).getByRole('status')).toHaveTextContent('');
    expect(within(row('Set 2')).queryByText('Not logged.')).not.toBeInTheDocument();

    await user.click(within(row('Set 2')).getByRole('button', { name: 'Log set 2' }));

    expect(within(row('Set 2')).getByRole('status')).toHaveTextContent("Set 2 can't be logged yet. Log set 1 first.");
    expect(within(row('Set 2')).getByText('Log set 1 first')).toHaveClass('waitNoteNudged');
    // Seen as well as heard: bold alone was missed by the usability tester (#2929).
    expect(within(row('Set 2')).getByText('Not logged.')).toBeVisible();
    expect(mockCreateLiftRecord).not.toHaveBeenCalled();
  });

  it('answers Enter in a waiting set the same way', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('spinbutton', { name: 'Set 3 reps' }));
    await user.keyboard('{Enter}');

    expect(within(row('Set 3')).getByRole('status')).toHaveTextContent("Set 3 can't be logged yet. Log set 1 first.");
    expect(within(row('Set 3')).getByText('Log set 1 first')).toHaveClass('waitNoteNudged');
  });

  it("goes to the open set's reps in one action from the waiting row", async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(within(row('Set 3')).getByRole('button', { name: 'Go to set 1' }));

    expect(screen.getByRole('spinbutton', { name: 'Set 1 reps' })).toHaveFocus();
  });

  it("names and goes to the waiting lift's own set on a superset card", async () => {
    const user = userEvent.setup();
    const lifts = [
      makeLift('Bench Press', { workingSets: sets(2), group: 'A' }),
      makeLift('Barbell Row', { workingSets: sets(2), group: 'A' }),
    ];
    render(<WorkoutLogger {...makeProps({ lifts })} />);

    await user.click(within(row('Barbell Row, set 2')).getByRole('button', { name: 'Log Barbell Row, set 2' }));
    expect(within(row('Barbell Row, set 2')).getByRole('status')).toHaveTextContent(
      "Barbell Row, set 2 can't be logged yet. Log Barbell Row set 1 first.",
    );
    await user.click(within(row('Barbell Row, set 2')).getByRole('button', { name: 'Go to Barbell Row set 1' }));

    expect(screen.getByRole('spinbutton', { name: 'Barbell Row set 1 reps' })).toHaveFocus();
  });

  // Review of PR #3032: the count of refused presses outlived the wait it answered.
  it('forgets a refused press once the set waits on another, so it says nothing unprompted', async () => {
    const user = userEvent.setup();
    jest.mocked(deleteLiftRecord).mockResolvedValueOnce(undefined);
    jest.spyOn(window, 'confirm').mockReturnValueOnce(true);
    render(<WorkoutLogger {...makeProps()} />);
    await user.click(within(row('Set 3')).getByRole('button', { name: 'Log set 3' }));
    expect(within(row('Set 3')).getByText('Not logged.')).toBeInTheDocument();

    await logSet(user, 1);
    expect(within(row('Set 3')).queryByText('Not logged.')).not.toBeInTheDocument();
    expect(within(row('Set 3')).getByRole('status')).toHaveTextContent('');

    await logSet(user, 2);
    await user.click(within(row('Set 1')).getByRole('button', { name: 'Edit set 1' }));
    await user.click(within(row('Set 1')).getByRole('button', { name: 'Delete set 1' }));
    await waitFor(() =>
      expect(within(row('Set 3')).getByRole('button', { name: 'Log set 3' })).toHaveAccessibleDescription(
        'Log set 1 first',
      ),
    );
    expect(within(row('Set 3')).queryByText('Not logged.')).not.toBeInTheDocument();
    expect(within(row('Set 3')).getByRole('status')).toHaveTextContent('');
  });

  it('offers no jump on a set that waits on nothing', () => {
    render(<WorkoutLogger {...makeProps()} />);
    expect(within(row('Set 1')).queryByRole('button', { name: /^Go to/ })).not.toBeInTheDocument();
    expect(within(row('Set 1')).queryByRole('status')).not.toBeInTheDocument();
  });
});
