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
    expect(screen.getByTestId('strip-zone-clock')).toHaveTextContent('8:59');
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

    await logSet(user, 'Barbell Row', 1);
    expect(mockCreateLiftRecord.mock.calls.at(-1)?.[1]).toMatchObject({ lift: 'Barbell Row', overTime: true });
    expect(setRow('Barbell Row, set 1')).toHaveTextContent('(over time)');

    // A whole round can still be added after time is up, its sets over time as well.
    await user.click(within(card).getByRole('button', { name: 'Add a round' }));
    expect(within(card).getByRole('region', { name: 'Superset A round 2' })).toBeInTheDocument();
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
