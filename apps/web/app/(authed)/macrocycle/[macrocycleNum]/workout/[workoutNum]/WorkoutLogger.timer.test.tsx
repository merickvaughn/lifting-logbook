import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TIMER_STORAGE_KEY } from '@lifting-logbook/core';
import type { TimerLiftPlan } from '@lifting-logbook/core';
import type { LiftRecordResponse } from '@lifting-logbook/types';
import WorkoutTimerProvider, { START_REFUSED_EMPTY, START_REFUSED_LOGGED } from '@/components/timer/WorkoutTimerProvider';
import { settleTimerStorage } from '@/lib/__tests__/support/settleTimerStorage';
import { createLiftRecord, endWorkout, fetchLiftModificationsByLift, fetchMissingTrainingMaxes } from '@/lib/client-api';
import { closeUnfinishedNotification, showUnfinishedNotification } from '@/lib/useTimerNotification';
import { isReminderDismissed, resetFinishedHere } from '@/lib/unfinishedReminder';
import WorkoutLogger from './WorkoutLogger';
import type { LiftData, WorkoutLoggerProps } from './types';

// The timer runs in the logger (#2709): each set's ▶ starts it there, the dock shows, and a set is
// logged beside its countdown as an untimed one is. The dock itself is tested in
// components/timer/WorkoutTimerDock.test.tsx, and logging in WorkoutLogger.test.tsx.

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
}));

jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

// The reminder for an unfinished workout (#3395); the rest of the module, the timer's own
// notification, runs as it is.
jest.mock('@/lib/useTimerNotification', () => ({
  ...jest.requireActual('@/lib/useTimerNotification'),
  showUnfinishedNotification: jest.fn(() => Promise.resolve()),
  closeUnfinishedNotification: jest.fn(() => Promise.resolve()),
}));

jest.mock('@/lib/timerAlerts', () => ({
  // How long a cue sounds; a phase change reads it when the clock runs out (#3392).
  cueSeconds: jest.fn(() => 0),
  playSound: jest.fn(),
  supportsAudioSession: jest.fn(() => false),
  buzz: jest.fn(),
  requestWakeLock: jest.fn(async () => null),
  releaseWakeLock: jest.fn(async () => undefined),
}));

const mockCreateLiftRecord = jest.mocked(createLiftRecord);

const SQUAT: LiftData = {
  lift: 'Back Squat',
  isBodyweightComponent: false,
  warmUpSets: [],
  workingSets: [
    { setNum: 1, totalLoad: 200, reps: 5, amrap: false },
    { setNum: 2, totalLoad: 200, reps: 5, amrap: false },
    // A set added past the plan: the timer doesn't queue it.
    { setNum: 3, totalLoad: 200, reps: 5, amrap: false },
  ],
  progressionRule: { type: 'linear', increment: 10 },
};

const TIMER_LIFTS: TimerLiftPlan[] = [
  {
    lift: 'Back Squat',
    tm: 'TM: 250 lbs',
    sets: [
      { type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' },
      { type: 'work', setLabel: 'Set 2', spec: '5 × 200 lbs' },
    ],
  },
];

function props(overrides: Partial<WorkoutLoggerProps> = {}): WorkoutLoggerProps {
  return {
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-12-21',
    lifts: [SQUAT],
    hasBodyweightComponent: false,
    isReadOnly: false,
    initialBodyWeight: null,
    unit: 'lbs',
    ownMaxes: {},
    timerPositions: { '0:Back Squat': 0 },
    ...overrides,
  };
}

async function renderLogger({ withTimer = true, setOneLogged = false }: { withTimer?: boolean; setOneLogged?: boolean } = {}) {
  // A later set can be logged only once set 1 is (#2885).
  const lifts = setOneLogged ? [{ ...SQUAT, workingSets: SQUAT.workingSets.map((s) => (s.setNum === 1 ? { ...s, existing: record(1) } : s)) }] : [SQUAT];
  const logger = <WorkoutLogger {...props({ lifts })} />;
  const result = render(
    withTimer ?
      <WorkoutTimerProvider lifts={TIMER_LIFTS} program="5-3-1" macrocycleNum={1} workoutNum={1}>
        {logger}
      </WorkoutTimerProvider>
    : logger,
  );
  await settleTimerStorage();
  return result;
}

/** The `<li>` of set `n` of the lift on screen. */
function setRow(n: number): HTMLElement {
  const row = screen.getByText(`Set ${n}`).closest('li');
  if (!row) throw new Error(`no row for set ${n}`);
  return row;
}

function record(setNum: number, extra: Partial<LiftRecordResponse> = {}): LiftRecordResponse {
  return {
    id: `rec-${setNum}`,
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-12-21',
    lift: 'Back Squat',
    setNum,
    weight: 200,
    reps: 5,
    notes: '',
    ...extra,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({});
  jest.mocked(fetchMissingTrainingMaxes).mockResolvedValue([]);
  window.localStorage.clear();
});

describe('WorkoutLogger with the timer (#2709)', () => {
  it('offers no ▶ without the timer', async () => {
    await renderLogger({ withTimer: false });
    expect(screen.queryByRole('button', { name: /^Start timer at/ })).not.toBeInTheDocument();
  });

  it('gives each set the timer queues a ▶, and none to a set past the plan', async () => {
    await renderLogger();
    expect(within(setRow(1)).getByRole('button', { name: 'Start timer at set 1' })).toBeInTheDocument();
    expect(within(setRow(2)).getByRole('button', { name: 'Start timer at set 2' })).toBeInTheDocument();
    expect(within(setRow(3)).queryByRole('button', { name: /^Start timer at/ })).not.toBeInTheDocument();
  });

  it('starts the timer at the chosen set: the dock shows, the set is marked, and focus stays on the row', async () => {
    const user = userEvent.setup();
    await renderLogger();
    expect(screen.queryByRole('region', { name: 'Workout timer' })).not.toBeInTheDocument();

    const play = within(setRow(2)).getByRole('button', { name: 'Start timer at set 2' });
    await user.click(play);

    expect(screen.getByRole('region', { name: 'Workout timer' })).toBeInTheDocument();
    expect(setRow(2)).toHaveAttribute('aria-current', 'step');
    expect(within(setRow(2)).getByText('(the timer is on this set)')).toBeInTheDocument();
    expect(setRow(1)).not.toHaveAttribute('aria-current');
    expect(play).toHaveFocus();

    // The dock works here as on the details page: Pause, Resume, Skip and End timer.
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    await user.click(screen.getByRole('button', { name: 'Resume' }));
    await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
    await user.click(screen.getByRole('button', { name: 'Expand timer' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End timer' }));
    expect(screen.queryByRole('region', { name: 'Workout timer' })).not.toBeInTheDocument();
  });

  it('logs a set during a timed run as an untimed log does, prefilled from the plan, and keeps the timer running', async () => {
    const user = userEvent.setup();
    await renderLogger();
    await user.click(within(setRow(1)).getByRole('button', { name: 'Start timer at set 1' }));

    await user.clear(within(setRow(1)).getByLabelText('Set 1 reps'));
    await user.type(within(setRow(1)).getByLabelText('Set 1 reps'), '4');
    mockCreateLiftRecord.mockResolvedValueOnce(record(1, { reps: 4 }));
    await user.click(within(setRow(1)).getByRole('button', { name: 'Log set 1' }));

    expect(mockCreateLiftRecord).toHaveBeenCalledWith(
      '5-3-1',
      expect.objectContaining({ lift: 'Back Squat', setNum: 1, weight: 200, reps: 4 }),
      undefined,
      expect.any(String),
    );
    expect(await within(setRow(1)).findByText(/200 lbs × 4/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Workout timer' })).toBeInTheDocument();
  });

  it('starts the set’s rest when the set the timer is on is logged (the owner’s decision)', async () => {
    const user = userEvent.setup();
    await renderLogger();
    await user.click(within(setRow(1)).getByRole('button', { name: 'Start timer at set 1' }));
    const dock = screen.getByRole('region', { name: 'Workout timer' });
    expect(within(dock).queryByText(/^Rest/)).not.toBeInTheDocument();

    mockCreateLiftRecord.mockResolvedValueOnce(record(1));
    await user.click(within(setRow(1)).getByRole('button', { name: 'Log set 1' }));
    await within(setRow(1)).findByText(/200 lbs × 5/);

    expect(within(dock).getByText(/^Rest/)).toBeInTheDocument();
    // During a set's rest the timer is on the set it leads to.
    expect(setRow(2)).toHaveAttribute('aria-current', 'step');
  });

  // The scroll padding keeps the row clear of the dock and the bottom strip; the browser applies it.
  it('brings the next set into view only when the timer moves onto it (#2732)', async () => {
    const scrolled: Element[] = [];
    const scrollIntoView = jest.fn(function (this: Element) {
      scrolled.push(this);
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    try {
      const user = userEvent.setup();
      const { unmount } = await renderLogger();
      await user.click(within(setRow(1)).getByRole('button', { name: 'Start timer at set 1' }));
      scrolled.length = 0;
      scrollIntoView.mockClear();

      mockCreateLiftRecord.mockResolvedValueOnce(record(1));
      await user.click(within(setRow(1)).getByRole('button', { name: 'Log set 1' }));
      await within(setRow(1)).findByText(/200 lbs × 5/);
      expect(scrolled).toEqual([setRow(2)]);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });

      // The rest ending and set 2 starting keep the timer on set 2: nothing pulls the page back.
      await user.click(screen.getByRole('button', { name: 'Skip rest' }));
      expect(setRow(2)).toHaveAttribute('aria-current', 'step');
      expect(scrolled).toEqual([setRow(2)]);

      // Coming back to the page with the timer already running doesn't scroll either.
      unmount();
      scrolled.length = 0;
      await renderLogger();
      expect(setRow(2)).toHaveAttribute('aria-current', 'step');
      expect(scrolled).toEqual([]);
    } finally {
      delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  // spec: rule-329
  // #3065, the owner's choice: restarting a set moves only the timer; what was logged stays logged.
  it('keeps a logged set logged when Restart goes back to it, and the timer marks it again', async () => {
    const user = userEvent.setup();
    await renderLogger();
    await user.click(within(setRow(1)).getByRole('button', { name: 'Start timer at set 1' }));
    mockCreateLiftRecord.mockResolvedValueOnce(record(1));
    await user.click(within(setRow(1)).getByRole('button', { name: 'Log set 1' }));
    await within(setRow(1)).findByText(/200 lbs × 5/);
    expect(setRow(2)).toHaveAttribute('aria-current', 'step');

    await user.click(screen.getByRole('button', { name: 'Expand timer' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restart Set 1' }));

    expect(setRow(1)).toHaveAttribute('aria-current', 'step');
    expect(within(setRow(1)).getByText(/200 lbs × 5/)).toBeInTheDocument();
    expect(mockCreateLiftRecord).toHaveBeenCalledTimes(1);
  });

  it('leaves the timer where it is when another set is logged', async () => {
    const user = userEvent.setup();
    await renderLogger();
    // Set 1 is the one set that can be logged while the timer is on another (#2885).
    await user.click(within(setRow(2)).getByRole('button', { name: 'Start timer at set 2' }));

    mockCreateLiftRecord.mockResolvedValueOnce(record(1));
    await user.click(within(setRow(1)).getByRole('button', { name: 'Log set 1' }));
    await within(setRow(1)).findByText(/200 lbs × 5/);

    expect(within(screen.getByRole('region', { name: 'Workout timer' })).queryByText(/^Rest/)).not.toBeInTheDocument();
    expect(setRow(2)).toHaveAttribute('aria-current', 'step');
  });

  it('times a lift done work/rest from its note, at its first round', async () => {
    const user = userEvent.setup();
    const rounds = [1, 2].map((setNum) => ({ setNum, totalLoad: 65, reps: 10, amrap: false }));
    render(
      <WorkoutTimerProvider
        lifts={[{ lift: 'Thruster', sets: rounds.map((r) => ({ type: 'work' as const, setLabel: `Round ${r.setNum}`, spec: '10 × 65 lbs' })) }]}
        program="5-3-1"
        macrocycleNum={1}
        workoutNum={1}
      >
        <WorkoutLogger
          {...props({
            lifts: [
              {
                lift: 'Thruster',
                isBodyweightComponent: false,
                warmUpSets: [],
                workingSets: rounds,
                groupTiming: { kind: 'workrest', workSeconds: 20, restSeconds: 10, rounds: 2 },
              },
            ],
            timerPositions: { '0:Thruster': 0 },
          })}
        />
      </WorkoutTimerProvider>,
    );
    await settleTimerStorage();
    expect(screen.queryByRole('link', { name: 'Time the rounds' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '▶ Time the rounds' }));

    expect(screen.getByRole('region', { name: 'Workout timer' })).toBeInTheDocument();
    expect(setRow(1)).toHaveAttribute('aria-current', 'step');
  });

  it('times a group done work/rest from its card, at its first lift’s first round', async () => {
    const user = userEvent.setup();
    const timing = { kind: 'workrest' as const, workSeconds: 20, restSeconds: 10, rounds: 1 };
    const round = [{ setNum: 1, totalLoad: 95, reps: 10, amrap: false }];
    const member = (lift: string) => ({ lift, isBodyweightComponent: false, warmUpSets: [], workingSets: round, group: 'A', groupTiming: timing });
    const plan = (lift: string) => ({ lift, group: 'A', sets: [{ type: 'work' as const, setLabel: 'Round 1', spec: '10 × 95 lbs' }] });
    render(
      <WorkoutTimerProvider lifts={[plan('Bench Press'), plan('Barbell Row')]} program="5-3-1" macrocycleNum={1} workoutNum={1}>
        <WorkoutLogger
          {...props({
            lifts: [member('Bench Press'), member('Barbell Row')],
            timerPositions: { '0:Bench Press': 0, '0:Barbell Row': 1 },
          })}
        />
      </WorkoutTimerProvider>,
    );
    await settleTimerStorage();

    await user.click(screen.getByRole('button', { name: '▶ Time the rounds' }));

    expect(screen.getByRole('region', { name: 'Workout timer' })).toBeInTheDocument();
    const current = document.querySelectorAll('li[aria-current="step"]');
    expect(current).toHaveLength(1);
    expect(current[0]).toContainElement(screen.getByRole('button', { name: 'Start timer at Bench Press set 1' }));
  });

  it('logs a set with a drop during a timed run', async () => {
    const user = userEvent.setup();
    await renderLogger({ setOneLogged: true });
    await user.click(within(setRow(2)).getByRole('button', { name: 'Start timer at set 2' }));

    const stages = within(screen.getByRole('group', { name: 'Set 2 stages' }));
    await user.click(stages.getByRole('button', { name: /^Add a drop to set \d+$/ }));
    await user.type(stages.getByLabelText(/^Set \d+ drop 1 reps$/), '6');
    mockCreateLiftRecord.mockResolvedValueOnce(record(2, { setStyle: 'drop', stages: [{ weight: 190, reps: 6 }] }));
    await user.click(within(setRow(2)).getByRole('button', { name: /^Log set \d+$/ }));

    expect(mockCreateLiftRecord).toHaveBeenCalledWith(
      '5-3-1',
      expect.objectContaining({ setNum: 2, weight: 200, reps: 5, setStyle: 'drop', stages: [{ weight: 190, reps: 6 }] }),
      undefined,
      expect.any(String),
    );
    expect(await within(setRow(2)).findByText(/200 lbs × 5, then 190 lbs × 6/)).toBeInTheDocument();
    // Set 2 is the last set the timer queues, so logging it finishes the timed workout, as a Skip
    // past it does.
    expect(screen.queryByRole('region', { name: 'Workout timer' })).not.toBeInTheDocument();
    expect(screen.getByText('Every timed set is done')).toBeInTheDocument();
  });
});

// spec: requirement-331
// The owner's choice (#3392): when a set's own time runs out, or End set ends it, its reps field
// takes the focus, ready for the count.
describe('WorkoutLogger: a set’s reps are due when its time ends (#3392)', () => {
  /** Starts the timer at set 1 and skips its prep, so the timer is on set 1's own time. */
  async function onSetOne(user: ReturnType<typeof userEvent.setup>) {
    await user.click(within(setRow(1)).getByRole('button', { name: 'Start timer at set 1' }));
    await user.click(screen.getByRole('button', { name: /^(Skip prep|Skip activation)$/ }));
    expect(screen.getByRole('button', { name: 'End set' })).toBeInTheDocument();
  }

  it('focuses the set’s reps field, its text selected, when End set ends it', async () => {
    const user = userEvent.setup();
    await renderLogger();
    await onSetOne(user);
    // A number field has no selection range to read in jsdom, so the call itself is checked.
    const select = jest.spyOn(HTMLInputElement.prototype, 'select');

    await user.click(screen.getByRole('button', { name: 'End set' }));

    const reps = within(setRow(1)).getByLabelText('Set 1 reps');
    expect(reps).toHaveFocus();
    expect(select.mock.contexts).toContain(reps);
    select.mockRestore();
  });

  it('focuses it when the set’s time runs out by itself', async () => {
    jest.useFakeTimers();
    try {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      await renderLogger();
      await onSetOne(user);

      await act(async () => {
        jest.advanceTimersByTime(65_000);
      });

      expect(within(setRow(1)).getByLabelText('Set 1 reps')).toHaveFocus();
    } finally {
      jest.useRealTimers();
    }
  });

  it('leaves focus where the lifter is typing', async () => {
    const user = userEvent.setup();
    await renderLogger();
    await onSetOne(user);
    const notes = within(setRow(2)).getByPlaceholderText('Notes (optional)');
    notes.focus();

    act(() => screen.getByRole('button', { name: 'End set' }).click());

    expect(notes).toHaveFocus();
  });

  it('moves nothing when the lifter’s Log ends the set, and not when a set is started', async () => {
    const user = userEvent.setup();
    await renderLogger();
    await onSetOne(user);
    expect(within(setRow(1)).getByLabelText('Set 1 reps')).not.toHaveFocus();
    const focus = jest.spyOn(HTMLInputElement.prototype, 'focus');

    mockCreateLiftRecord.mockResolvedValueOnce(record(1));
    await user.click(within(setRow(1)).getByRole('button', { name: 'Log set 1' }));
    await within(setRow(1)).findByText(/200 lbs × 5/);

    expect(focus.mock.contexts.filter((field) => (field as HTMLElement).hasAttribute('data-reps'))).toEqual([]);
    focus.mockRestore();
    expect(within(setRow(2)).getByLabelText('Set 2 reps')).not.toHaveFocus();
    expect(within(setRow(1)).getByRole('button', { name: 'Edit set 1' })).toHaveFocus();
  });

  it('moves nothing behind the open timer sheet, and focuses the reps once it closes', async () => {
    const user = userEvent.setup();
    await renderLogger();
    await onSetOne(user);
    await user.click(screen.getByRole('button', { name: 'Expand timer' }));
    const sheet = within(screen.getByRole('dialog'));
    const reps = within(setRow(1)).getByLabelText('Set 1 reps');
    // The sheet holds the focus, so the check is that the field behind it never took it.
    const focus = jest.spyOn(HTMLInputElement.prototype, 'focus');

    await user.click(sheet.getByRole('button', { name: 'End set' }));

    expect(focus.mock.contexts).not.toContain(reps);
    expect(reps).not.toHaveFocus();
    focus.mockRestore();

    // Back on the workout, the set's reps are still due (#3392 usability test).
    await user.click(sheet.getByRole('button', { name: /Back to workout/ }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(setRow(1)).getByLabelText('Set 1 reps')).toHaveFocus();
  });

  it('drops reps held behind the sheet when the timer goes back to that set', async () => {
    const user = userEvent.setup();
    await renderLogger();
    await onSetOne(user);
    await user.click(screen.getByRole('button', { name: 'Expand timer' }));
    const sheet = within(screen.getByRole('dialog'));
    await user.click(sheet.getByRole('button', { name: 'End set' }));

    await user.click(sheet.getByRole('button', { name: 'Restart Set 1' }));
    await user.click(sheet.getByRole('button', { name: /Back to workout/ }));

    expect(within(setRow(1)).getByLabelText('Set 1 reps')).not.toHaveFocus();
  });

  it('leaves the focus alone when the logger comes back while a set’s reps are due', async () => {
    const user = userEvent.setup();
    const { rerender } = await renderLogger();
    await onSetOne(user);
    await user.click(screen.getByRole('button', { name: 'End set' }));
    expect(within(setRow(1)).getByLabelText('Set 1 reps')).toHaveFocus();
    act(() => (document.activeElement as HTMLElement).blur());

    // The lifter goes to another lift and back: the rows mount again under the same timer.
    rerender(
      <WorkoutTimerProvider lifts={TIMER_LIFTS} program="5-3-1" macrocycleNum={1} workoutNum={1}>
        <WorkoutLogger key="again" {...props()} />
      </WorkoutTimerProvider>,
    );

    expect(within(setRow(1)).getByLabelText('Set 1 reps')).not.toHaveFocus();
  });
});

// The logger and the timer page are one workout screen (#3067).
describe('WorkoutLogger as the one workout screen (#3067)', () => {
  it('offers Start timed workout until the timer runs, then leaves the sets the room', async () => {
    const user = userEvent.setup();
    await renderLogger();
    const start = screen.getByRole('button', { name: /^▶ Start timed workout$/ });
    expect(screen.getByText(/Timed plan: 2 sets/)).toBeInTheDocument();
    expect(screen.getByText(/lock your phone mid-rest and it keeps counting/)).toBeInTheDocument();

    await user.click(start);
    expect(screen.getByRole('region', { name: 'Workout timer' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Start timed workout$/ })).not.toBeInTheDocument();
    // The set the timer is on can be logged without leaving the screen.
    expect(within(setRow(1)).getByRole('button', { name: /^Log set 1$/ })).toBeInTheDocument();
  });

  it('opens the timer settings over the logger', async () => {
    const user = userEvent.setup();
    await renderLogger();
    await user.click(screen.getByRole('button', { name: 'Timer settings' }));
    const sheet = screen.getByRole('dialog', { name: 'Workout timer' });
    expect(within(sheet).getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true');
  });

  it('offers no timed start without the timer', async () => {
    await renderLogger({ withTimer: false });
    expect(screen.queryByRole('button', { name: /Start timed workout$/ })).not.toBeInTheDocument();
  });

  it('names each lift on its navigation button, not only in its accessible name', async () => {
    await renderLogger();
    expect(screen.getByRole('button', { name: 'Go to Back Squat' })).toHaveTextContent('Back Squat');
  });

  describe('a link’s ask in the address', () => {
    afterEach(() => window.history.replaceState(null, '', '/'));
    const nextTask = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

    it('starts the timer once, and leaves the address', async () => {
      window.history.replaceState(null, '', '/macrocycle/1/workout/1?timer=start');
      await renderLogger();
      expect(screen.getByRole('region', { name: 'Workout timer' })).toBeInTheDocument();
      await nextTask();
      expect(window.location.search).toBe('');
    });

    it('keeps a run already going rather than starting it again', async () => {
      const user = userEvent.setup();
      const first = await renderLogger();
      await user.click(within(setRow(2)).getByRole('button', { name: 'Start timer at set 2' }));
      const going = window.localStorage.getItem(TIMER_STORAGE_KEY);
      expect(going).not.toBeNull();
      first.unmount();

      window.history.replaceState(null, '', '/macrocycle/1/workout/1?timer=start');
      await renderLogger();
      await nextTask();
      expect(window.localStorage.getItem(TIMER_STORAGE_KEY)).toBe(going);
    });

    it('says why it didn’t start a workout whose sets are all logged', async () => {
      window.history.replaceState(null, '', '/macrocycle/1/workout/1?timer=start');
      render(
        <WorkoutTimerProvider lifts={TIMER_LIFTS} program="5-3-1" macrocycleNum={1} workoutNum={1} startable={false}>
          <p>logger</p>
        </WorkoutTimerProvider>,
      );
      await settleTimerStorage();
      expect(screen.getByRole('status')).toHaveTextContent(START_REFUSED_LOGGED);
      expect(screen.queryByRole('region', { name: 'Workout timer' })).not.toBeInTheDocument();
    });

    it('says why it didn’t start a workout with nothing to time', async () => {
      window.history.replaceState(null, '', '/macrocycle/1/workout/1?timer=start');
      render(
        <WorkoutTimerProvider lifts={[]} program="5-3-1" macrocycleNum={1} workoutNum={1}>
          <p>logger</p>
        </WorkoutTimerProvider>,
      );
      await settleTimerStorage();
      expect(screen.getByRole('status')).toHaveTextContent(START_REFUSED_EMPTY);
    });
  });

  it('hands focus to Expand timer when the sheet closes on a run it started from Timer settings', async () => {
    const user = userEvent.setup();
    await renderLogger();
    await user.click(screen.getByRole('button', { name: 'Timer settings' }));
    const sheet = screen.getByRole('dialog', { name: 'Workout timer' });
    await user.click(within(sheet).getByRole('tab', { name: 'Timer' }));
    await user.click(within(sheet).getByRole('button', { name: 'Start' }));
    await user.click(within(sheet).getByRole('button', { name: '⌄ Back to workout' }));
    expect(screen.queryByRole('dialog', { name: 'Workout timer' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Expand timer' })).toHaveFocus();
  });

  it('names the activation the timer counts down before the first set', async () => {
    const lifts = [{ ...SQUAT, activation: 'Banded walk' }];
    render(
      <WorkoutTimerProvider lifts={TIMER_LIFTS} program="5-3-1" macrocycleNum={1} workoutNum={1}>
        <WorkoutLogger {...props({ lifts })} />
      </WorkoutTimerProvider>,
    );
    await settleTimerStorage();
    expect(screen.getByText('Banded walk').closest('p')).toHaveTextContent('Activation: Banded walk');
  });
});

// spec: requirement-333
describe('WorkoutLogger: when the timed run ends, finish now or later (#3394)', () => {
  const QUESTION = 'Finish the workout now, or later?';
  /** Squat with only the two sets the timer queues, set 1 logged. */
  const TWO_SETS: LiftData = {
    ...SQUAT,
    workingSets: SQUAT.workingSets.filter((s) => s.setNum < 3).map((s) => (s.setNum === 1 ? { ...s, existing: record(1) } : s)),
  };
  let confirmSpy: jest.SpyInstance<boolean, [message?: string]>;
  beforeEach(() => {
    confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
  });
  afterEach(() => confirmSpy.mockRestore());

  async function renderWith(lifts: LiftData[], extra: Partial<WorkoutLoggerProps> = {}) {
    render(
      <WorkoutTimerProvider lifts={TIMER_LIFTS} program="5-3-1" macrocycleNum={1} workoutNum={1}>
        <WorkoutLogger {...props({ lifts, ...extra })} />
      </WorkoutTimerProvider>,
    );
    await settleTimerStorage();
  }

  /** Starts the timer at `set` and skips its prep, so the timer is on that set's own time. */
  async function onSet(user: ReturnType<typeof userEvent.setup>, set: number) {
    await user.click(within(setRow(set)).getByRole('button', { name: `Start timer at set ${set}` }));
    await user.click(screen.getByRole('button', { name: /^(Skip prep|Skip activation)$/ }));
    expect(screen.getByRole('button', { name: 'End set' })).toBeInTheDocument();
  }

  it('asks when End timer is tapped on the bar, focusing Later while sets are left; Later leaves the workout open', async () => {
    const user = userEvent.setup();
    await renderLogger({ setOneLogged: true });
    await onSet(user, 2);

    await user.click(screen.getByRole('button', { name: 'End timer' }));

    const dialog = screen.getByRole('dialog', { name: QUESTION });
    expect(dialog).toHaveAccessibleDescription('The timer has ended. 2 sets are still unlogged. Later keeps the workout open to log them.');
    expect(within(dialog).getByRole('button', { name: 'Later' })).toHaveFocus();
    expect(screen.queryByRole('region', { name: 'Workout timer' })).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Later' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // End timer has left the page, so focus lands on the first set left to log.
    expect(within(setRow(2)).getByLabelText('Set 2 weight in lbs')).toHaveFocus();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(endWorkout).not.toHaveBeenCalled();
    expect(within(setRow(2)).getByRole('button', { name: 'Log set 2' })).toBeInTheDocument();
  });

  it('goes through End workout’s question with sets unlogged, and ends the workout on yes', async () => {
    const user = userEvent.setup();
    await renderLogger({ setOneLogged: true });
    await onSet(user, 2);
    await user.click(screen.getByRole('button', { name: 'End timer' }));

    await user.click(screen.getByRole('button', { name: 'Finish now' }));

    expect(confirmSpy).toHaveBeenCalledWith(
      'End the workout with 2 sets unlogged? They stay unlogged, and you can still log them here later.',
    );
    expect(endWorkout).toHaveBeenCalledWith('5-3-1', 1, 1, undefined);
  });

  it('closes on Escape as Later does', async () => {
    const user = userEvent.setup();
    await renderLogger({ setOneLogged: true });
    await onSet(user, 2);
    await user.click(screen.getByRole('button', { name: 'End timer' }));

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(setRow(2)).getByLabelText('Set 2 weight in lbs')).toHaveFocus();
    expect(endWorkout).not.toHaveBeenCalled();
  });

  it('finishes with no further question once every set is logged: the last Log ended the run', async () => {
    const user = userEvent.setup();
    await renderWith([TWO_SETS]);
    await onSet(user, 2);

    mockCreateLiftRecord.mockResolvedValueOnce(record(2));
    await user.click(within(setRow(2)).getByRole('button', { name: 'Log set 2' }));

    const dialog = await screen.findByRole('dialog', { name: QUESTION });
    expect(dialog).toHaveAccessibleDescription('The timer has ended. Every set is logged. Later keeps the workout open.');
    expect(within(dialog).getByRole('button', { name: 'Finish now' })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: 'Finish now' }));

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(endWorkout).toHaveBeenCalled();
  });

  it('asks, after a run that runs out, once a complex round is saved too', async () => {
    jest.useFakeTimers();
    try {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      mockCreateLiftRecord.mockImplementation(async (_program, body) => ({ ...record(body.setNum), ...body, id: `c-${body.setNum}` }) as LiftRecordResponse);
      await renderWith([TWO_SETS], {
        complexes: [
          {
            complex: {
              found: true,
              name: 'Bear',
              components: [
                { lift: 'Deadlift', reps: 1, name: 'Deadlift' },
                { lift: 'Front Squat', reps: 2, name: 'Front Squat' },
              ],
              limitingLift: 'Deadlift',
              missing: [],
            },
            tm: 150,
            workWeights: [135],
            ordinal: 0,
            logged: [],
            timerAvailable: false,
          },
        ],
      });
      await onSet(user, 2);
      await act(async () => {
        jest.advanceTimersByTime(65_000);
      });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /^Go to Bear/ }));
      await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
      await user.click(screen.getByRole('button', { name: 'Save Bear rounds' }));

      expect(await screen.findByRole('dialog', { name: QUESTION })).toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it('hands focus to the overview’s title on Later when the last set’s Log opened the overview', async () => {
    const user = userEvent.setup();
    await renderWith([TWO_SETS]);
    await onSet(user, 2);
    mockCreateLiftRecord.mockResolvedValueOnce(record(2));
    await user.click(within(setRow(2)).getByRole('button', { name: 'Log set 2' }));

    await user.click(within(await screen.findByRole('dialog', { name: QUESTION })).getByRole('button', { name: 'Later' }));

    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  it('waits, when the run runs out on the last set’s time, until that set is logged', async () => {
    jest.useFakeTimers();
    try {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      await renderWith([TWO_SETS]);
      await onSet(user, 2);

      await act(async () => {
        jest.advanceTimersByTime(65_000);
      });

      // The set's reps are due (#3392), and nothing covers them.
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(within(setRow(2)).getByLabelText('Set 2 reps')).toHaveFocus();

      mockCreateLiftRecord.mockResolvedValueOnce(record(2));
      await user.click(within(setRow(2)).getByRole('button', { name: 'Log set 2' }));

      expect(await screen.findByRole('dialog', { name: QUESTION })).toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it('asks behind the open sheet only once it closes', async () => {
    const user = userEvent.setup();
    await renderLogger({ setOneLogged: true });
    await onSet(user, 2);
    await user.click(screen.getByRole('button', { name: 'Expand timer' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Workout timer' }));

    await user.click(sheet.getByRole('button', { name: 'End timer' }));
    expect(screen.queryByRole('dialog', { name: QUESTION })).not.toBeInTheDocument();

    await user.click(sheet.getByRole('button', { name: /Back to workout/ }));
    expect(screen.getByRole('dialog', { name: QUESTION })).toBeInTheDocument();
  });

  describe('away from the page, the tab’s notification says the workout isn’t finished (#3395)', () => {
    afterEach(() => jest.restoreAllMocks());

    it('shows it when the run ends with sets left and the window isn’t focused', async () => {
      const user = userEvent.setup();
      await renderLogger({ setOneLogged: true });
      await onSet(user, 2);
      jest.spyOn(document, 'hasFocus').mockReturnValue(false);

      await user.click(screen.getByRole('button', { name: 'End timer' }));

      expect(showUnfinishedNotification).toHaveBeenCalledWith({
        title: "Workout 1 isn't finished.",
        body: '2 sets are left to log. Tap to go back to it.',
        url: window.location.pathname,
      });
    });

    it('shows it when the run ended away behind the open sheet, though the page is in front by the time it closes', async () => {
      const user = userEvent.setup();
      await renderLogger({ setOneLogged: true });
      await onSet(user, 2);
      await user.click(screen.getByRole('button', { name: 'Expand timer' }));
      const sheet = within(screen.getByRole('dialog', { name: 'Workout timer' }));
      const focus = jest.spyOn(document, 'hasFocus').mockReturnValue(false);
      await user.click(sheet.getByRole('button', { name: 'End timer' }));
      expect(showUnfinishedNotification).not.toHaveBeenCalled();

      focus.mockReturnValue(true);
      await user.click(sheet.getByRole('button', { name: /Back to workout/ }));

      expect(showUnfinishedNotification).toHaveBeenCalledTimes(1);
    });

    it('shows nothing in front, where the question asks', async () => {
      const user = userEvent.setup();
      await renderLogger({ setOneLogged: true });
      await onSet(user, 2);
      jest.spyOn(document, 'hasFocus').mockReturnValue(true);
      await user.click(screen.getByRole('button', { name: 'End timer' }));
      expect(screen.getByRole('dialog', { name: QUESTION })).toBeInTheDocument();
      expect(showUnfinishedNotification).not.toHaveBeenCalled();
    });

    it('shows nothing with the reminders switched off', async () => {
      localStorage.setItem(
        TIMER_STORAGE_KEY,
        JSON.stringify({ settings: { reminders: { on: false, morning: '08:00', evening: '19:00' } } }),
      );
      const user = userEvent.setup();
      await renderLogger({ setOneLogged: true });
      await onSet(user, 2);
      jest.spyOn(document, 'hasFocus').mockReturnValue(false);
      await user.click(screen.getByRole('button', { name: 'End timer' }));
      expect(showUnfinishedNotification).not.toHaveBeenCalled();
    });

    const WORKOUT = { program: '5-3-1', macrocycleNum: 1, workoutNum: 1 };

    it('closes it, and hides the banner here, once the workout’s end is saved', async () => {
      resetFinishedHere();
      const user = userEvent.setup();
      await renderLogger({ setOneLogged: true });
      await onSet(user, 2);
      await user.click(screen.getByRole('button', { name: 'End timer' }));
      await user.click(screen.getByRole('button', { name: 'Finish now' }));
      await waitFor(() => expect(closeUnfinishedNotification).toHaveBeenCalledWith(window.location.pathname));
      expect(isReminderDismissed(WORKOUT)).toBe(true);
    });

    it('leaves both when the end fails to save, since the workout is still unfinished', async () => {
      resetFinishedHere();
      jest.mocked(endWorkout).mockRejectedValueOnce(new Error('offline'));
      const user = userEvent.setup();
      await renderLogger({ setOneLogged: true });
      await onSet(user, 2);
      await user.click(screen.getByRole('button', { name: 'End timer' }));
      await user.click(screen.getByRole('button', { name: 'Finish now' }));
      await waitFor(() => expect(endWorkout).toHaveBeenCalled());
      await act(async () => {
        await Promise.resolve();
      });
      expect(closeUnfinishedNotification).not.toHaveBeenCalled();
      expect(isReminderDismissed(WORKOUT)).toBe(false);
    });
  });

  it('doesn’t ask with nothing logged', async () => {
    const user = userEvent.setup();
    await renderLogger();
    await onSet(user, 1);
    await user.click(screen.getByRole('button', { name: 'End timer' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('doesn’t ask on a workout opened fully logged, where a run carried over is ended', async () => {
    const user = userEvent.setup();
    const { unmount } = await renderLogger();
    await onSet(user, 1);
    // The run is kept for the workout, so it is still going when the page opens again.
    unmount();

    const logged = { ...TWO_SETS, workingSets: TWO_SETS.workingSets.map((s) => ({ ...s, existing: record(s.setNum) })) };
    await renderWith([logged], { isReadOnly: true });
    await user.click(screen.getByRole('button', { name: 'End timer' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
