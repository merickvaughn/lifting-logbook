import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TimerLiftPlan } from '@lifting-logbook/core';
import WorkoutTimerProvider from '@/components/timer/WorkoutTimerProvider';
import { settleTimerStorage } from '@/lib/__tests__/support/settleTimerStorage';
import { seedSettingsWithoutLiftChange } from '@/lib/__tests__/support/seedSettingsWithoutLiftChange';
import StartTimedWorkout, { RESTART_CONFIRM } from './StartTimedWorkout';

jest.mock('@/lib/timerAlerts', () => ({
  playSound: jest.fn(),
  supportsAudioSession: jest.fn(() => false),
  buzz: jest.fn(),
  requestWakeLock: jest.fn(async () => null),
  releaseWakeLock: jest.fn(async () => undefined),
}));

const LIFTS: TimerLiftPlan[] = [
  {
    lift: 'Bench Press',
    tm: 'TM: 285 lbs',
    sets: [
      { type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' },
      { type: 'work', setLabel: 'Set 2', spec: '3 × 230 lbs' },
    ],
  },
];

/** The docked bar's phase line and countdown, which say where the session is. */
function barState() {
  const bar = screen.getByRole('button', { name: 'Expand timer' }).parentElement as HTMLElement;
  return { phase: bar.textContent?.match(/Prepare|Working set|Rest/)?.[0], time: screen.getByRole('timer').textContent };
}

beforeEach(() => {
  window.localStorage.clear();
  // These tests start at the first set's Prepare; the lift change (#3064) has its own tests.
  seedSettingsWithoutLiftChange();
});

// #2311: restarting throws away the session under way, so it asks first.
describe('StartTimedWorkout restart', () => {
  const T0 = 1_800_000_000_000;
  let now = T0;
  let clock: jest.SpyInstance;
  let confirm: jest.SpyInstance;

  beforeEach(() => {
    now = T0;
    clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
    confirm = jest.spyOn(window, 'confirm');
  });
  afterEach(() => {
    clock.mockRestore();
    confirm.mockRestore();
  });

  /** Starts a session and leaves it paused twenty seconds into the first working set. */
  async function pausedMidSet() {
    const user = userEvent.setup();
    render(
      <WorkoutTimerProvider lifts={LIFTS} program="531" macrocycleNum={1} workoutNum={1}>
        <StartTimedWorkout macrocycleNum={1} workoutNum={1} />
      </WorkoutTimerProvider>,
    );
    await settleTimerStorage();
    await user.click(screen.getByRole('button', { name: /Start timed workout/ }));
    await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
    now = T0 + 20_000;
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    return user;
  }

  it('starts without asking when no session is running', async () => {
    const user = userEvent.setup();
    render(
      <WorkoutTimerProvider lifts={LIFTS} program="531" macrocycleNum={1} workoutNum={1}>
        <StartTimedWorkout macrocycleNum={1} workoutNum={1} />
      </WorkoutTimerProvider>,
    );
    await settleTimerStorage();

    await user.click(screen.getByRole('button', { name: /Start timed workout/ }));

    expect(confirm).not.toHaveBeenCalled();
    expect(barState().phase).toBe('Prepare');
  });

  it('keeps the session as it was when the restart is cancelled', async () => {
    const user = await pausedMidSet();
    expect(barState()).toEqual({ phase: 'Working set', time: '0:40' });
    confirm.mockReturnValue(false);

    now = T0 + 30_000;
    await user.click(screen.getByRole('button', { name: /Restart timed workout/ }));

    expect(confirm).toHaveBeenCalledWith(RESTART_CONFIRM);
    expect(barState()).toEqual({ phase: 'Working set', time: '0:40' });
    expect(screen.getByRole('button', { name: 'Resume' })).toBeInTheDocument();
  });

  it('starts a new session from the first phase when the restart is confirmed', async () => {
    const user = await pausedMidSet();
    confirm.mockReturnValue(true);

    await user.click(screen.getByRole('button', { name: /Restart timed workout/ }));

    expect(confirm).toHaveBeenCalledWith(RESTART_CONFIRM);
    // The first phase is the prep before Set 1, at its full ten seconds, and running.
    expect(barState()).toEqual({ phase: 'Prepare', time: '0:10' });
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
  });
});

// #2541: the bar's controls are the rest of the page away by keyboard, so starting moves focus there.
describe('StartTimedWorkout focus', () => {
  let confirm: jest.SpyInstance;
  beforeEach(() => {
    confirm = jest.spyOn(window, 'confirm');
  });
  afterEach(() => confirm.mockRestore());

  async function renderStart() {
    const user = userEvent.setup();
    render(
      <WorkoutTimerProvider lifts={LIFTS} program="531" macrocycleNum={1} workoutNum={1}>
        <StartTimedWorkout macrocycleNum={1} workoutNum={1} />
      </WorkoutTimerProvider>,
    );
    await settleTimerStorage();
    return user;
  }

  it('moves focus to the bar’s Pause when the lifter starts the timer', async () => {
    const user = await renderStart();
    await user.click(screen.getByRole('button', { name: /Start timed workout/ }));
    expect(screen.getByRole('button', { name: 'Pause' })).toHaveFocus();
  });

  it('moves focus to Pause from the keyboard too, so one press reaches the bar', async () => {
    const user = await renderStart();
    screen.getByRole('button', { name: /Start timed workout/ }).focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Pause' })).toHaveFocus();
  });

  it('leaves focus on the button when a restart is cancelled', async () => {
    const user = await renderStart();
    await user.click(screen.getByRole('button', { name: /Start timed workout/ }));
    const restart = screen.getByRole('button', { name: /Restart timed workout/ });
    confirm.mockReturnValue(false);
    await user.click(restart);
    expect(restart).toHaveFocus();
  });
});
