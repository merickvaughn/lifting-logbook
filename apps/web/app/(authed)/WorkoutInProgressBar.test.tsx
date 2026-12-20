import { act, render, screen, waitFor } from '@testing-library/react';
import type { TimerPhase, TimerRunState, TimerWorkoutKey } from '@lifting-logbook/core';
import { timerStorage } from '@/lib/timerSettings';
import {
  WORKOUT_IN_PROGRESS_KEY,
  readWorkoutInProgress,
  usePublishWorkoutInProgress,
  writeWorkoutInProgress,
} from '@/lib/workoutInProgress';
import type { WorkoutInProgress } from '@/lib/workoutInProgress';
import WorkoutInProgressBar, { timeLeftLabel } from './WorkoutInProgressBar';

jest.mock('next/navigation', () => ({ usePathname: () => '/history' }));
jest.mock('@/lib/timerSettings', () => ({ timerStorage: { loadRun: jest.fn() } }));

const loadRun = timerStorage.loadRun as jest.Mock;

const WORKOUT: TimerWorkoutKey = { program: '531', macrocycleNum: 3, workoutNum: 7, macrocycleId: 'mc-3' };
const NOW = 1_800_000_000_000;

const record = (over: Partial<WorkoutInProgress> = {}): WorkoutInProgress => ({
  workout: WORKOUT,
  title: 'Workout 7 · Week 2',
  href: '/macrocycle/3/workout/7/detail',
  endsAt: NOW + 80_000,
  pausedLeft: null,
  ...over,
});

const run = (over: Partial<TimerRunState> = {}) =>
  ({ idx: 1, startedAt: NOW - 10_000, pausedMs: 0, pausedAt: null, bonus: 0, workout: WORKOUT, ...over }) as TimerRunState;
const REST = { kind: 'rest', dur: 90 } as TimerPhase;

function Publisher(props: { hydrated: boolean; run: TimerRunState | null; phase: TimerPhase | null; workout?: TimerWorkoutKey }) {
  usePublishWorkoutInProgress(props, props.workout ?? WORKOUT, 'Workout 7 · Week 2');
  return null;
}

beforeEach(() => {
  window.localStorage.clear();
  loadRun.mockReset();
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('WorkoutInProgressBar (#1785)', () => {
  it('links back to the workout and shows the time left while its timer run is active', async () => {
    writeWorkoutInProgress(record());
    loadRun.mockResolvedValue(run());

    render(<WorkoutInProgressBar />);

    // Named outright, so the workout number and the time don't run together when read (#1785).
    const link = await screen.findByRole('link', { name: 'Back to Workout 7 · Week 2, 1:20 left' });
    expect(link).toHaveAttribute('href', '/macrocycle/3/workout/7/detail');
    expect(link).toHaveTextContent('1:20 left');
    expect(screen.getByRole('navigation', { name: 'Workout in progress' })).toBeInTheDocument();
    expect(loadRun).toHaveBeenCalledWith(WORKOUT);
  });

  it('is gone once the timer run ends, even with a record left behind', async () => {
    writeWorkoutInProgress(record());
    loadRun.mockResolvedValue(null);

    render(<WorkoutInProgressBar />);

    await waitFor(() => expect(loadRun).toHaveBeenCalled());
    expect(screen.queryByRole('navigation', { name: 'Workout in progress' })).not.toBeInTheDocument();
  });

  it('is gone once the workout is finished: the page deletes the record when its run ends', async () => {
    loadRun.mockResolvedValue(run());
    const { rerender } = render(
      <>
        <Publisher hydrated run={run()} phase={REST} workout={{ ...WORKOUT }} />
        <WorkoutInProgressBar />
      </>,
    );
    expect(readWorkoutInProgress()).toMatchObject({ title: 'Workout 7 · Week 2', endsAt: NOW + 80_000 });

    // Running past the last set (or ending) leaves no run on the page.
    rerender(
      <>
        <Publisher hydrated run={null} phase={null} workout={{ ...WORKOUT }} />
        <WorkoutInProgressBar />
      </>,
    );

    expect(window.localStorage.getItem(WORKOUT_IN_PROGRESS_KEY)).toBeNull();
    await waitFor(() =>
      expect(screen.queryByRole('navigation', { name: 'Workout in progress' })).not.toBeInTheDocument(),
    );
  });

  it('stays hidden on a page that shows the workout’s timer, and shows once that page goes', async () => {
    loadRun.mockResolvedValue(run());
    const page = { ...WORKOUT };
    const { rerender } = render(
      <>
        <Publisher hydrated run={run()} phase={REST} workout={page} />
        <WorkoutInProgressBar />
      </>,
    );
    await waitFor(() => expect(loadRun).toHaveBeenCalled());
    expect(screen.queryByRole('navigation', { name: 'Workout in progress' })).not.toBeInTheDocument();

    rerender(<WorkoutInProgressBar />);

    expect(await screen.findByRole('navigation', { name: 'Workout in progress' })).toBeInTheDocument();
  });

  it('hands its focus to the page it led to as it hides, and takes none otherwise (#2513)', async () => {
    writeWorkoutInProgress(record());
    loadRun.mockResolvedValue(run());
    const page = (shown: boolean) => (
      <>
        <WorkoutInProgressBar />
        <main>{shown && <Publisher hydrated run={run()} phase={REST} />}</main>
      </>
    );
    const { rerender } = render(page(false));
    (await screen.findByRole('link')).focus();
    rerender(page(true));
    await waitFor(() => expect(screen.queryByRole('link')).not.toBeInTheDocument());
    expect(screen.getByRole('main')).toHaveFocus();

    screen.getByRole('main').blur();
    rerender(page(false));
    await screen.findByRole('link');
    rerender(page(true));
    await waitFor(() => expect(screen.queryByRole('link')).not.toBeInTheDocument());
    expect(document.body).toHaveFocus();
  });

  it('writes nothing before the page has read the persisted run', () => {
    writeWorkoutInProgress(record());
    render(<Publisher hydrated={false} run={null} phase={null} />);

    expect(readWorkoutInProgress()).toEqual(record());
  });

  it('records a paused run as paused, with no end time', () => {
    render(<Publisher hydrated run={run({ pausedAt: NOW - 4_000 })} phase={REST} />);

    expect(readWorkoutInProgress()).toMatchObject({ endsAt: null, pausedLeft: 84 });
  });

  it('counts down each second', async () => {
    // Date stays the spy above, so the test sets the clock the bar reads.
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'Date'] });
    try {
      writeWorkoutInProgress(record());
      loadRun.mockResolvedValue(run());
      render(<WorkoutInProgressBar />);
      const link = await screen.findByRole('link', { name: /1:20 left/ });

      (Date.now as jest.Mock).mockReturnValue(NOW + 5_000);
      act(() => {
        jest.advanceTimersByTime(1_000);
      });

      expect(link).toHaveTextContent('1:15 left');
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('timeLeftLabel', () => {
  it('says what is left, how far over, or that the timer is paused', () => {
    expect(timeLeftLabel(record(), NOW)).toBe('1:20 left');
    expect(timeLeftLabel(record({ endsAt: NOW - 15_000 }), NOW)).toBe('+0:15 over');
    expect(timeLeftLabel(record({ endsAt: null, pausedLeft: 30 }), NOW)).toBe('Paused');
  });
});

describe('readWorkoutInProgress', () => {
  it('ignores a record whose link leaves the app', () => {
    window.localStorage.setItem(WORKOUT_IN_PROGRESS_KEY, JSON.stringify(record({ href: '//evil.example/x' })));
    expect(readWorkoutInProgress()).toBeNull();
    window.localStorage.setItem(WORKOUT_IN_PROGRESS_KEY, JSON.stringify(record({ href: 'https://evil.example' })));
    expect(readWorkoutInProgress()).toBeNull();
  });

  it('ignores a corrupted record', () => {
    window.localStorage.setItem(WORKOUT_IN_PROGRESS_KEY, '{not json');
    expect(readWorkoutInProgress()).toBeNull();
  });
});
