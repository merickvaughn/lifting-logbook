import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GroupTiming, LiftRecordResponse } from '@lifting-logbook/types';
import WorkoutLogger from './WorkoutLogger';
import type { LiftData, WorkingSetData, WorkoutLoggerProps } from './types';
import {
  createLiftRecord,
  fetchBarbellComplexes,
  fetchLiftModificationsByLift,
  fetchMissingTrainingMaxes,
  fetchSavedGroups,
} from '@/lib/client-api';

// A timed group on the logger's group card (#2066, docs/proposals/2026-12-10-timed-groups.md): a
// capped zone counts down from its first logged set, offers the next set until it runs out, then
// marks the group done; a set logged after that is kept and flagged over time.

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
  fetchBarbellComplexes: jest.fn(),
  fetchSavedGroups: jest.fn(),
  createBarbellComplex: jest.fn(),
  createProgramDayGroup: jest.fn(),
  deleteProgramDayGroup: jest.fn(),
}));

jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockCreateLiftRecord = jest.mocked(createLiftRecord);

const CAP: GroupTiming = { kind: 'cap', seconds: 600 };

function sets(n: number, totalLoad = 200): WorkingSetData[] {
  return Array.from({ length: n }, (_, i) => ({ setNum: i + 1, totalLoad, reps: 5, amrap: false }));
}

function makeLift(lift: string, overrides: Partial<LiftData> = {}): LiftData {
  return { lift, isBodyweightComponent: false, warmUpSets: [], workingSets: sets(1), ...overrides };
}

function lifts(groupTiming: GroupTiming): LiftData[] {
  return [
    makeLift('Bench Press', { group: 'A', groupTiming }),
    makeLift('Barbell Row', { group: 'A', groupTiming, workingSets: sets(1, 150) }),
    makeLift('Back Squat'),
  ];
}

function makeProps(overrides: Partial<WorkoutLoggerProps> = {}): WorkoutLoggerProps {
  return {
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    offset: 0,
    dayNumber: 1,
    date: '2026-12-03',
    lifts: lifts(CAP),
    hasBodyweightComponent: false,
    isReadOnly: false,
    initialBodyWeight: null,
    unit: 'lbs',
    ownMaxes: {},
    ...overrides,
  };
}

/** The record the API returns for a set logged with `body`. */
function echo(_program: string, body: Parameters<typeof createLiftRecord>[1]): Promise<LiftRecordResponse> {
  return Promise.resolve({
    id: `rec-${body.lift}-${body.setNum}`,
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-12-03',
    lift: body.lift,
    setNum: body.setNum,
    weight: body.weight,
    reps: body.reps,
    notes: '',
    setGroup: 'A',
    ...(body.overTime && { overTime: true as const }),
  });
}

function setRow(name: string): HTMLElement {
  const row = screen.getByText(name).closest('li');
  if (!row) throw new Error(`no row for ${name}`);
  return row;
}

async function logSet(user: ReturnType<typeof userEvent.setup>, lift: string, setNum: number) {
  const name = `${lift}, set ${setNum}`;
  await user.click(within(setRow(name)).getByRole('button', { name: `Log ${name}` }));
  // Logging the lift's last set opens the overview and finish view (#3393); these tests stay on
  // the lift, so they go back to it, as a lifter would with ✕.
  const back = await waitFor(() => {
    const button = screen.queryByRole('button', { name: 'Switch to per-lift view' });
    if (!button) expect(within(setRow(name)).getByText('✓')).toBeInTheDocument();
    return button;
  });
  if (back) await user.click(back);
  await waitFor(() => expect(within(setRow(name)).getByText('✓')).toBeInTheDocument());
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-03T10:00:00Z') });
  jest.clearAllMocks();
  jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({});
  jest.mocked(fetchMissingTrainingMaxes).mockResolvedValue([]);
  jest.mocked(fetchBarbellComplexes).mockResolvedValue([]);
  jest.mocked(fetchSavedGroups).mockResolvedValue([]);
  mockCreateLiftRecord.mockImplementation(echo);
  window.localStorage.clear();
});

afterEach(() => {
  jest.useRealTimers();
});

const setup = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

describe('WorkoutLogger — a capped group (#2066)', () => {
  it('says what the cap is before the first set, and starts the clock with it', async () => {
    const user = setup();
    render(<WorkoutLogger {...makeProps()} />);
    const card = screen.getByRole('region', { name: 'Superset A' });
    expect(within(card).getByText(/10-minute time cap: the clock starts with your first set/)).toBeInTheDocument();
    expect(within(card).queryByRole('timer')).not.toBeInTheDocument();

    await logSet(user, 'Bench Press', 1);

    expect(await within(card).findByRole('timer', { name: 'Superset A time left' })).toHaveTextContent('10:00 left');
    expect(within(card).getByText('Next: Barbell Row set 1')).toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(61_000);
    });
    expect(within(card).getByRole('timer')).toHaveTextContent('8:59 left');
    // The fixed strip at the foot of the screen keeps the time in view as the lifter scrolls.
    expect(screen.getByTestId('strip-zone-clock')).toHaveTextContent('Superset A: 8:59 left');
  });

  it('offers another round once every set shown is logged, and does not hold its sets', async () => {
    const user = setup();
    render(<WorkoutLogger {...makeProps()} />);
    await logSet(user, 'Bench Press', 1);
    await logSet(user, 'Barbell Row', 1);

    await user.click(screen.getByRole('button', { name: 'Add a round' }));

    const round = screen.getByRole('region', { name: 'Superset A round 2' });
    expect(within(round).getAllByText(/, set \d$/).map((el) => el.textContent)).toEqual([
      'Bench Press, set 2',
      'Barbell Row, set 2',
    ]);
    expect(screen.getByText('Next: Bench Press set 2')).toBeInTheDocument();
    await logSet(user, 'Bench Press', 2);
    const body = mockCreateLiftRecord.mock.calls.at(-1)?.[1];
    expect(body).toMatchObject({ lift: 'Bench Press', setNum: 2, setGroup: 'A' });
    expect(body?.holdsMax).toBeUndefined();
    expect(body?.overTime).toBeUndefined();
  });

  it('marks the group done when the zone runs out, and flags a set logged after it over time', async () => {
    const user = setup();
    render(<WorkoutLogger {...makeProps()} />);
    await logSet(user, 'Bench Press', 1);
    await screen.findByRole('timer');
    const dot = screen.getByRole('button', { name: 'Go to Superset A' });
    expect(dot.className).not.toMatch(/dotDone/);

    act(() => {
      jest.advanceTimersByTime(600_000);
    });

    const card = screen.getByRole('region', { name: 'Superset A' });
    expect(
      within(card).getByText('Time’s up: Superset A is done. A set logged now is kept and marked over time.'),
    ).toHaveAttribute('role', 'status');
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    expect(dot.className).toMatch(/dotDone/);
    // The strip still says the time is up, for a lifter scrolled down to the lowest set.
    expect(screen.getByTestId('strip-zone-clock')).toHaveTextContent('Superset A: time’s up');

    // The group's last set: the logger moves on to the next lift (#3393), and back is one tap.
    await user.click(within(setRow('Barbell Row, set 1')).getByRole('button', { name: 'Log Barbell Row, set 1' }));
    expect(await screen.findByText('Logged Barbell Row, set 1. Next: Back Squat.')).toBeInTheDocument();
    expect(mockCreateLiftRecord.mock.calls.at(-1)?.[1]).toMatchObject({ lift: 'Barbell Row', overTime: true });
    await user.click(screen.getByRole('button', { name: 'Go to Superset A' }));
    expect(setRow('Barbell Row, set 1')).toHaveTextContent('(over time)');

    // A whole round can still be added after time is up, its sets over time as well. The card is
    // the one shown on coming back.
    const cardAgain = screen.getByRole('region', { name: 'Superset A' });
    await user.click(within(cardAgain).getByRole('button', { name: 'Add a round' }));
    expect(within(cardAgain).getByRole('region', { name: 'Superset A round 2' })).toBeInTheDocument();
  });

  // spec: requirement-332
  it('stays on a group whose time is up until its last set is logged over time (#3393)', async () => {
    const user = setup();
    const [bench, row, squat] = lifts(CAP) as [LiftData, LiftData, LiftData];
    render(<WorkoutLogger {...makeProps({ lifts: [bench, { ...row, workingSets: sets(2, 150) }, squat] })} />);
    await logSet(user, 'Bench Press', 1);
    await screen.findByRole('timer');
    act(() => {
      jest.advanceTimersByTime(600_000);
    });
    const current = () => screen.getByRole('button', { name: 'Go to Superset A' });
    expect(current().className).toMatch(/dotDone/);

    await user.click(within(setRow('Barbell Row, set 1')).getByRole('button', { name: 'Log Barbell Row, set 1' }));
    expect(await screen.findByText('Logged Barbell Row, set 1.')).toBeInTheDocument();
    expect(current()).toHaveAttribute('aria-current', 'true');

    await user.click(within(setRow('Barbell Row, set 2')).getByRole('button', { name: 'Log Barbell Row, set 2' }));
    expect(await screen.findByText('Logged Barbell Row, set 2. Next: Back Squat.')).toBeInTheDocument();
  });

  it('offers another round when the set left is dropped, not the dropped set', async () => {
    const user = setup();
    render(<WorkoutLogger {...makeProps()} />);
    await logSet(user, 'Bench Press', 1);
    const card = screen.getByRole('region', { name: 'Superset A' });
    await within(card).findByRole('timer');
    expect(within(card).getByText('Next: Barbell Row set 1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Skip Barbell Row set 1 today' }));

    expect(within(card).queryByText(/^Next:/)).not.toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Add a round' })).toBeInTheDocument();
  });

  it('judges a set over time when it is logged, not when the page last drew', async () => {
    const user = setup();
    render(<WorkoutLogger {...makeProps()} />);
    await logSet(user, 'Bench Press', 1);
    await screen.findByRole('timer');
    // A phone asleep past the cap: the clock moves on, but no timer has fired to redraw the page.
    jest.setSystemTime(new Date('2026-12-03T10:11:00Z'));

    await logSet(user, 'Barbell Row', 1);
    expect(mockCreateLiftRecord.mock.calls.at(-1)?.[1]).toMatchObject({ lift: 'Barbell Row', overTime: true });
  });

  it('stays loggable after a reload with every shown set logged while the zone runs', async () => {
    window.localStorage.setItem('workout-draft:5-3-1:1:1:day-edits:zones', JSON.stringify({ A: Date.now() - 60_000 }));
    const done = (lift: LiftData): LiftData => ({
      ...lift,
      workingSets: lift.workingSets.map((set) => ({
        ...set,
        existing: { id: `rec-${lift.lift}`, weight: set.totalLoad, reps: 5, notes: '', setGroup: 'A' },
      })),
    });
    const [bench, row, squat] = lifts(CAP);
    if (!bench || !row || !squat) throw new Error('no lifts');
    render(<WorkoutLogger {...makeProps({ lifts: [done(bench), done(row), done(squat)], isReadOnly: true })} />);

    const card = screen.getByRole('region', { name: 'Superset A' });
    expect(await within(card).findByRole('timer')).toHaveTextContent('9:00 left');
    expect(within(card).getByRole('button', { name: 'Add a round' })).toBeInTheDocument();
  });

  it('starts no zone for a finished workout reopened with no start kept on this device', async () => {
    const done = (lift: LiftData): LiftData => ({
      ...lift,
      workingSets: lift.workingSets.map((set) => ({
        ...set,
        existing: { id: `rec-${lift.lift}`, weight: set.totalLoad, reps: 5, notes: '', setGroup: 'A' },
      })),
    });
    const [bench, row, squat] = lifts(CAP);
    if (!bench || !row || !squat) throw new Error('no lifts');
    render(<WorkoutLogger {...makeProps({ lifts: [done(bench), done(row), done(squat)], isReadOnly: true })} />);

    const card = screen.getByRole('region', { name: 'Superset A' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(within(card).queryByRole('timer')).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Add a round' })).not.toBeInTheDocument();
    expect(window.localStorage.getItem('workout-draft:5-3-1:1:1:day-edits:zones')).toBeNull();
  });

  it('waits again when no set of the group is logged, as after a mistaken set is deleted', async () => {
    window.localStorage.setItem('workout-draft:5-3-1:1:1:day-edits:zones', JSON.stringify({ A: Date.now() - 60_000 }));
    render(<WorkoutLogger {...makeProps()} />);
    const card = screen.getByRole('region', { name: 'Superset A' });
    await waitFor(() =>
      expect(window.localStorage.getItem('workout-draft:5-3-1:1:1:day-edits:zones')).toBe('{}'),
    );
    expect(within(card).queryByRole('timer')).not.toBeInTheDocument();
    expect(within(card).getByText(/the clock starts with your first set/)).toBeInTheDocument();
  });

  it('keeps the clock across a reload of the page', async () => {
    const user = setup();
    const { unmount } = render(<WorkoutLogger {...makeProps()} />);
    await logSet(user, 'Bench Press', 1);
    act(() => {
      jest.advanceTimersByTime(120_000);
    });
    unmount();

    const logged = { id: 'rec-Bench Press-1', weight: 200, reps: 5, notes: '', setGroup: 'A' };
    const [bench, ...rest] = lifts(CAP);
    if (!bench) throw new Error('no bench');
    const loggedBench = { ...bench, workingSets: bench.workingSets.map((set) => ({ ...set, existing: logged })) };
    render(<WorkoutLogger {...makeProps({ lifts: [loggedBench, ...rest] })} />);

    expect(await screen.findByRole('timer')).toHaveTextContent('8:00 left');
  });
});

describe('WorkoutLogger — an interval group (#2066)', () => {
  it('says how often a round starts, and shows no zone: the rest timer starts its rounds', () => {
    render(<WorkoutLogger {...makeProps({ lifts: lifts({ kind: 'interval', seconds: 60, rounds: 10 }) })} />);
    const card = screen.getByRole('region', { name: 'Superset A' });
    expect(within(card).getByText('A round every 60 seconds, 10 rounds: the rest timer starts each round.')).toBeInTheDocument();
    expect(within(card).queryByText(/time cap/)).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Add a round' })).not.toBeInTheDocument();
  });
});
