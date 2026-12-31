import { act, render, screen, waitFor, within } from '@testing-library/react';
import { EQUIPMENT_TIMEOUT_MS } from '@/lib/equipment-timeout';
import userEvent from '@testing-library/user-event';
import type { BarbellComplexResponse, LiftRecordResponse } from '@lifting-logbook/types';
import WorkoutLogger from './WorkoutLogger';
import type { LiftData, WorkingSetData, WorkoutLoggerProps } from './types';
import {
  createLiftRecord,
  fetchBarbellComplexes,
  fetchEquipment,
  fetchLiftCatalog,
  fetchLiftModificationsByLift,
  fetchMissingTrainingMaxes,
  fetchSavedGroups,
  upsertLiftOverride,
} from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { buildDayEditsKey, buildZoneStartsKey, readDayEdits } from '@/lib/workoutDayEdits';
import { buildDraftKey, readDraft, writeDraft } from './workoutDraftStorage';

// Changing a planned workout from the logger (#1579): + Set, Drop set, Swap, Remove, + Lift and
// + Group's saved complexes (#1744). The rest of the logger is tested in WorkoutLogger.test.tsx,
// and the group card in WorkoutLogger.groups.test.tsx.

const mockPush = jest.fn();
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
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
  fetchEquipment: jest.fn(),
  fetchBarbellComplexes: jest.fn(),
  fetchSavedGroups: jest.fn(),
  createBarbellComplex: jest.fn(),
  createProgramDayGroup: jest.fn(),
  deleteProgramDayGroup: jest.fn(),
}));

jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockCreateLiftRecord = jest.mocked(createLiftRecord);
const mockUpsertLiftOverride = jest.mocked(upsertLiftOverride);
const mockFetchLiftCatalog = jest.mocked(fetchLiftCatalog);
const mockFetchBarbellComplexes = jest.mocked(fetchBarbellComplexes);
const mockLogClientError = jest.mocked(logClientError);

function sets(n: number, extra: Partial<WorkingSetData> = {}): WorkingSetData[] {
  return Array.from({ length: n }, (_, i) => ({ setNum: i + 1, totalLoad: 200, reps: 5, amrap: false, ...extra }));
}

function makeLift(overrides: Partial<LiftData> = {}): LiftData {
  return { lift: 'Back Squat', isBodyweightComponent: false, warmUpSets: [], workingSets: sets(3), ...overrides };
}

function makeProps(overrides: Partial<WorkoutLoggerProps> = {}): WorkoutLoggerProps {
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
    ...overrides,
  };
}

function record(setNum: number, weight = 200, reps = 5): LiftRecordResponse {
  return {
    id: `rec-${setNum}`,
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-12-03',
    lift: 'Back Squat',
    setNum,
    weight,
    reps,
    notes: '',
  };
}

/** The `<li>` of set `n` of the lift on screen. */
function setRow(n: number): HTMLElement {
  const row = screen.getByText(`Set ${n}`).closest('li');
  if (!row) throw new Error(`no row for set ${n}`);
  return row;
}

async function logSet(user: ReturnType<typeof userEvent.setup>, n: number) {
  mockCreateLiftRecord.mockResolvedValueOnce(record(n));
  await user.click(within(setRow(n)).getByRole('button', { name: /^Log set \d+$/ }));
  // Logging the lift's last set opens the overview and finish view (#3393); these tests stay on
  // the lift, so they go back to it, as a lifter would with ✕.
  const back = await waitFor(() => {
    const button = screen.queryByRole('button', { name: 'Switch to per-lift view' });
    if (!button) expect(within(setRow(n)).getByText('✓')).toBeInTheDocument();
    return button;
  });
  if (back) await user.click(back);
  await waitFor(() => expect(within(setRow(n)).getByText('✓')).toBeInTheDocument());
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({});
  jest.mocked(fetchMissingTrainingMaxes).mockResolvedValue([]);
  mockUpsertLiftOverride.mockResolvedValue({ action: 'add', lift: 'x' });
  jest.mocked(fetchSavedGroups).mockResolvedValue([]);
  jest.mocked(fetchEquipment).mockResolvedValue({ equipment: null });
  window.localStorage.clear();
});

describe('WorkoutLogger — + Set (#1579)', () => {
  it('adds a set after the last, prefilled from it, that logs held while a planned set does not', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    await logSet(user, 1);
    expect(mockCreateLiftRecord).toHaveBeenCalledWith(
      '5-3-1',
      expect.not.objectContaining({ holdsMax: expect.anything() }),
      undefined,
      expect.any(String),
    );
    // The planned sets go first: an added set waits on them (#2885).
    await logSet(user, 2);
    await logSet(user, 3);

    await user.click(screen.getByRole('button', { name: '+ Set' }));
    const row = within(setRow(4));
    expect(row.getByLabelText(/^Set \d+ weight in lbs$/)).toHaveValue(200);
    expect(row.getByLabelText(/^Set \d+ reps$/)).toHaveValue(5);

    await logSet(user, 4);
    expect(mockCreateLiftRecord).toHaveBeenLastCalledWith(
      '5-3-1',
      expect.objectContaining({ lift: 'Back Squat', setNum: 4, weight: 200, reps: 5, holdsMax: true }),
      undefined,
      expect.any(String),
    );
  });

  it('sends the weight a planned set was offered at, and none with a set past the plan (#1609)', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    // Set 1 offered at 200, logged at 205.
    const first = within(setRow(1));
    await user.clear(first.getByLabelText(/^Set \d+ weight in lbs$/));
    await user.type(first.getByLabelText(/^Set \d+ weight in lbs$/), '205');
    await logSet(user, 1);
    expect(mockCreateLiftRecord).toHaveBeenLastCalledWith(
      '5-3-1',
      expect.objectContaining({ setNum: 1, weight: 205, plannedWeight: 200 }),
      undefined,
      expect.any(String),
    );
    // The planned sets go first: an added set waits on them (#2885).
    await logSet(user, 2);
    await logSet(user, 3);

    await user.click(screen.getByRole('button', { name: '+ Set' }));
    await logSet(user, 4);
    expect(mockCreateLiftRecord).toHaveBeenLastCalledWith(
      '5-3-1',
      expect.not.objectContaining({ plannedWeight: expect.anything() }),
      undefined,
      expect.any(String),
    );
  });

  it('prefills an added set from what the last set logged, not what it planned', async () => {
    const user = userEvent.setup();
    render(
      <WorkoutLogger
        {...makeProps({
          lifts: [makeLift({ workingSets: sets(1).map((s) => ({ ...s, existing: record(1, 185, 8) })) })],
        })}
      />,
    );

    await user.click(screen.getByRole('button', { name: '+ Set' }));
    expect(within(setRow(2)).getByLabelText(/^Set \d+ weight in lbs$/)).toHaveValue(185);
    expect(within(setRow(2)).getByLabelText(/^Set \d+ reps$/)).toHaveValue(8);
  });

  it('keeps an added set after a reload, and needs it logged or dropped to finish', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets: sets(1) })] })} />);
    await logSet(user, 1);
    expect(screen.getByRole('button', { name: 'Finish workout' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Set' }));
    expect(screen.queryByRole('button', { name: 'Finish workout' })).not.toBeInTheDocument();
    unmount();

    // The page sees every set it knows of logged, so it sends the workout read-only.
    const done = makeLift({ workingSets: sets(1).map((s) => ({ ...s, existing: record(s.setNum) })) });
    render(<WorkoutLogger {...makeProps({ isReadOnly: true, lifts: [done] })} />);
    expect(await within(setRow(2)).findByRole('button', { name: /^Log set \d+$/ })).toBeInTheDocument();
    await user.click(within(setRow(2)).getByRole('button', { name: 'Skip set 2 today' }));
    expect(screen.getByRole('button', { name: 'Finish workout' })).toBeInTheDocument();
  });

  it('logs every set of a lift added for the day held', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ added: true, workingSets: sets(1) })] })} />);

    await logSet(user, 1);
    expect(mockCreateLiftRecord).toHaveBeenCalledWith(
      '5-3-1',
      expect.objectContaining({ setNum: 1, holdsMax: true }),
      undefined,
      expect.any(String),
    );
  });
});

describe('WorkoutLogger — Drop set (#1579)', () => {
  it('drops an unlogged planned set, which lets the workout finish and stays dropped after a reload', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<WorkoutLogger {...makeProps()} />);

    await logSet(user, 1);
    await logSet(user, 2);
    expect(screen.queryByRole('button', { name: 'Finish workout' })).not.toBeInTheDocument();

    await user.click(within(setRow(3)).getByRole('button', { name: 'Skip set 3 today' }));
    expect(within(setRow(3)).getByText('Skipped today')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Finish workout' })).toBeInTheDocument();
    // Dropping writes nothing: the set was never logged.
    expect(mockCreateLiftRecord).toHaveBeenCalledTimes(2);
    unmount();

    // The page's next render brings sets 1 and 2 as logged.
    const reloaded = makeLift({
      workingSets: sets(3).map((s) => (s.setNum < 3 ? { ...s, existing: record(s.setNum) } : s)),
    });
    render(<WorkoutLogger {...makeProps({ lifts: [reloaded] })} />);
    expect(await within(setRow(3)).findByText('Skipped today')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Finish workout' })).toBeInTheDocument();
  });

  it('brings a dropped set back with Undo', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(within(setRow(3)).getByRole('button', { name: 'Skip set 3 today' }));
    await user.click(within(setRow(3)).getByRole('button', { name: 'Undo skipping set 3' }));

    expect(within(setRow(3)).queryByText('Skipped today')).not.toBeInTheDocument();
    // Set 3 waits on sets 1 and 2 (#2885).
    await logSet(user, 1);
    await logSet(user, 2);
    await logSet(user, 3);
    expect(mockCreateLiftRecord).toHaveBeenCalledWith('5-3-1', expect.objectContaining({ setNum: 3 }), undefined, expect.any(String));
  });

  it('keeps only the dropped sets when the workout finishes, so coming back shows them dropped', async () => {
    const user = userEvent.setup();
    const lift = makeLift({ workingSets: sets(2).map((s) => (s.setNum === 1 ? { ...s, existing: record(1) } : s)) });
    const { unmount } = render(<WorkoutLogger {...makeProps({ lifts: [lift] })} />);

    await user.click(within(setRow(2)).getByRole('button', { name: 'Skip set 2 today' }));
    await user.click(screen.getByRole('button', { name: '+ Set' }));
    await user.click(within(setRow(3)).getByRole('button', { name: 'Skip set 3 today' }));
    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(readDayEdits(buildDayEditsKey('5-3-1', 1, 1))).toEqual({ added: {}, dropped: ['0:Back Squat-2', '0:Back Squat-3'] });
    unmount();

    render(<WorkoutLogger {...makeProps({ lifts: [lift] })} />);
    expect(await within(setRow(2)).findByText('Skipped today')).toBeInTheDocument();
    expect(screen.queryByText('Set 3')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Finish workout' })).toBeInTheDocument();
  });

  it('clears the day edits when nothing was dropped', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets: sets(1) })] })} />);

    await logSet(user, 1);
    await user.click(screen.getByRole('button', { name: '+ Set' }));
    await logSet(user, 2);
    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(window.localStorage.getItem(buildDayEditsKey('5-3-1', 1, 1))).toBeNull();
  });

  it('clears the capped zones’ starts (#2066)', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(buildZoneStartsKey('5-3-1', 1, 1), JSON.stringify({ A: Date.now() }));
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets: sets(1) })] })} />);

    await logSet(user, 1);
    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(window.localStorage.getItem(buildZoneStartsKey('5-3-1', 1, 1))).toBeNull();
  });
});

describe('WorkoutLogger — after a change refreshes the page (#1579)', () => {
  it("keeps a swapped-in lift's logged sets logged", async () => {
    const squat = makeLift({ workingSets: sets(3).map((s) => (s.setNum < 3 ? { ...s, existing: record(s.setNum) } : s)) });
    const { rerender } = render(<WorkoutLogger {...makeProps({ lifts: [squat] })} />);

    // A replace keeps the slot's logged sets, now under the new lift's name.
    const front = makeLift({
      lift: 'Front Squat',
      workingSets: sets(3).map((s) =>
        s.setNum < 3 ? { ...s, existing: { ...record(s.setNum), lift: 'Front Squat' } } : s,
      ),
    });
    rerender(<WorkoutLogger {...makeProps({ lifts: [front] })} />);

    expect(await within(setRow(1)).findByText('✓')).toBeInTheDocument();
    expect(within(setRow(2)).getByText('✓')).toBeInTheDocument();
    expect(within(setRow(1)).queryByRole('button', { name: /^Log set \d+$/ })).not.toBeInTheDocument();
  });

  it('stays open to logging when the refresh finds every set it knows of logged', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets: sets(1) })] })} />);
    await logSet(user, 1);
    await user.click(screen.getByRole('button', { name: '+ Set' }));

    // + Group, say: the page comes back with every set it knows of logged.
    const done = makeLift({ workingSets: sets(1).map((s) => ({ ...s, existing: record(1) })) });
    rerender(<WorkoutLogger {...makeProps({ isReadOnly: true, lifts: [done] })} />);

    expect(within(setRow(2)).getByRole('button', { name: /^Log set \d+$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ Lift' })).toBeInTheDocument();
  });

  it('never holds a planned set, even one an added set once had the number of', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets: sets(1) })] })} />);
    await user.click(screen.getByRole('button', { name: '+ Set' }));
    unmount();

    // The plan changes before the added set is logged: set 2 is now planned.
    expect(readDayEdits(buildDayEditsKey('5-3-1', 1, 1)).added['0:Back Squat']).toEqual([
      expect.objectContaining({ setNum: 2 }),
    ]);
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets: sets(2) })] })} />);
    await logSet(user, 1); // set 2 waits on set 1 (#2885)
    await logSet(user, 2);
    expect(mockCreateLiftRecord).toHaveBeenLastCalledWith(
      '5-3-1',
      expect.not.objectContaining({ holdsMax: expect.anything() }),
      undefined,
      expect.any(String),
    );
  });
});

describe('WorkoutLogger — Swap, Remove and + Lift (#1579)', () => {
  it('swaps the lift for one from the catalog, for today', async () => {
    const user = userEvent.setup();
    mockFetchLiftCatalog.mockResolvedValue(['Back Squat', 'Front Squat']);
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: 'Swap' }));
    const picker = within(screen.getByRole('region', { name: 'Swap Back Squat' }));
    await user.click(await picker.findByRole('button', { name: 'Front Squat' }));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(mockFetchLiftCatalog).toHaveBeenCalledWith('5-3-1');
    expect(mockUpsertLiftOverride).toHaveBeenCalledWith(
      '5-3-1',
      1,
      1,
      { action: 'replace', lift: 'Back Squat', replacedBy: 'Front Squat' },
      undefined,
      expect.any(String),
    );
    // The logger stays put, with the picker closed.
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Swap Back Squat' })).not.toBeInTheDocument();
  });

  it('removes the lift for today', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    // The button says the removal is for today only, in the group that names the lift (#2636).
    const actions = screen.getByRole('group', { name: 'Change Back Squat today' });
    expect(within(actions).getByRole('button', { name: 'Remove from today' })).toHaveTextContent(/^Remove from today$/);
    await user.click(within(actions).getByRole('button', { name: 'Remove from today' }));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(mockUpsertLiftOverride).toHaveBeenCalledWith(
      '5-3-1',
      1,
      1,
      { action: 'remove', lift: 'Back Squat' },
      undefined,
    );
  });

  it('swaps and removes the second occurrence of a lift the day lists twice by its occurrence (#1637)', async () => {
    const user = userEvent.setup();
    mockFetchLiftCatalog.mockResolvedValue(['Back Squat', 'Front Squat']);
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift(), makeLift({ occurrence: 1 })] })} />);
    const goToSecond = () => user.click(screen.getAllByRole('button', { name: 'Go to Back Squat' })[1] as HTMLElement);

    await goToSecond();
    await user.click(screen.getByRole('button', { name: 'Swap' }));
    const picker = within(screen.getByRole('region', { name: 'Swap Back Squat' }));
    await user.click(await picker.findByRole('button', { name: 'Front Squat' }));
    await waitFor(() =>
      expect(mockUpsertLiftOverride).toHaveBeenCalledWith(
        '5-3-1',
        1,
        1,
        { action: 'replace', lift: 'Back Squat', replacedBy: 'Front Squat', occurrence: 1 },
        undefined,
        expect.any(String),
      ),
    );

    await goToSecond();
    await user.click(screen.getByRole('button', { name: 'Remove from today' }));
    await waitFor(() =>
      expect(mockUpsertLiftOverride).toHaveBeenLastCalledWith(
        '5-3-1',
        1,
        1,
        { action: 'remove', lift: 'Back Squat', occurrence: 1 },
        undefined,
      ),
    );
  });

  it("clears a removed lift's set drafts, which Finish workout no longer reaches", async () => {
    const user = userEvent.setup();
    const draftKey = buildDraftKey('5-3-1', 1, 1, 'Back Squat', 1);
    writeDraft(draftKey, { weight: '225', reps: '5', notes: '' });
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: 'Remove from today' }));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(readDraft(draftKey)).toBeNull();
  });

  // The lift's card goes with the button that had focus (#2669).
  describe('after a lift is removed for today', () => {
    const bench = makeLift({ lift: 'Bench Press' });

    /** Removes the lift shown, from the keyboard, and reloads the page without it. */
    function removeShown(lifts: LiftData[], after: LiftData[]) {
      const user = userEvent.setup();
      const { rerender } = render(<WorkoutLogger {...makeProps({ lifts })} />);
      return {
        user,
        async remove() {
          screen.getByRole('button', { name: 'Remove from today' }).focus();
          await user.keyboard('{Enter}');
          await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
          rerender(<WorkoutLogger {...makeProps({ lifts: after })} />);
        },
      };
    }

    it('says so, and focuses the next lift’s heading', async () => {
      const { remove } = removeShown([makeLift(), bench], [bench]);
      await remove();

      expect(await screen.findByText('Removed Back Squat from today.')).toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Bench Press' })).toHaveFocus());
    });

    it('focuses the lift before’s heading when it was the last', async () => {
      const { user, remove } = removeShown([bench, makeLift()], [bench]);
      await user.click(screen.getByRole('button', { name: 'Go to Back Squat' }));
      await remove();

      expect(await screen.findByText('Removed Back Squat from today.')).toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Bench Press' })).toHaveFocus());
    });

    it('focuses + Lift when it was the day’s only lift', async () => {
      const { remove } = removeShown([makeLift()], []);
      await remove();

      expect(await screen.findByText('Removed Back Squat from today.')).toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('button', { name: '+ Lift' })).toHaveFocus());
    });
  });

  // A disabled button drops a browser's focus to the page, so it is only marked unavailable.
  it('keeps focus on Remove from today while the remove is written, and ignores a second press (#2669)', async () => {
    const user = userEvent.setup();
    let finish: (value: Awaited<ReturnType<typeof upsertLiftOverride>>) => void = () => undefined;
    mockUpsertLiftOverride.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift(), makeLift({ lift: 'Bench Press' })] })} />);

    const remove = screen.getByRole('button', { name: 'Remove from today' });
    remove.focus();
    await user.keyboard('{Enter}');

    expect(remove).toHaveFocus();
    expect(remove).toHaveAttribute('aria-disabled', 'true');
    expect(remove).not.toBeDisabled();
    await user.keyboard('{Enter}');
    expect(mockUpsertLiftOverride).toHaveBeenCalledTimes(1);
    await act(async () => finish({ action: 'remove', lift: 'Back Squat' }));
  });

  it('keeps focus on Remove from today when the remove fails (#2669)', async () => {
    const user = userEvent.setup();
    mockUpsertLiftOverride.mockRejectedValue(new Error('network'));
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift(), makeLift({ lift: 'Bench Press' })] })} />);

    screen.getByRole('button', { name: 'Remove from today' }).focus();
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to remove Back Squat. Try again.');
    expect(screen.getByRole('button', { name: 'Remove from today' })).toHaveFocus();
    expect(screen.queryByText(/^Removed /)).not.toBeInTheDocument();
  });

  it('says so when a remove fails, and logs it', async () => {
    const user = userEvent.setup();
    mockUpsertLiftOverride.mockRejectedValue(new Error('network'));
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: 'Remove from today' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to remove Back Squat. Try again.');
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(mockLogClientError).toHaveBeenCalledWith(
      'upsertLiftOverride',
      expect.any(Error),
      expect.objectContaining({ action: 'remove', lift: 'Back Squat' }),
    );
  });

  it('adds a lift from the catalog, for today', async () => {
    const user = userEvent.setup();
    mockFetchLiftCatalog.mockResolvedValue(['Back Squat', 'Face Pulls']);
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: '+ Lift' }));
    await user.click(await screen.findByRole('button', { name: 'Face Pulls' }));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(mockUpsertLiftOverride).toHaveBeenCalledWith(
      '5-3-1', 1, 1, { action: 'add', lift: 'Face Pulls' }, undefined, expect.any(String),
    );
  });

  it('says so when the catalog does not load, and logs it', async () => {
    const user = userEvent.setup();
    mockFetchLiftCatalog.mockRejectedValue(new Error('network'));
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: '+ Lift' }));

    expect(await screen.findByText("The lift list didn't load. Try again.")).toBeInTheDocument();
    expect(mockLogClientError).toHaveBeenCalledWith('fetchLiftCatalog', expect.any(Error), { program: '5-3-1' });
  });

  // #2289: the lifts the saved equipment can do come first, and the rest say what they need.
  it('lists the lifts the equipment can do first', async () => {
    const user = userEvent.setup();
    mockFetchLiftCatalog.mockResolvedValue(['Arnold Press', 'Back Squat', 'Push-up']);
    jest.mocked(fetchEquipment).mockResolvedValue({ equipment: ['barbell', 'rack'] });
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: '+ Lift' }));
    const picker = await screen.findByRole('region', { name: 'Add a lift' });
    const buttons = await within(picker).findAllByRole('button', { name: /^(Arnold Press|Back Squat|Push-up)/ });
    expect(buttons.map((button) => button.textContent)).toEqual(['Back Squat', 'Push-up', 'Arnold PressNeeds dumbbells.']);
  });

  it('lists every lift as it comes when the equipment does not load, and logs it', async () => {
    const user = userEvent.setup();
    mockFetchLiftCatalog.mockResolvedValue(['Arnold Press', 'Back Squat']);
    jest.mocked(fetchEquipment).mockRejectedValue(new Error('network'));
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: '+ Lift' }));
    const picker = await screen.findByRole('region', { name: 'Add a lift' });
    const buttons = await within(picker).findAllByRole('button', { name: /^(Arnold Press|Back Squat)$/ });
    expect(buttons.map((button) => button.textContent)).toEqual(['Arnold Press', 'Back Squat']);
    expect(mockLogClientError).toHaveBeenCalledWith('fetchEquipment', expect.any(Error), { program: '5-3-1' });
  });

  it('lists every lift after the wait when the equipment read is slow, and warns', async () => {
    jest.useFakeTimers();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      mockFetchLiftCatalog.mockResolvedValue(['Arnold Press', 'Back Squat']);
      jest.mocked(fetchEquipment).mockReturnValue(new Promise(() => undefined));
      render(<WorkoutLogger {...makeProps()} />);

      await user.click(screen.getByRole('button', { name: '+ Lift' }));
      const picker = await screen.findByRole('region', { name: 'Add a lift' });
      expect(within(picker).getByText('Loading lifts…')).toBeInTheDocument();
      await act(() => jest.advanceTimersByTimeAsync(EQUIPMENT_TIMEOUT_MS));
      const buttons = within(picker).getAllByRole('button', { name: /^(Arnold Press|Back Squat)$/ });
      expect(buttons.map((button) => button.textContent)).toEqual(['Arnold Press', 'Back Squat']);
      expect(warn).toHaveBeenCalledWith('[CatalogPicker] equipment read slow, listing every lift');
    } finally {
      warn.mockRestore();
      jest.useRealTimers();
    }
  });

  it('offers no Swap or Remove on focus work, which no override reaches', () => {
    render(
      <WorkoutLogger {...makeProps({ lifts: [makeLift({ lift: 'Curl', focus: { area: 'Arms', summary: '3 × 10' } })] })} />,
    );

    expect(screen.queryByRole('button', { name: 'Swap' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove from today' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ Set' })).toBeInTheDocument();
  });
});

describe('WorkoutLogger — + Group, a saved complex (#1579, #1744)', () => {
  const BEAR: BarbellComplexResponse = {
    id: 'cx-1',
    name: 'Bear',
    components: [{ lift: 'Deadlift', reps: 1, name: 'Deadlift' }],
    interval: null,
    trainingMax: null,
    createdAt: '2026-12-01T00:00:00.000Z',
  };

  it("adds one of the lifter's complexes for today, by its slot name", async () => {
    const user = userEvent.setup();
    mockFetchBarbellComplexes.mockResolvedValue([BEAR]);
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: '+ Group' }));
    await user.click(await screen.findByRole('button', { name: 'Bear' }));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(mockUpsertLiftOverride).toHaveBeenCalledWith(
      '5-3-1', 1, 1, { action: 'add', lift: 'complex:cx-1' }, undefined, expect.any(String),
    );
  });

  it('says where to make one when the lifter has none', async () => {
    const user = userEvent.setup();
    mockFetchBarbellComplexes.mockResolvedValue([]);
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: '+ Group' }));

    expect(await screen.findByText('You have no complexes yet. Add one in Settings → Complexes & Groups.')).toBeInTheDocument();
  });

  it('says so when adding one fails, and logs it', async () => {
    const user = userEvent.setup();
    mockFetchBarbellComplexes.mockResolvedValue([BEAR]);
    mockUpsertLiftOverride.mockRejectedValue(new Error('network'));
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: '+ Group' }));
    await user.click(await screen.findByRole('button', { name: 'Bear' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to add Bear. Try again.');
    expect(screen.getByRole('button', { name: 'Bear' })).toBeEnabled();
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(mockLogClientError).toHaveBeenCalledWith(
      'upsertLiftOverride',
      expect.any(Error),
      expect.objectContaining({ action: 'add', lift: 'complex:cx-1' }),
    );
  });

  it('sends a retried add after a failed save with the same idempotency key (#1662)', async () => {
    sessionStorage.clear();
    const user = userEvent.setup();
    mockFetchBarbellComplexes.mockResolvedValue([BEAR]);
    // The first save's response is lost; the retry succeeds.
    mockUpsertLiftOverride.mockRejectedValueOnce(new Error('network'));
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: '+ Group' }));
    await user.click(await screen.findByRole('button', { name: 'Bear' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to add Bear. Try again.');
    await user.click(screen.getByRole('button', { name: 'Bear' }));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    const keys = mockUpsertLiftOverride.mock.calls.map((call) => call[5]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toEqual(expect.any(String));
    expect(keys[1]).toBe(keys[0]);
  });

  it('says so when the complexes do not load, and logs it', async () => {
    const user = userEvent.setup();
    mockFetchBarbellComplexes.mockRejectedValue(new Error('network'));
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: '+ Group' }));

    expect(await screen.findByText("Your complexes didn't load. Try again.")).toBeInTheDocument();
    expect(mockLogClientError).toHaveBeenCalledWith('fetchBarbellComplexes', expect.any(Error), { program: '5-3-1' });
  });
});

describe('WorkoutLogger — a read-only workout (#1579)', () => {
  it('offers no changes', () => {
    render(
      <WorkoutLogger
        {...makeProps({
          isReadOnly: true,
          lifts: [makeLift({ workingSets: sets(1).map((s) => ({ ...s, existing: record(s.setNum) })) })],
        })}
      />,
    );

    for (const name of ['+ Set', 'Swap', 'Remove from today', '+ Lift', '+ Group', 'Superset with…']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });
});
