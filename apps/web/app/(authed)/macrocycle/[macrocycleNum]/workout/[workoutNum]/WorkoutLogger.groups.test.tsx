import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LiftRecordResponse } from '@lifting-logbook/types';
import WorkoutLogger from './WorkoutLogger';
import type { ComplexSlot, LiftData, WorkingSetData, WorkoutLoggerProps } from './types';
import {
  createBarbellComplex,
  createLiftRecord,
  createProgramDayGroup,
  deleteProgramDayGroup,
  fetchBarbellComplexes,
  fetchLiftModificationsByLift,
  fetchMissingTrainingMaxes,
  fetchSavedGroups,
  updateLiftRecord,
  upsertLiftOverride,
} from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { buildDayEditsKey, readDayEdits } from '@/lib/workoutDayEdits';
import { readOutbox, setOutboxOwner } from '@/lib/setOutbox';

// The logger's + Group and its group card (#1744): a superset or circuit of the day's lifts logged
// on one card round by round, made for this workout or every Day N, and taken apart with Ungroup.

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: mockRefresh }),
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
const mockUpdateLiftRecord = jest.mocked(updateLiftRecord);
const mockUpsertLiftOverride = jest.mocked(upsertLiftOverride);
const mockCreateBarbellComplex = jest.mocked(createBarbellComplex);
const mockCreateProgramDayGroup = jest.mocked(createProgramDayGroup);
const mockDeleteProgramDayGroup = jest.mocked(deleteProgramDayGroup);

function sets(n: number, extra: Partial<WorkingSetData> = {}): WorkingSetData[] {
  return Array.from({ length: n }, (_, i) => ({ setNum: i + 1, totalLoad: 200, reps: 5, amrap: false, ...extra }));
}

function makeLift(lift: string, overrides: Partial<LiftData> = {}): LiftData {
  return { lift, isBodyweightComponent: false, warmUpSets: [], workingSets: sets(2), ...overrides };
}

const BENCH = makeLift('Bench Press');
const ROW = makeLift('Barbell Row', { workingSets: sets(2, { totalLoad: 150 }) });
const SQUAT = makeLift('Back Squat');

function makeProps(overrides: Partial<WorkoutLoggerProps> = {}): WorkoutLoggerProps {
  return {
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    offset: 0,
    dayNumber: 1,
    date: '2026-12-03',
    lifts: [BENCH, ROW, SQUAT],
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

/** The `<li>` of a set on a group's card, named like "Bench Press, set 1". */
function groupSetRow(name: string): HTMLElement {
  const row = screen.getByText(name).closest('li');
  if (!row) throw new Error(`no row for ${name}`);
  return row;
}

/** Opens + Group's **New group**, chooses `lifts` and leaves the form open. */
async function newGroup(user: ReturnType<typeof userEvent.setup>, lifts: string[]) {
  await user.click(screen.getByRole('button', { name: '+ Group' }));
  await user.click(await screen.findByRole('button', { name: 'New group' }));
  for (const lift of lifts) await user.click(screen.getByRole('checkbox', { name: lift }));
}

/** Pairs Bench Press and Barbell Row for this workout only. */
async function pairForWorkout(user: ReturnType<typeof userEvent.setup>) {
  await newGroup(user, ['Bench Press', 'Barbell Row']);
  await user.click(screen.getByRole('button', { name: 'Group' }));
  await screen.findByRole('heading', { name: 'Superset A', level: 2 });
}

const dayEditsKey = buildDayEditsKey('5-3-1', 1, 1);

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({});
  jest.mocked(fetchMissingTrainingMaxes).mockResolvedValue([]);
  jest.mocked(fetchBarbellComplexes).mockResolvedValue([]);
  jest.mocked(fetchSavedGroups).mockResolvedValue([]);
  mockUpsertLiftOverride.mockResolvedValue({ action: 'add', lift: 'x' });
  mockUpdateLiftRecord.mockImplementation(async (_program, id) => {
    const [, lift = '', setNum = '1'] = /^rec-(.+)-(\d+)$/.exec(id) ?? [];
    return record(lift, Number(setNum));
  });
  window.localStorage.clear();
});

describe('WorkoutLogger — a planned group on one card (#1744)', () => {
  const planned = [{ ...BENCH, group: 'A' }, { ...ROW, group: 'A' }, SQUAT];

  it("shows a row's group as one card, one position of the logger, with its sets round by round", () => {
    render(<WorkoutLogger {...makeProps({ lifts: planned })} />);

    const card = screen.getByRole('region', { name: 'Superset A' });
    expect(within(card).getByRole('heading', { name: 'Bench Press', level: 3 })).toBeInTheDocument();
    expect(within(card).getByRole('heading', { name: 'Barbell Row', level: 3 })).toBeInTheDocument();
    for (const k of [1, 2]) {
      const round = within(card).getByRole('region', { name: `Superset A round ${k}` });
      expect(within(round).getAllByText(/, set \d$/).map((el) => el.textContent)).toEqual([
        `Bench Press, set ${k}`,
        `Barbell Row, set ${k}`,
      ]);
    }
    expect(within(screen.getByRole('navigation', { name: 'Lift navigation' })).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Go to Superset A',
      'Go to Back Squat',
    ]);
  });

  it("logs each of the group's sets with the group's letter", async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValueOnce(record('Barbell Row', 1, 'A'));
    render(<WorkoutLogger {...makeProps({ lifts: planned })} />);

    await user.click(within(groupSetRow('Barbell Row, set 1')).getByRole('button', { name: 'Log Barbell Row, set 1' }));

    await waitFor(() =>
      expect(mockCreateLiftRecord).toHaveBeenCalledWith(
        '5-3-1',
        expect.objectContaining({ lift: 'Barbell Row', setNum: 1, weight: 150, setGroup: 'A' }),
        undefined,
        expect.any(String),
      ),
    );
  });

  it('replaces a filled-in weight and reps with what is typed, without clearing them first (#2466)', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValueOnce(record('Barbell Row', 1, 'A'));
    render(<WorkoutLogger {...makeProps({ lifts: planned })} />);

    await user.click(screen.getByRole('spinbutton', { name: 'Barbell Row set 1 weight in lbs' }));
    await user.keyboard('165');
    await user.click(screen.getByRole('spinbutton', { name: 'Barbell Row set 1 reps' }));
    await user.keyboard('4');
    await user.click(screen.getByRole('button', { name: 'Log Barbell Row, set 1' }));

    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalled());
    expect(mockCreateLiftRecord.mock.calls[0]?.[1]).toMatchObject({ weight: 165, reps: 4 });
  });

  it('logs a lift outside any group with no letter', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValueOnce(record('Back Squat', 1));
    render(<WorkoutLogger {...makeProps({ lifts: planned })} />);

    await user.click(screen.getByRole('button', { name: 'Go to Back Squat' }));
    await user.click(within(groupSetRow('Set 1')).getByRole('button', { name: 'Log set 1' }));

    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalled());
    expect(mockCreateLiftRecord.mock.calls[0]?.[1]).not.toHaveProperty('setGroup');
  });

  it('shows a program-day group as one card too, saying it is for every Day N', () => {
    const dayGroup = [{ ...BENCH, group: 'A', dayGroupId: 'dg-1' }, { ...ROW, group: 'A', dayGroupId: 'dg-1' }, SQUAT];
    render(<WorkoutLogger {...makeProps({ lifts: dayGroup })} />);

    const card = screen.getByRole('region', { name: 'Superset A' });
    expect(within(card).getByText('Paired for every Day 1 of this program.')).toBeInTheDocument();
    expect(within(card).getByRole('region', { name: 'Superset A round 1' })).toBeInTheDocument();
  });

  it("says the program plans a row's group, and Ungroup splits it for this workout only (#1846)", async () => {
    const user = userEvent.setup();
    const page = render(<WorkoutLogger {...makeProps({ lifts: planned })} />);

    const card = screen.getByRole('region', { name: 'Superset A' });
    expect(
      within(card).getByText(
        'Your program plans these lifts together. Ungroup splits them for this workout only; your other workouts keep them paired.',
      ),
    ).toBeInTheDocument();
    // No question: a row group splits for this workout only, as editing the program does the rest.
    await user.click(within(card).getByRole('button', { name: 'Ungroup Superset A' }));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(mockUpsertLiftOverride).toHaveBeenCalledWith(
      '5-3-1', 1, 1, { action: 'ungroup', lift: 'row-group:A' }, undefined, expect.any(String),
    );
    expect(mockDeleteProgramDayGroup).not.toHaveBeenCalled();
    expect(screen.getByText('Ungrouped Superset A for this workout only.')).toBeInTheDocument();

    // The reload's workout plans the lifts with no group, so each has its own card.
    page.rerender(
      <WorkoutLogger {...makeProps({ lifts: planned.map(({ group: _group, ...lift }) => lift) })} />,
    );
    expect(screen.queryByRole('region', { name: 'Superset A' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Bench Press', level: 2 })).toBeInTheDocument();
  });

  it("shows a row's group without Ungroup on a read-only workout", () => {
    render(<WorkoutLogger {...makeProps({ lifts: planned, isReadOnly: true })} />);

    const card = screen.getByRole('region', { name: 'Superset A' });
    expect(within(card).getByText('Your program plans these lifts together.')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /Ungroup/ })).not.toBeInTheDocument();
  });
});

describe('WorkoutLogger — + Group (#1744)', () => {
  it('replaces + Complex', () => {
    render(<WorkoutLogger {...makeProps()} />);

    expect(screen.getByRole('button', { name: '+ Group' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Complex' })).not.toBeInTheDocument();
  });

  it('makes a complex of the lifts chosen with One bar, one weight, saved and added for today as + Complex did', async () => {
    const user = userEvent.setup();
    mockCreateBarbellComplex.mockResolvedValue({
      ok: true,
      data: {
        id: 'cx-9',
        name: 'Bench Press and Barbell Row',
        components: [],
        interval: null,
        trainingMax: null,
        createdAt: '2026-12-03T00:00:00.000Z',
      },
    });
    render(<WorkoutLogger {...makeProps()} />);

    await newGroup(user, ['Bench Press', 'Barbell Row']);
    await user.click(screen.getByRole('checkbox', { name: 'One bar, one weight for every lift?' }));
    await user.clear(screen.getByRole('spinbutton', { name: 'Barbell Row reps' }));
    await user.type(screen.getByRole('spinbutton', { name: 'Barbell Row reps' }), '3');
    await user.click(screen.getByRole('button', { name: 'Add complex' }));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(mockCreateBarbellComplex).toHaveBeenCalledWith({
      name: 'Bench Press and Barbell Row',
      components: [
        { lift: 'Bench Press', reps: 5 },
        { lift: 'Barbell Row', reps: 3 },
      ],
    });
    expect(mockUpsertLiftOverride).toHaveBeenCalledWith('5-3-1', 1, 1, { action: 'add', lift: 'complex:cx-9' }, undefined, expect.any(String));
    expect(mockCreateProgramDayGroup).not.toHaveBeenCalled();
    expect(readDayEdits(dayEditsKey).pairings).toBeUndefined();
  });

  it('pairs lifts of the day for this workout on one card, writing nothing, and moves focus to it', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    await pairForWorkout(user);

    // Focus moves once the card is shown.
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Superset A', level: 2 })).toHaveFocus());
    expect(screen.getByText('Grouped Bench Press and Barbell Row.')).toBeInTheDocument();
    expect(mockUpsertLiftOverride).not.toHaveBeenCalled();
    expect(mockCreateProgramDayGroup).not.toHaveBeenCalled();
    expect(readDayEdits(dayEditsKey).pairings).toEqual([
      { label: 'A', members: [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }] },
    ]);
  });

  it("adds a lift the day doesn't have for the day only, and pairs it", async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    await newGroup(user, ['Bench Press']);
    await user.selectOptions(screen.getByRole('combobox', { name: 'A lift the day doesn’t have' }), 'Dip');
    await user.click(screen.getByRole('button', { name: 'Add lift' }));
    expect(screen.getByText(/Dip \(added for today\)/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Group' }));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(mockUpsertLiftOverride).toHaveBeenCalledWith(
      '5-3-1', 1, 1, { action: 'add', lift: 'Dip' }, undefined, expect.any(String),
    );
    expect(readDayEdits(dayEditsKey).pairings).toEqual([
      { label: 'A', members: [{ lift: 'Bench Press' }, { lift: 'Dip' }] },
    ]);
  });

  it('opens New group with the lift chosen from its Superset with…', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: 'Superset with…' }));

    expect(screen.getByRole('region', { name: 'New group' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Bench Press' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Barbell Row' })).not.toBeChecked();
  });

  it('asks for two lifts', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    await newGroup(user, ['Bench Press']);
    await user.click(screen.getByRole('button', { name: 'Group' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Choose at least two lifts.');
    expect(readDayEdits(dayEditsKey).pairings).toBeUndefined();
  });
});

describe('WorkoutLogger — a pairing kept, and Ungroup (#1744)', () => {
  it('keeps a pairing for this workout after a reload, and logs its sets with its letter', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<WorkoutLogger {...makeProps()} />);
    await pairForWorkout(user);
    unmount();

    render(<WorkoutLogger {...makeProps()} />);
    expect(await screen.findByRole('region', { name: 'Superset A' })).toBeInTheDocument();

    mockCreateLiftRecord.mockResolvedValueOnce(record('Bench Press', 1, 'A'));
    await user.click(within(groupSetRow('Bench Press, set 1')).getByRole('button', { name: 'Log Bench Press, set 1' }));
    await waitFor(() =>
      expect(mockCreateLiftRecord).toHaveBeenCalledWith(
        '5-3-1',
        expect.objectContaining({ lift: 'Bench Press', setNum: 1, setGroup: 'A' }),
        undefined,
        expect.any(String),
      ),
    );
  });

  it("groups the lifts again from their logged sets' letter, with nothing kept on the device", () => {
    const logged = (lift: LiftData) => ({
      ...lift,
      workingSets: lift.workingSets.map((s) => (s.setNum === 1 ? { ...s, existing: record(lift.lift, 1, 'A') } : s)),
    });
    render(<WorkoutLogger {...makeProps({ lifts: [logged(BENCH), logged(ROW), SQUAT] })} />);

    const card = screen.getByRole('region', { name: 'Superset A' });
    expect(within(card).getByRole('button', { name: 'Ungroup Superset A' })).toBeInTheDocument();
  });

  it('pairs lifts for every Day N of the program as a program-day group', async () => {
    const user = userEvent.setup();
    mockCreateProgramDayGroup.mockResolvedValue({
      ok: true,
      data: { id: 'dg-1', label: 'A', offset: 0, lifts: [] } as never,
    });
    render(<WorkoutLogger {...makeProps()} />);

    await newGroup(user, ['Bench Press', 'Barbell Row']);
    await user.click(screen.getByRole('radio', { name: 'Every Day 1 of this program' }));
    await user.click(screen.getByRole('button', { name: 'Group' }));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(mockCreateProgramDayGroup).toHaveBeenCalledWith('5-3-1', {
      offset: 0,
      lifts: [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }],
    });
    expect(readDayEdits(dayEditsKey).pairings).toBeUndefined();
  });

  it("names the day as the program editor does, not by its offset, where the program's days skip offsets", async () => {
    // Leangains plans offsets 0, 2 and 4, Days 1, 2 and 3: offset 2 is Day 2, never Day 3.
    const user = userEvent.setup();
    mockCreateProgramDayGroup.mockResolvedValue({
      ok: true,
      data: { id: 'dg-1', label: 'A', offset: 2, lifts: [] } as never,
    });
    const { unmount } = render(<WorkoutLogger {...makeProps({ offset: 2, dayNumber: 2 })} />);

    await newGroup(user, ['Bench Press', 'Barbell Row']);
    await user.click(screen.getByRole('radio', { name: 'Every Day 2 of this program' }));
    await user.click(screen.getByRole('button', { name: 'Group' }));
    await waitFor(() => expect(mockCreateProgramDayGroup).toHaveBeenCalledWith('5-3-1', {
      offset: 2,
      lifts: [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }],
    }));
    unmount();

    const dayGroup = [{ ...BENCH, group: 'A', dayGroupId: 'dg-1' }, { ...ROW, group: 'A', dayGroupId: 'dg-1' }, SQUAT];
    render(<WorkoutLogger {...makeProps({ offset: 2, dayNumber: 2, lifts: dayGroup })} />);
    const card = screen.getByRole('region', { name: 'Superset A' });
    expect(within(card).getByText('Paired for every Day 2 of this program.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ungroup Superset A' }));
    const question = screen.getByRole('group', { name: 'Ungroup Superset A for this workout only, or for every Day 2?' });
    expect(within(question).getByRole('button', { name: 'Every Day 2' })).toBeInTheDocument();
  });

  it('offers no Every Day N where the workout has no program day', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps({ offset: undefined, dayNumber: undefined })} />);

    await newGroup(user, ['Bench Press', 'Barbell Row']);

    expect(screen.getByRole('radio', { name: 'This workout only' })).toBeChecked();
    expect(screen.queryByRole('radio', { name: /Every Day/ })).not.toBeInTheDocument();
  });

  it("ungroups a pairing for this workout, clearing its logged sets' letter, and moves focus to its first lift", async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);
    await pairForWorkout(user);
    mockCreateLiftRecord.mockResolvedValueOnce(record('Bench Press', 1, 'A'));
    await user.click(within(groupSetRow('Bench Press, set 1')).getByRole('button', { name: 'Log Bench Press, set 1' }));
    await waitFor(() => expect(within(groupSetRow('Bench Press, set 1')).getByText('✓')).toBeInTheDocument());
    mockCreateLiftRecord.mockResolvedValueOnce(record('Barbell Row', 1, 'A'));
    await user.click(within(groupSetRow('Barbell Row, set 1')).getByRole('button', { name: 'Log Barbell Row, set 1' }));
    await waitFor(() => expect(within(groupSetRow('Barbell Row, set 1')).getByText('✓')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Ungroup Superset A' }));

    await waitFor(() => expect(screen.queryByRole('region', { name: 'Superset A' })).not.toBeInTheDocument());
    expect(mockUpdateLiftRecord.mock.calls.map(([program, id, body]) => [program, id, body])).toEqual([
      ['5-3-1', 'rec-Bench Press-1', { setGroup: null }],
      ['5-3-1', 'rec-Barbell Row-1', { setGroup: null }],
    ]);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Bench Press', level: 2 })).toHaveFocus());
    expect(screen.getByText('Ungrouped Superset A.')).toBeInTheDocument();
    expect(readDayEdits(dayEditsKey).pairings).toBeUndefined();
    expect(mockUpsertLiftOverride).not.toHaveBeenCalled();
    expect(mockDeleteProgramDayGroup).not.toHaveBeenCalled();
  });

  it('ungroups a set not sent yet where it waits, sending nothing for it (#2878)', async () => {
    setOutboxOwner('user-a');
    window.localStorage.clear();
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);
    await pairForWorkout(user);
    mockCreateLiftRecord.mockResolvedValueOnce(record('Bench Press', 1, 'A'));
    await user.click(within(groupSetRow('Bench Press, set 1')).getByRole('button', { name: 'Log Bench Press, set 1' }));
    await waitFor(() => expect(within(groupSetRow('Bench Press, set 1')).getByText('✓')).toBeInTheDocument());
    mockCreateLiftRecord.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await user.click(within(groupSetRow('Barbell Row, set 1')).getByRole('button', { name: 'Log Barbell Row, set 1' }));
    await waitFor(() => expect(within(groupSetRow('Barbell Row, set 1')).getByText('Not sent yet')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Ungroup Superset A' }));

    await waitFor(() => expect(screen.queryByRole('region', { name: 'Superset A' })).not.toBeInTheDocument());
    expect(mockUpdateLiftRecord.mock.calls.map(([, id]) => id)).toEqual(['rec-Bench Press-1']);
    expect(readOutbox()[0]?.edit).toEqual({ setGroup: null });
    expect(screen.getByText('Ungrouped Superset A.')).toBeInTheDocument();
  });

  describe('a program-day group', () => {
    const dayGroup = [{ ...BENCH, group: 'A', dayGroupId: 'dg-1' }, { ...ROW, group: 'A', dayGroupId: 'dg-1' }, SQUAT];

    it('asks whether to ungroup it for this workout or every Day N, and ungroups it for this workout', async () => {
      const user = userEvent.setup();
      render(<WorkoutLogger {...makeProps({ lifts: dayGroup })} />);

      await user.click(screen.getByRole('button', { name: 'Ungroup Superset A' }));
      const question = screen.getByRole('group', { name: 'Ungroup Superset A for this workout only, or for every Day 1?' });
      expect(within(question).getByRole('button', { name: 'This workout only' })).toHaveFocus();
      await user.click(within(question).getByRole('button', { name: 'This workout only' }));

      await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
      expect(mockUpsertLiftOverride).toHaveBeenCalledWith(
        '5-3-1', 1, 1, { action: 'ungroup', lift: 'dg-1' }, undefined, expect.any(String),
      );
      expect(mockDeleteProgramDayGroup).not.toHaveBeenCalled();
      expect(screen.getByText('Ungrouped Superset A for this workout only.')).toBeInTheDocument();
    });

    it('deletes it for every Day N', async () => {
      const user = userEvent.setup();
      mockDeleteProgramDayGroup.mockResolvedValue(undefined);
      render(<WorkoutLogger {...makeProps({ lifts: dayGroup })} />);

      await user.click(screen.getByRole('button', { name: 'Ungroup Superset A' }));
      await user.click(screen.getByRole('button', { name: 'Every Day 1' }));

      await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
      expect(mockDeleteProgramDayGroup).toHaveBeenCalledWith('5-3-1', 'dg-1');
      expect(mockUpsertLiftOverride).not.toHaveBeenCalled();
      expect(screen.getByText('Ungrouped Superset A for every workout on this day.')).toBeInTheDocument();
    });

    it('puts Ungroup back, and writes nothing, on Cancel', async () => {
      const user = userEvent.setup();
      render(<WorkoutLogger {...makeProps({ lifts: dayGroup })} />);

      await user.click(screen.getByRole('button', { name: 'Ungroup Superset A' }));
      await user.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(screen.getByRole('button', { name: 'Ungroup Superset A' })).toHaveFocus();
      expect(mockUpsertLiftOverride).not.toHaveBeenCalled();
      expect(mockDeleteProgramDayGroup).not.toHaveBeenCalled();
    });

    it('says so when the ungroup fails, and keeps the card', async () => {
      const user = userEvent.setup();
      mockDeleteProgramDayGroup.mockRejectedValue(new Error('network'));
      render(<WorkoutLogger {...makeProps({ lifts: dayGroup })} />);

      await user.click(screen.getByRole('button', { name: 'Ungroup Superset A' }));
      await user.click(screen.getByRole('button', { name: 'Every Day 1' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t ungroup Superset A. Try again.');
      expect(screen.getByRole('region', { name: 'Superset A' })).toBeInTheDocument();
      expect(mockRefresh).not.toHaveBeenCalled();
      expect(logClientError).toHaveBeenCalledWith('deleteProgramDayGroup', expect.any(Error), expect.anything());
    });

    it('clears every logged set of the group, and reports one it could not clear', async () => {
      const user = userEvent.setup();
      const logged = (lift: LiftData): LiftData => ({
        ...lift,
        workingSets: lift.workingSets.map((s) => (s.setNum === 1 ? { ...s, existing: record(lift.lift, 1, 'A') } : s)),
      });
      mockUpdateLiftRecord.mockResolvedValueOnce(record('Bench Press', 1)).mockRejectedValueOnce(new Error('network'));
      mockDeleteProgramDayGroup.mockResolvedValue(undefined);
      render(<WorkoutLogger {...makeProps({ lifts: dayGroup.map(logged) })} />);

      await user.click(screen.getByRole('button', { name: 'Ungroup Superset A' }));
      await user.click(screen.getByRole('button', { name: 'Every Day 1' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Ungrouped, but 1 set still shows Superset A. Try again.');
      expect(mockUpdateLiftRecord.mock.calls.map(([, id]) => id)).toEqual(['rec-Bench Press-1', 'rec-Barbell Row-1']);
      expect(logClientError).toHaveBeenCalledWith('updateLiftRecord', expect.any(Error), expect.anything());
      // Said on the card and on the status line, which outlives the card if the group goes.
      expect(screen.getAllByText('Ungrouped, but 1 set still shows Superset A. Try again.')).toHaveLength(2);
    });
  });

  it('locks the lifts once a complex is saved but not yet added, so a retry adds what the form shows', async () => {
    const user = userEvent.setup();
    mockCreateBarbellComplex.mockResolvedValue({
      ok: true,
      data: { id: 'cx-9', name: 'Pair', components: [], interval: null, trainingMax: null, createdAt: '2026-12-03T00:00:00.000Z' },
    });
    mockUpsertLiftOverride.mockRejectedValueOnce(new Error('network'));
    render(<WorkoutLogger {...makeProps()} />);
    await newGroup(user, ['Bench Press', 'Barbell Row']);
    await user.click(screen.getByRole('checkbox', { name: 'One bar, one weight for every lift?' }));

    await user.click(screen.getByRole('button', { name: 'Add complex' }));
    await screen.findByRole('alert');

    expect(screen.getByRole('checkbox', { name: 'Back Squat' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'One bar, one weight for every lift?' })).toBeDisabled();
  });

  it('opens New group with a saved superset’s lifts chosen', async () => {
    const user = userEvent.setup();
    jest.mocked(fetchSavedGroups).mockResolvedValue([
      { id: 'sg-1', name: 'Push pull', lifts: [{ lift: 'Bench Press', name: 'Bench Press' }, { lift: 'Barbell Row', name: 'Barbell Row' }], createdAt: '2026-12-03T00:00:00.000Z' },
    ]);
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: '+ Group' }));
    await user.click(await screen.findByRole('button', { name: /Push pull/ }));

    expect(screen.getByRole('checkbox', { name: 'Bench Press' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Barbell Row' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Back Squat' })).not.toBeChecked();
  });
});

describe('WorkoutLogger — what a group does to training maxes (#1744)', () => {
  const BEAR: ComplexSlot = {
    complex: {
      found: true,
      name: 'Bear',
      components: [{ lift: 'Deadlift', reps: 1, name: 'Deadlift' }],
      limitingLift: 'Deadlift',
      missing: [],
    },
    tm: 150,
    workWeights: [135],
    ordinal: 0,
    logged: [],
    timerAvailable: false,
  };

  it("says a complex doesn't change training maxes, and a superset does", () => {
    render(<WorkoutLogger {...makeProps({ lifts: [{ ...BENCH, group: 'A' }, { ...ROW, group: 'A' }], complexes: [BEAR] })} />);

    const complex = screen.getByRole('region', { name: 'Bear' });
    expect(within(complex).getByText(/Doesn’t change your training maxes\./)).toBeInTheDocument();
    const superset = screen.getByRole('region', { name: 'Superset A' });
    expect(within(superset).queryByText(/Doesn’t change your training maxes/)).not.toBeInTheDocument();
    expect(within(superset).getByText('Each lift at its own weight. Moves your training maxes as usual.')).toBeInTheDocument();
  });
});

describe('the day of the program in the header (#1848)', () => {
  it('names the week and day of the program, in both views', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps({ workoutNum: 3, week: 1, offset: 4, dayNumber: 3 })} />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Workout 3 · Week 1, Day 3');
    await user.click(screen.getByRole('button', { name: /^Overview/ }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Workout 3 · Week 1, Day 3');
  });

  it('says nothing more for a workout with no program day', () => {
    const { dayNumber: _dayNumber, offset: _offset, ...props } = makeProps({ workoutNum: 3, week: 1 });
    render(<WorkoutLogger {...props} />);

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Workout 3');
  });
});
