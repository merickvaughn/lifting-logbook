import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TimerLiftPlan } from '@lifting-logbook/core';
import { playSound, supportsAudioSession } from '@/lib/timerAlerts';
import { speak, supportsSpeech } from '@/lib/timerSpeech';
import { TIMER_STORAGE_KEY } from '@lifting-logbook/core';
import { readWorkoutInProgress } from '@/lib/workoutInProgress';
import { timerStorage } from '@/lib/timerSettings';
import { settleTimerStorage } from '@/lib/__tests__/support/settleTimerStorage';
import { toTimerLiftPlans } from '@lifting-logbook/view-models/timer';
import { setAuthTokenGetter } from '@/lib/client-api';
import { useEffect, useRef } from 'react';
import WorkoutTimerProvider, { useTimerRowState } from './WorkoutTimerProvider';
import { seedSettingsWithoutLiftChange, settingsWithoutLiftChange } from '@/lib/__tests__/support/seedSettingsWithoutLiftChange';

// The dock repeats the run's controls under the sheet; these tests read the sheet alone.
jest.mock('./WorkoutTimerDock', () => ({ __esModule: true, default: () => null }));

jest.mock('@/lib/timerAlerts', () => ({
  playSound: jest.fn(),
  supportsAudioSession: jest.fn(() => false),
  buzz: jest.fn(),
  requestWakeLock: jest.fn(async () => null),
  releaseWakeLock: jest.fn(async () => undefined),
  cueSeconds: jest.fn(() => 0),
}));

// The voice (#2712): jsdom has none, so the panel's choices are tested against a browser that has one.
jest.mock('@/lib/timerSpeech', () => ({
  supportsSpeech: jest.fn(() => true),
  onVoicesChanged: jest.fn(() => () => undefined),
  willSpeak: jest.fn(() => false),
  speak: jest.fn(() => false),
  cancelSpeech: jest.fn(),
  // Two of Edge's voices; Automatic picks the male one (#3396).
  timerVoices: jest.fn(() => [
    { id: 'aria', name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US' },
    { id: 'guy', name: 'Microsoft Guy Online (Natural) - English (United States)', lang: 'en-US' },
  ]),
  timerVoice: jest.fn(() => ({ voiceURI: 'guy', name: 'Microsoft Guy Online (Natural) - English (United States)' })),
}));

const LIFTS: TimerLiftPlan[] = [
  {
    lift: 'Bench Press',
    tm: 'TM: 285 lbs',
    sets: [
      { type: 'warmup', setLabel: 'Warm-up 1', spec: '5 × 135 lbs' },
      { type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' },
    ],
  },
];

/** Opens the sheet on its countdown, as the dock's Expand timer does. */
function OpenCountdown() {
  const timer = useTimerRowState();
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !timer) return;
    opened.current = true;
    timer.openTimer();
  }, [timer]);
  return null;
}

/**
 * The workout screen's timer with its sheet open (#3067): on the countdown, or on Settings when the
 * address asks, as the old timer page's Settings links now do.
 */
function Sheet({ lifts = LIFTS }: { lifts?: TimerLiftPlan[] }) {
  return (
    <WorkoutTimerProvider lifts={lifts} program="531" macrocycleNum={1} workoutNum={2} title="Workout 2 · Week 3">
      {!window.location.search.includes('timer=') && <OpenCountdown />}
    </WorkoutTimerProvider>
  );
}

/** The open sheet's `scrollTo`, which jsdom lacks, as a mock. */
function sheetScrollTo(): jest.Mock {
  const scrollTo = jest.fn();
  Object.defineProperty(screen.getByRole('dialog'), 'scrollTo', { value: scrollTo, configurable: true });
  return scrollTo;
}

/** Says the open sheet is scrolled `top` pixels down. */
function sheetScrolledTo(top: number): void {
  Object.defineProperty(screen.getByRole('dialog'), 'scrollTop', { value: top, configurable: true });
}

/** Renders, then settles the timer's async read of storage after mount, inside `act`. */
async function renderView(lifts: TimerLiftPlan[] = LIFTS, query = '') {
  window.history.replaceState(null, '', `/?${query === 'tab=settings' ? 'timer=settings' : query}`);
  const rendered = render(<Sheet lifts={lifts} />);
  await settleTimerStorage();
  return rendered;
}

beforeEach(() => {
  window.localStorage.clear();
  // Setup time off: these tests pin the queue's shape for other behaviour (#3064).
  seedSettingsWithoutLiftChange();
  // A signed-out session, registered as ClerkApiInitializer does, so timer-settings saves don't wait for it (#708).
  setAuthTokenGetter(async () => null);
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('WorkoutTimerSheet', () => {
  it('opens on the Timer tab, ready but not running', async () => {
    await renderView();

    expect(screen.getByRole('tab', { name: 'Timer' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Ready')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
  });

  it('opens on the Settings tab when the address asks for it (#2399, #3067)', async () => {
    await renderView(LIFTS, 'tab=settings');

    expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { name: 'Timer settings' })).toBeVisible();
  });

  // The server renders default settings, so showing them before the saved ones load would be wrong.
  it('shows no durations until the saved ones have loaded (#2399)', async () => {
    window.history.replaceState(null, '', '/?timer=settings');
    render(<Sheet />);
    expect(screen.queryByRole('textbox', { name: 'Between working sets' })).not.toBeInTheDocument();
    await settleTimerStorage();
    expect(screen.getByRole('textbox', { name: 'Between working sets' })).toBeInTheDocument();
  });

  it('opens nothing for an ask it does not know, and takes it out of the address', async () => {
    await renderView(LIFTS, 'timer=other');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(window.location.search).toBe(''));
  });

  // The ask is read once: a reload or the in-progress bar's link back must not repeat it (#3067).
  it('takes the ask out of the address, keeping the rest of it', async () => {
    await renderView(LIFTS, 'lift=Squat&timer=settings');
    expect(screen.getByRole('dialog', { name: 'Workout timer' })).toBeInTheDocument();
    await waitFor(() => expect(window.location.search).toBe('?lift=Squat'));
  });

  describe('a link that starts the timed workout (#3067)', () => {
    it('starts the run from its first phase once the saved run is read', async () => {
      await renderView(LIFTS, 'timer=start');
      const stored = JSON.parse(window.localStorage.getItem(TIMER_STORAGE_KEY) ?? '{}');
      expect(stored.run?.idx).toBe(0);
      // Taken out a task later, after the router's own mount (#3067).
      await waitFor(() => expect(window.location.search).toBe(''));
      // The in-progress bar's link back leaves the start out.
      expect(readWorkoutInProgress()?.href).toBe('/');
    });

    it('keeps a run already under way rather than restarting it', async () => {
      const user = userEvent.setup();
      const { unmount } = await renderView();
      await user.click(screen.getByRole('button', { name: 'Start' }));
      await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
      const before = JSON.parse(window.localStorage.getItem(TIMER_STORAGE_KEY) ?? '{}').run?.idx;
      expect(before).toBeGreaterThan(0);
      unmount();
      await renderView(LIFTS, 'timer=start');
      expect(JSON.parse(window.localStorage.getItem(TIMER_STORAGE_KEY) ?? '{}').run?.idx).toBe(before);
    });
  });

  it('closes with Back to workout', async () => {
    const user = userEvent.setup();
    await renderView();
    await user.click(screen.getByRole('button', { name: '⌄ Back to workout' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  describe('the Settings tab during a run (#2496)', () => {
    const liveLine = () => screen.queryByRole('button', { name: /^Back to the timer/ });

    it('shows no run line when no run is active', async () => {
      await renderView(LIFTS, 'tab=settings');
      expect(liveLine()).not.toBeInTheDocument();
    });

    it('shows the current phase and its time left, and goes back to the Timer tab', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('button', { name: 'Start' }));
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      const line = screen.getByRole('button', { name: /^Back to the timer/ });
      expect(line).toHaveTextContent('Prepare · Bench Press');
      expect(line).toHaveTextContent(/\d+:\d\d left/);

      await user.click(line);
      expect(screen.getByRole('tab', { name: 'Timer' })).toHaveAttribute('aria-selected', 'true');
    });

    // Arriving by a "Timer settings" link, the Timer tab has no saved place. The line sits low on
    // the page, so going back must open the Timer tab at its top, not at the same depth.
    it('goes back to the top of the Timer tab, at the countdown', async () => {
      const user = userEvent.setup();
      const { unmount } = await renderView();
      await user.click(screen.getByRole('button', { name: 'Start' }));
      unmount();
      await renderView(LIFTS, 'tab=settings');

      // The sheet is what scrolls (#3067).
      const scrollTo = sheetScrollTo();
      sheetScrolledTo(900);
      await user.click(screen.getByRole('button', { name: /^Back to the timer/ }));
      expect(screen.getByRole('tab', { name: 'Timer' })).toHaveAttribute('aria-selected', 'true');
      expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
    });

    it('says Paused while the run is paused', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('button', { name: 'Start' }));
      await user.click(screen.getByRole('button', { name: 'Pause' }));
      await user.click(screen.getByRole('tab', { name: 'Settings' }));
      expect(liveLine()).toHaveTextContent(/Paused/);
    });
  });

  it('asks what happens when a rest ends, and saves the answer (#2497)', async () => {
    const user = userEvent.setup();
    await renderView(LIFTS, 'tab=settings');
    const choice = screen.getByRole('radiogroup', { name: 'When a rest ends' });
    // On by default: the rest keeps counting.
    expect(within(choice).getByRole('radio', { name: 'Keep counting' })).toBeChecked();

    await user.click(within(choice).getByRole('radio', { name: 'Start the next set' }));
    expect(within(choice).getByRole('radio', { name: 'Start the next set' })).toBeChecked();
    expect((await timerStorage.loadSettings()).behavior.countUp).toBe(false);
  });

  // The bar's Auto next set (#2886) is this workout's, so the saved choice says when it differs.
  it('says when this workout follows Auto next set rather than the saved choice (#2886)', async () => {
    window.localStorage.setItem(
      'll.timer.restEnd.v1',
      JSON.stringify({ workout: { program: '531', macrocycleNum: 1, workoutNum: 2 }, countUp: false }),
    );
    await renderView(LIFTS, 'tab=settings');
    const choice = screen.getByRole('radiogroup', { name: 'When a rest ends' });
    expect(within(choice).getByRole('radio', { name: 'Keep counting' })).toBeChecked();
    const row = screen.getByRole('group', { name: 'When a rest ends' });
    expect(row).toHaveAccessibleDescription(
      /This workout: Start the next set, from Auto next set on the timer bar/,
    );
  });

  it('says nothing more when this workout follows the saved choice (#2886)', async () => {
    await renderView(LIFTS, 'tab=settings');
    expect(screen.getByRole('group', { name: 'When a rest ends' })).not.toHaveAccessibleDescription(/This workout/);
  });

  it('says beside the workout rests that deload and accessory rests are set separately (#2497)', async () => {
    await renderView(LIFTS, 'tab=settings');
    const note = screen.getByText(/Deload weeks and accessory lifts set their own working-set and rest times/);
    expect(note).toBeVisible();
    // What a switched-off rule does, which a lifter otherwise has to flip the switch to learn.
    expect(note).toHaveTextContent(/with a switch off, its lifts use the times here/);
    // The switch says it too, where the deload times are (usability round 2 on #2630).
    expect(
      screen.getByRole('group', {
        name: 'Deload week',
        description: /While on, every lift uses the times below; while off, they aren’t used/,
      }),
    ).toBeInTheDocument();
  });

  it('stops the + button at the longest duration it can keep', async () => {
    const user = userEvent.setup();
    await renderView(LIFTS, 'tab=settings');
    const rest = screen.getByRole('textbox', { name: 'Between working sets' });
    await user.clear(rest);
    await user.type(rest, '60:00{Enter}');
    await user.click(screen.getByRole('button', { name: 'Increase Between working sets' }));
    expect(rest).toHaveValue('60:00');
  });

  // Start before a stored run has loaded would replace it.
  it('is not ready to start until it knows whether a workout is running', async () => {
    const user = userEvent.setup();
    const { unmount } = await renderView();
    await user.click(screen.getByRole('button', { name: 'Start' }));
    unmount();
    render(<Sheet />);
    expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
    expect(screen.queryByText('Tap start to begin')).not.toBeInTheDocument();
    await settleTimerStorage();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled();
  });

  it('summarises the timed plan before starting', async () => {
    await renderView();
    // 2 sets: prep 10 + warm-up 30 + rest 90 + prep 10 + work 60 = 200s.
    expect(screen.getByText(/2 timed sets · 3:20 estimated/)).toBeInTheDocument();
  });

  it('starts, pauses and resumes', async () => {
    const user = userEvent.setup();
    await renderView();

    await user.click(screen.getByRole('button', { name: 'Start' }));
    expect(screen.getByText(/Before workout set 1 of 2/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Pause' }));
    expect(screen.getByText(/^Paused ·/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Resume' }));
    expect(screen.queryByText(/^Paused ·/)).not.toBeInTheDocument();
  });

  it('while paused, skips and stays paused, or skips and starts (#2397)', async () => {
    const user = userEvent.setup();
    await renderView();
    await user.click(screen.getByRole('button', { name: 'Start' }));
    expect(screen.queryByRole('button', { name: /, stay paused$/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Pause' }));

    const before = screen.getByText(/^Paused ·/).textContent;
    await user.click(screen.getByRole('button', { name: /, stay paused$/ }));
    // A new phase, still paused.
    expect(screen.getByText(/^Paused ·/).textContent).not.toBe(before);

    await user.click(screen.getByRole('button', { name: / and start$/ }));
    expect(screen.queryByText(/^Paused ·/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
  });

  describe('rough edges (#1882)', () => {
    it('says during a rest which set is done and what to load next, without the lift just finished', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('button', { name: 'Start' }));

      // Prepare, then the warm-up, then its rest.
      await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
      await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));

      // The set the rest follows, by name (#2731), and no lift after it, which read as that lift's count.
      expect(screen.getByText('After Bench Press Warm-up 1')).toBeInTheDocument();
      expect(screen.getByText('Up next: Bench Press · Set 1 · 5 × 200 lbs')).toBeInTheDocument();
      // The lift line under the dial (the queue's rows name each lift too) and its max are empty.
      expect(screen.queryByText('Bench Press', { selector: 'p' })).not.toBeInTheDocument();
      expect(screen.queryByText('TM: 285 lbs', { selector: 'p' })).not.toBeInTheDocument();
    });

    it('returns to where Settings was scrolled when coming back to it', async () => {
      const user = userEvent.setup();
      await renderView();
      const scrollTo = sheetScrollTo();

      await user.click(screen.getByRole('tab', { name: 'Settings' }));
      sheetScrolledTo(640);
      await user.click(screen.getByRole('tab', { name: 'Timer' }));
      sheetScrolledTo(0);
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      expect(scrollTo).toHaveBeenLastCalledWith(0, 640);
    });

    // #2030: a switch's state in words, a message on each save, and the duration format.
    it('says beside each switch whether it is on, in words', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('tab', { name: 'Settings' }));
      const row = screen.getByRole('group', { name: 'Keep screen awake' });
      const toggle = within(row).getByRole('switch', { name: 'Keep screen awake' });
      const before = toggle.getAttribute('aria-checked') === 'true' ? 'On' : 'Off';
      expect(within(row).getByText(before)).toBeInTheDocument();

      await user.click(toggle);
      expect(within(row).getByText(before === 'On' ? 'Off' : 'On')).toBeInTheDocument();
    });

    const savedMessage = (container: HTMLElement) =>
      [...container.querySelectorAll('[aria-live="polite"]')].map((el) => el.textContent).find((text) => text?.includes('saved'));

    it('says which setting was saved and to what, through a polite live region (#2188)', async () => {
      const user = userEvent.setup();
      const { container } = await renderView(LIFTS, 'tab=settings');
      expect(savedMessage(container)).toBeUndefined();

      // A trailing full stop makes every second save a new message.
      await user.click(screen.getByRole('switch', { name: 'Keep screen awake' }));
      expect(savedMessage(container)).toMatch(/^Keep screen awake: (on|off), saved$/);
      await user.click(screen.getByRole('radio', { name: 'Start the next set' }));
      expect(savedMessage(container)).toBe('When a rest ends: Start the next set, saved.');

      await user.click(screen.getByRole('button', { name: 'Increase Between working sets' }));
      expect(savedMessage(container)).toBe('Between working sets: 4:15, saved');
      await user.click(screen.getByRole('button', { name: 'Increase Working set (Deload)' }));
      expect(savedMessage(container)).toMatch(/^Working set \(Deload\): \d+:\d\d, saved\.$/);
      await user.click(screen.getByRole('radio', { name: 'Vibrate' }));
      expect(savedMessage(container)).toBe('Alert: Vibrate, saved');
      await user.selectOptions(screen.getByRole('combobox', { name: 'Rest end sound' }), 'Chime');
      expect(savedMessage(container)).toBe('Rest end sound: Chime, saved.');
    });

    // A change to the running rest's length applies to it at once, so the message says so (#2633).
    describe('during a rest', () => {
      async function pausedInRest() {
        const user = userEvent.setup();
        const rendered = await renderView();
        await user.click(screen.getByRole('button', { name: 'Start' }));
        // Prepare, then the warm-up, then its rest ("Between warm-ups", 1:30).
        await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
        await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
        await user.click(screen.getByRole('button', { name: 'Pause' }));
        await user.click(screen.getByRole('tab', { name: 'Settings' }));
        return { user, container: rendered.container };
      }

      it('says what is left of the rest in progress when its length changes', async () => {
        const { user, container } = await pausedInRest();
        await user.click(screen.getByRole('button', { name: 'Decrease Between warm-ups' }));
        expect(savedMessage(container)).toBe('Between warm-ups: 1:15, saved. Rest in progress now ends in 1:15');
      });

      it('says by how much the rest in progress is over when the change leaves it no time', async () => {
        const { user, container } = await pausedInRest();
        const field = screen.getByRole('textbox', { name: 'Between warm-ups' });
        await user.clear(field);
        await user.type(field, '0{Enter}');
        expect(savedMessage(container)).toBe('Between warm-ups: 0:00, saved. Rest in progress is now over by 0:00');
      });

      it('adds nothing when the change leaves the rest in progress as it was', async () => {
        const { user, container } = await pausedInRest();
        await user.click(screen.getByRole('button', { name: 'Increase Between working sets' }));
        expect(savedMessage(container)).toBe('Between working sets: 4:15, saved');
      });
    });

    it('announces the same change made twice in a row as two messages (#2188)', async () => {
      const user = userEvent.setup();
      const { container } = await renderView(LIFTS, 'tab=settings');
      const field = screen.getByRole('textbox', { name: 'Between working sets' });

      await user.clear(field);
      await user.type(field, '2:30{Enter}');
      expect(savedMessage(container)).toBe('Between working sets: 2:30, saved');
      await user.clear(field);
      await user.type(field, '2:30{Enter}');
      expect(savedMessage(container)).toBe('Between working sets: 2:30, saved.');
    });

    // Leaving a field used to save it, so tabbing through a lift's fields overrode every one.
    it('saves nothing when a duration field is left as it was', async () => {
      const user = userEvent.setup();
      const { container } = await renderView(LIFTS, 'tab=settings');
      await user.click(screen.getByRole('button', { name: /^Bench Press/ }));

      await user.click(screen.getByRole('textbox', { name: 'Working set (Bench Press)' }));
      await user.tab();

      expect(savedMessage(container)).toBeUndefined();
      expect(screen.getByRole('button', { name: /^Bench Press/ })).toHaveTextContent(/No overrides/);
    });

    it('describes a duration field as minutes and seconds', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('tab', { name: 'Settings' }));
      expect(screen.getAllByRole('group', { name: 'Working set' })[0]).toHaveAccessibleDescription(
        /Minutes and seconds, as m:ss$/,
      );
      expect(screen.getAllByRole('textbox', { name: 'Working set' })[0]).toHaveAccessibleDescription(
        'Minutes and seconds, as m:ss',
      );
    });

    it('says the preset rows change every lift, and links to the one-lift rows', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      expect(screen.getByText(/apply to every lift in every workout\. To change one lift, use/)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Per-lift overrides' })).toHaveAttribute(
        'href',
        '#per-lift-overrides',
      );
      expect(screen.getByRole('heading', { name: 'Per-lift overrides' })).toHaveAttribute(
        'id',
        'per-lift-overrides',
      );
    });
  });

  describe('one name per phase, and the end (#1921)', () => {
    it('badges each queue row with the name the dial and the docked bar use', async () => {
      await renderView();
      const rows = within(screen.getByRole('list')).getAllByRole('listitem');
      expect(rows.map((row) => row.firstElementChild?.firstElementChild?.textContent)).toEqual([
        'Prepare',
        'Warm-up set',
        'Rest',
        'Prepare',
        'Working set',
      ]);
    });

    it('says every timed set is done after skipping past the last, until the next start', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('button', { name: 'Start' }));
      const running = window.localStorage.getItem(TIMER_STORAGE_KEY);
      for (let i = 0; i < 5; i++) await user.click(screen.getByRole('button', { name: /^(Skip|End set)/ }));

      expect(screen.getByText('Done')).toBeInTheDocument();
      expect(within(screen.getByRole('tabpanel')).getByText('Every timed set is done')).toBeInTheDocument();
      // No countdown or lift to come, since none is (#2146).
      expect(screen.getByRole('timer')).toHaveTextContent('0:00');
      expect(screen.queryByText('TM: 285 lbs')).not.toBeInTheDocument();
      // It says the timer recorded nothing, and goes back to the sets to log (#1977, #2146, #3067).
      expect(screen.getByText('Timing a set doesn’t record it.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Log your sets' })).toBeInTheDocument();

      // Another tab starts the workout again: this one shows that run, not the finished screen.
      const finishedBlob = window.localStorage.getItem(TIMER_STORAGE_KEY);
      window.localStorage.setItem(TIMER_STORAGE_KEY, running ?? '');
      window.dispatchEvent(new StorageEvent('storage', { key: TIMER_STORAGE_KEY }));
      expect(await screen.findByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Log your sets' })).not.toBeInTheDocument();
      window.localStorage.setItem(TIMER_STORAGE_KEY, finishedBlob ?? '');
      window.dispatchEvent(new StorageEvent('storage', { key: TIMER_STORAGE_KEY }));

      await user.click(await screen.findByRole('button', { name: /^Start/ }));
      expect(screen.queryByRole('button', { name: 'Log your sets' })).not.toBeInTheDocument();
      expect(screen.queryByText('Done')).not.toBeInTheDocument();
    });

    it('closes on Log your sets, back to the sets', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('button', { name: 'Start' }));
      for (let i = 0; i < 5; i++) await user.click(screen.getByRole('button', { name: /^(Skip|End set)/ }));
      await user.click(screen.getByRole('button', { name: 'Log your sets' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('ends the session with End timer', async () => {
    const user = userEvent.setup();
    await renderView();

    await user.click(screen.getByRole('button', { name: 'Start' }));
    await user.click(screen.getByRole('button', { name: 'End timer' }));

    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
    expect(screen.getByText('Ready')).toBeInTheDocument();
  });

  // #2187: restarting the current countdown, for example after an interruption.
  it('resets the running set to its full length, and a reload shows it', async () => {
    const T0 = 1_800_000_000_000;
    let now = T0;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const user = userEvent.setup();
      const { unmount } = await renderView();
      await user.click(screen.getByRole('button', { name: 'Start' }));
      await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
      // A warm-up set is half a minute by default; ten seconds of it pass.
      now = T0 + 10_000;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
      expect(screen.getByRole('timer')).toHaveTextContent('0:20');

      await user.click(screen.getByRole('button', { name: 'Reset countdown' }));
      expect(screen.getByRole('timer')).toHaveTextContent('0:30');
      expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled();

      await settleTimerStorage();
      unmount();
      await renderView();
      expect(screen.getByRole('timer')).toHaveTextContent('0:30');
    } finally {
      clock.mockRestore();
    }
  });

  it('disables the run controls while idle', async () => {
    await renderView();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '+30s' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reset countdown' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Restart this set' })).toBeDisabled();
  });

  // spec: rule-329
  // #3065: Restart this set goes back to the set's first phase; before a lift's first set begins,
  // on its activation, there is no set to restart.
  it('restarts the running set from its prep, and not on an activation', async () => {
    const user = userEvent.setup();
    await renderView(LIFTS.map((lift) => ({ ...lift, activation: 'Band Pull-Apart' })));
    await user.click(screen.getByRole('button', { name: 'Start' }));
    expect(screen.getByRole('button', { name: 'Restart this set' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: /^Skip activation/ }));
    await user.click(screen.getByRole('button', { name: /^Skip prep/ }));
    expect(screen.getByRole('button', { name: /^End set/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Restart Warm-up 1' }));
    expect(screen.getByRole('button', { name: /^Skip prep/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled();
  });

  it('lists the session queue with a row per phase', async () => {
    await renderView();
    const queue = screen.getByRole('list');
    // 2 sets x 3 phases, minus the trailing rest.
    expect(within(queue).getAllByRole('listitem')).toHaveLength(5);
  });

  it('names a superset and its rounds in the queue, and gives a round its rest (#1876)', async () => {
    const work = (spec: string) => [1, 2].map((n) => ({ type: 'work' as const, setLabel: `Set ${n}`, spec }));
    await renderView([
      { lift: 'Bench Press', group: 'A', sets: work('5 × 200 lbs') },
      { lift: 'Deadlift', group: 'A', sets: work('5 × 300 lbs') },
    ]);
    const rows = within(screen.getByRole('list'))
      .getAllByRole('listitem')
      .map((row) => row.textContent);
    expect(rows.find((text) => text?.startsWith('Working setDeadlift'))).toContain('Superset A · Round 1 of 2');
    const rests = rows.filter((text) => text?.startsWith('Rest'));
    // The round's rest names the round's lifts, so it says it covers both (#1886).
    expect(rests[0]).toContain('Superset A (Bench Press + Deadlift) · Round 1 of 2');
  });

  describe('the time between lifts in a group (#1886)', () => {
    const work = (spec: string) => [1, 2].map((n) => ({ type: 'work' as const, setLabel: `Set ${n}`, spec }));
    const superset: TimerLiftPlan[] = [
      { lift: 'Bench Press', group: 'A', sets: work('5 × 200 lbs') },
      { lift: 'Deadlift', group: 'A', sets: work('5 × 300 lbs') },
    ];

    it('is set under Settings, starts at none, and adds a step between the lifts of each round', async () => {
      const user = userEvent.setup();
      await renderView(superset);
      const queueText = () =>
        within(screen.getByRole('list'))
          .getAllByRole('listitem')
          .map((row) => row.textContent ?? '');
      const gaps = () => queueText().filter((text) => text.includes('Bench Press → Deadlift'));
      expect(gaps()).toEqual([]);

      await user.click(screen.getByRole('tab', { name: 'Settings' }));
      const gap = screen.getByRole('textbox', { name: 'Between lifts' });
      expect(gap).toHaveValue('0:00');
      await user.clear(gap);
      await user.type(gap, '0:20');
      await user.tab();
      await user.click(screen.getByRole('tab', { name: 'Timer' }));

      // One per round, between Bench Press and Deadlift, timed as set; none after Deadlift. Badged
      // "Between lifts", as the setting and the dial call it (#1921).
      expect(gaps()).toEqual([
        'Between liftsBench Press → Deadlift0:20',
        'Between liftsBench Press → Deadlift0:20',
      ]);
    });

    it('says, where a grouped lift’s rest is set, that the round uses the longest rest', async () => {
      const user = userEvent.setup();
      await renderView([...superset, { lift: 'Curl', sets: work('10 × 40 lbs') }]);
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      await user.click(screen.getByRole('button', { name: /Bench Press/ }));
      expect(
        screen.getByText(
          'Bench Press is in a superset or circuit: its round rests for the longest “Between working sets” rest among the round’s lifts, so shortening this one alone may change nothing.',
        ),
      ).toBeVisible();
      await user.click(screen.getByRole('button', { name: /Curl/ }));
      expect(screen.queryByText(/Curl is in a superset/)).not.toBeInTheDocument();
    });
  });

  it('exposes the countdown as a timer, not a chatty live region', async () => {
    await renderView();
    // role="timer" carries an implicit aria-live="off", so the 200ms updates are
    // not announced; phase transitions get their own polite region instead.
    expect(screen.getByRole('timer')).toBeInTheDocument();
  });

  it('handles a workout with nothing to time', async () => {
    await renderView([]);
    expect(screen.getByText(/No timed sets/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
  });

  describe('the Settings tab', () => {
    it('switches panels', async () => {
      const user = userEvent.setup();
      await renderView();

      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      expect(screen.getByRole('heading', { name: 'Timer settings' })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Standard' })).toBeChecked();
    });

    it('shows one override row for a repeated lift, even when its first occurrence has no sets', async () => {
      // Overrides are keyed by name, so the two occurrences share a row — and
      // the empty first occurrence (no training max yet) must not shadow the
      // timed second one out of the list entirely.
      const user = userEvent.setup();
      const [bench] = LIFTS;
      if (!bench) throw new Error('LIFTS fixture must hold a lift');
      await renderView([{ ...bench, sets: [] }, bench]);

      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      expect(screen.getAllByRole('button', { name: /Bench Press/ })).toHaveLength(1);
    });

    it('moves between the Timer and Settings tabs, and the presets, with the arrow keys (#2261, #2631)', async () => {
      const user = userEvent.setup();
      await renderView();
      screen.getByRole('tab', { name: 'Timer' }).focus();
      await user.keyboard('{ArrowRight}');
      expect(screen.getByRole('tab', { name: 'Settings' })).toHaveFocus();
      expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true');

      const standard = screen.getByRole('radio', { name: 'Standard' });
      expect(standard).toHaveAttribute('tabindex', '0');
      standard.focus();
      await user.keyboard('{ArrowRight}');
      expect(standard).toHaveAttribute('aria-checked', 'false');
      expect(document.activeElement).toHaveAttribute('aria-checked', 'true');
      expect(document.activeElement).toHaveAttribute('tabindex', '0');

      screen.getByRole('tab', { name: 'Settings' }).focus();
      await user.keyboard('{ArrowLeft}');
      expect(screen.getByRole('tab', { name: 'Timer' })).toHaveAttribute('aria-selected', 'true');
    });

    it('changes the preset and reflects it in the plan estimate', async () => {
      const user = userEvent.setup();
      await renderView();

      await user.click(screen.getByRole('tab', { name: 'Settings' }));
      await user.click(screen.getByRole('radio', { name: 'Heavy day' }));
      await user.click(screen.getByRole('tab', { name: 'Timer' }));

      // Heavy day lengthens prep (15) and working rest, so the estimate grows.
      expect(screen.queryByText(/3:20 estimated/)).not.toBeInTheDocument();
    });

    it('edits a duration through the stepper', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      const before = screen.getByRole('textbox', { name: 'Working set' }) as HTMLInputElement;
      expect(before.value).toBe('1:00');

      await user.click(screen.getByRole('button', { name: 'Increase Working set' }));
      expect((screen.getByRole('textbox', { name: 'Working set' }) as HTMLInputElement).value).toBe('1:05');
    });

    it('gives same-labelled durations distinct accessible names', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      // "Working set" appears under the preset AND under the deload defaults. Both
      // must be individually addressable, or a screen-reader user cannot tell which
      // one they are editing.
      expect(screen.getByRole('textbox', { name: 'Working set' })).toBeInTheDocument();
      expect(screen.getByLabelText('Working set (Deload)')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Bench Press/ }));
      expect(screen.getByLabelText('Working set (Bench Press)')).toBeInTheDocument();
    });

    it('keeps the previous value when a typed duration is unparseable', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      const input = screen.getByRole('textbox', { name: 'Working set' });
      await user.clear(input);
      await user.type(input, 'abc');
      await user.tab();

      expect((screen.getByRole('textbox', { name: 'Working set' }) as HTMLInputElement).value).toBe('1:00');
    });

    describe('sounds (#1584)', () => {
      /** The persisted behavior, read straight from storage once pending saves have landed. */
      async function storedBehavior() {
        // Saves are async (the storage port) and run in order, so a load queued
        // behind them resolves after the last one has written.
        await act(async () => {
          await timerStorage.loadSettings();
        });
        const raw = window.localStorage.getItem(TIMER_STORAGE_KEY);
        return JSON.parse(raw ?? '{}').settings?.behavior;
      }

      // Reset here, not at the end of a test, so a failing assertion can't leave the
      // music row on for every later test in the file.
      afterEach(() => {
        jest.mocked(supportsAudioSession).mockReturnValue(false);
      });

      it('saves a phase’s end sound, countdown and the volume', async () => {
        const user = userEvent.setup();
        await renderView();
        await user.click(screen.getByRole('tab', { name: 'Settings' }));

        await user.selectOptions(screen.getByRole('combobox', { name: 'Rest end sound' }), 'chime');
        await user.click(screen.getByRole('button', { name: 'Decrease Set countdown' }));
        fireEvent.change(screen.getByRole('slider', { name: 'Volume' }), { target: { value: '35' } });

        const behavior = await storedBehavior();
        expect(behavior.sounds.rest.end).toBe('chime');
        expect(behavior.sounds.set.countdown).toBe(2);
        expect(behavior.volume).toBe(35);
        // Editing one phase leaves the others alone.
        expect(behavior.sounds.prep).toEqual({ end: 'bell', tick: 'tick', countdown: 3 });
      });

      it('previews a sound even when alerts are set to Silent', async () => {
        const user = userEvent.setup();
        await renderView();
        await user.click(screen.getByRole('tab', { name: 'Settings' }));
        await user.click(screen.getByRole('radio', { name: 'Silent' }));

        await user.click(screen.getByRole('button', { name: 'Preview Rest end sound' }));

        expect(jest.mocked(playSound)).toHaveBeenLastCalledWith(
          'bell',
          expect.objectContaining({ alert: 'Beep', volume: 100 }),
        );
      });

      describe('the voice (#2712)', () => {
        afterEach(() => {
          jest.mocked(supportsSpeech).mockReturnValue(true);
        });

        it('says the phase aloud by default, saying what’s next and keeping the beep', async () => {
          const user = userEvent.setup();
          await renderView();
          await user.click(screen.getByRole('tab', { name: 'Settings' }));

          const voice = screen.getByRole('region', { name: 'Voice' });
          expect(within(voice).getByRole('switch', { name: 'Say the phase aloud' })).toBeChecked();
          expect(within(voice).getByRole('radio', { name: 'Phase and what’s next' })).toBeChecked();
          expect(within(voice).getByRole('switch', { name: 'Keep the beep' })).toBeChecked();
          expect(screen.getByRole('slider', { name: 'Volume' })).toHaveValue('100');
        });

        it('saves what to say and whether the beep stays', async () => {
          const user = userEvent.setup();
          await renderView();
          await user.click(screen.getByRole('tab', { name: 'Settings' }));
          const voice = screen.getByRole('region', { name: 'Voice' });

          await user.click(within(voice).getByRole('radio', { name: 'Phase name' }));
          await user.click(within(voice).getByRole('switch', { name: 'Keep the beep' }));

          const behavior = await storedBehavior();
          expect(behavior).toMatchObject({ speak: true, speech: 'name', keepBeep: false });
        });

        it('hides the voice’s choices while it is off, and saves that', async () => {
          const user = userEvent.setup();
          await renderView();
          await user.click(screen.getByRole('tab', { name: 'Settings' }));
          const voice = screen.getByRole('region', { name: 'Voice' });

          await user.click(within(voice).getByRole('switch', { name: 'Say the phase aloud' }));

          expect(within(voice).queryByRole('radiogroup', { name: 'What to say' })).toBeNull();
          expect(within(voice).queryByRole('switch', { name: 'Keep the beep' })).toBeNull();
          expect((await storedBehavior()).speak).toBe(false);
        });

        it('says where the browser has no voice, and offers no choices it can’t keep', async () => {
          jest.mocked(supportsSpeech).mockReturnValue(false);
          const user = userEvent.setup();
          await renderView();
          await user.click(screen.getByRole('tab', { name: 'Settings' }));
          const voice = screen.getByRole('region', { name: 'Voice' });

          expect(
            within(voice).getByText('This browser has no voice to speak with, so the timer beeps instead'),
          ).toBeInTheDocument();
          expect(within(voice).queryByRole('radiogroup', { name: 'What to say' })).toBeNull();
          // The switch doesn't read On beside a sentence saying it can't (usability test, #2712).
          const toggle = within(voice).getByRole('switch', { name: 'Say the phase aloud' });
          expect(toggle).not.toBeChecked();
          expect(toggle).toBeDisabled();
          expect(within(voice).getByText('Unavailable')).toBeInTheDocument();
        });

        it('says a sample at the chosen volume on Preview, in the chosen words', async () => {
          const user = userEvent.setup();
          await renderView();
          await user.click(screen.getByRole('tab', { name: 'Settings' }));
          const voice = screen.getByRole('region', { name: 'Voice' });
          jest.mocked(speak).mockClear();

          await user.click(within(voice).getByRole('button', { name: 'Preview voice' }));
          await user.click(within(voice).getByRole('radio', { name: 'Phase name' }));
          await user.click(within(voice).getByRole('button', { name: 'Preview voice' }));

          expect(jest.mocked(speak).mock.calls.map(([text, behavior]) => [text, behavior.volume])).toEqual([
            ['Get ready: Squat, Set 1', 100],
            ['Get ready', 100],
          ]);
        });

        // spec: requirement-337
        it('offers the browser’s voices, Automatic naming the male voice it picks, and saves the choice (#3396)', async () => {
          const user = userEvent.setup();
          await renderView();
          await user.click(screen.getByRole('tab', { name: 'Settings' }));
          const voice = screen.getByRole('region', { name: 'Voice' });
          const picker = within(voice).getByRole('combobox', { name: 'Voice' });

          expect(picker).toHaveDisplayValue('Automatic (Microsoft Guy Online (Natural) - English (United States))');
          expect(within(picker).getAllByRole('option')).toHaveLength(3);

          await user.selectOptions(picker, 'aria');
          expect((await storedBehavior()).voice).toEqual({ web: 'aria', phone: '' });
          jest.mocked(speak).mockClear();
          await user.click(within(voice).getByRole('button', { name: 'Preview voice' }));
          expect(jest.mocked(speak).mock.calls[0]?.[1].voice.web).toBe('aria');
        });

        // The switch stays On under Vibrate or Silent, so the hint says why nothing is heard (#3396).
        it('says the voice is silent while the Alert setting mutes it', async () => {
          const user = userEvent.setup();
          await renderView();
          await user.click(screen.getByRole('tab', { name: 'Settings' }));
          const voice = screen.getByRole('region', { name: 'Voice' });
          const silent = 'Silent for now: Alert must be Both or Beep, with the volume above 0';
          expect(within(voice).queryByText(silent)).toBeNull();
          const alert = screen.getByRole('group', { name: 'Alert', description: 'Fires at the end of every phase' });
          await user.click(within(alert).getByRole('radio', { name: 'Silent' }));
          expect(within(voice).getByText(silent)).toBeInTheDocument();
        });

        it('reads the volume as a percentage to a screen reader', async () => {
          const user = userEvent.setup();
          await renderView();
          await user.click(screen.getByRole('tab', { name: 'Settings' }));
          expect(screen.getByRole('slider', { name: 'Volume' })).toHaveAttribute('aria-valuetext', '100%');
        });
      });

      it('renders the alert, toggle and duration rows as the shared labelled rows (#1077)', async () => {
        const user = userEvent.setup();
        await renderView();
        await user.click(screen.getByRole('tab', { name: 'Settings' }));

        const alert = screen.getByRole('group', { name: 'Alert', description: 'Fires at the end of every phase' });
        const modes = within(within(alert).getByRole('radiogroup', { name: 'Alert' })).getAllByRole('radio');
        expect(modes.map((radio) => radio.textContent)).toEqual(['Both', 'Beep', 'Vibrate', 'Silent']);
        const awake = screen.getByRole('group', { name: 'Keep screen awake' });
        expect(within(awake).getByRole('switch', { name: 'Keep screen awake' })).toBeInTheDocument();
        expect(screen.getAllByRole('group', { name: 'Working set' }).length).toBeGreaterThan(0);

        await user.click(within(alert).getByRole('radio', { name: 'Vibrate' }));
        expect(within(alert).getByRole('radio', { name: 'Vibrate' })).toBeChecked();
        expect((await storedBehavior()).alert).toBe('Vibrate');
      });

      it('offers the music setting only where the browser supports it', async () => {
        const user = userEvent.setup();
        await renderView();
        await user.click(screen.getByRole('tab', { name: 'Settings' }));
        expect(screen.queryByRole('combobox', { name: 'With music playing' })).toBeNull();
      });

      it('saves the music setting where the browser supports it', async () => {
        jest.mocked(supportsAudioSession).mockReturnValue(true);
        const user = userEvent.setup();
        await renderView();
        await user.click(screen.getByRole('tab', { name: 'Settings' }));

        await user.selectOptions(
          await screen.findByRole('combobox', { name: 'With music playing' }),
          'through',
        );
        expect((await storedBehavior()).audioSession).toBe('through');
      });
    });

    it('toggles a behavior switch', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      const skip = screen.getByRole('switch', { name: 'Skip warm-up timers' });
      expect(skip).toHaveAttribute('aria-checked', 'false');

      await user.click(skip);
      expect(screen.getByRole('switch', { name: 'Skip warm-up timers' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
    });

    it('sets the lift-change setup time and whether it waits for a tap (#3064)', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      // The suite seeds it off; the field and the switch are there to turn it on.
      const field = screen.getByRole('textbox', { name: 'Lift change' });
      await user.clear(field);
      await user.type(field, '1:30');
      await user.tab();
      const stored = await timerStorage.loadSettings();
      expect(stored.presets[stored.preset]?.liftChange).toBe(90);

      const wait = screen.getByRole('switch', { name: 'Wait for me after the lift change' });
      expect(wait).toHaveAttribute('aria-checked', 'false');
      await user.click(wait);
      expect(screen.getByRole('switch', { name: 'Wait for me after the lift change' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      expect((await timerStorage.loadSettings()).behavior.liftChangeWaits).toBe(true);
    });

    it('renders the accessory card with its own accessible names', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      // "Working set" now appears under the preset, the deload defaults AND the
      // accessory defaults. All three must stay individually addressable.
      expect(screen.getByRole('textbox', { name: 'Working set' })).toBeInTheDocument();
      expect(screen.getByLabelText('Working set (Deload)')).toBeInTheDocument();
      expect(screen.getByLabelText('Working set (Accessory)')).toBeInTheDocument();
      expect(screen.getByLabelText('Between working sets (Accessory)')).toBeInTheDocument();
    });

    it('ships the accessory rule switched on', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      expect(
        screen.getByRole('switch', { name: 'Shorter durations for accessories' }),
      ).toHaveAttribute('aria-checked', 'true');
      expect(
        (screen.getByLabelText('Between working sets (Accessory)') as HTMLInputElement).value,
      ).toBe('1:30');
    });

    it('toggles the accessory rule off', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      await user.click(screen.getByRole('switch', { name: 'Shorter durations for accessories' }));

      expect(
        screen.getByRole('switch', { name: 'Shorter durations for accessories' }),
      ).toHaveAttribute('aria-checked', 'false');
    });

    it('keeps the accessory settings when an unrelated setting is edited', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      const accessoryRest = screen.getByLabelText('Between working sets (Accessory)');
      await user.clear(accessoryRest);
      await user.type(accessoryRest, '1:15');
      await user.tab();

      // The panel clones settings field-by-field before every change. An
      // omitted context field there is invisible until some *other* edit
      // silently discards it — so edit something unrelated and check.
      await user.click(screen.getByRole('switch', { name: 'Keep screen awake' }));

      expect(
        (screen.getByLabelText('Between working sets (Accessory)') as HTMLInputElement).value,
      ).toBe('1:15');
      expect(
        screen.getByRole('switch', { name: 'Shorter durations for accessories' }),
      ).toHaveAttribute('aria-checked', 'true');
    });

    it('shortens an accessory lift in the plan estimate but not a compound one', async () => {
      const user = userEvent.setup();
      // Two sets on the accessory, deliberately: buildTimerQueue drops the
      // trailing rest, so with one set each the accessory's shortened *rest*
      // would never reach the estimate and only its 45s set would differ.
      //   bench   prep 10 + set 60 + rest 240        = 310
      //   curls 1 prep 10 + set 45 + rest  90        = 145
      //   curls 2 prep 10 + set 45 (rest dropped)    =  55  -> 8:30
      await renderView([
        {
          lift: 'Bench Press',
          classification: 'compound',
          sets: [{ type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' }],
        },
        {
          lift: 'Cable Curls',
          classification: 'accessory',
          sets: [
            { type: 'work', setLabel: 'Set 1', spec: '10 × 40 lbs' },
            { type: 'work', setLabel: 'Set 2', spec: '10 × 40 lbs' },
          ],
        },
      ]);

      expect(screen.getByText(/3 timed sets · 8:30 estimated/)).toBeInTheDocument();

      // Rule off: every lift runs on the preset — 310 + 310 + 70 = 11:30.
      await user.click(screen.getByRole('tab', { name: 'Settings' }));
      await user.click(screen.getByRole('switch', { name: 'Shorter durations for accessories' }));
      await user.click(screen.getByRole('tab', { name: 'Timer' }));

      expect(screen.getByText(/3 timed sets · 11:30 estimated/)).toBeInTheDocument();
    });

    it('says what a lift follows, rather than always naming the preset', async () => {
      const user = userEvent.setup();
      await renderView([
        {
          lift: 'Cable Curls',
          classification: 'accessory',
          sets: [{ type: 'work', setLabel: 'Set 1', spec: '10 × 40 lbs' }],
        },
      ]);
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      // A status, not a setting the lifter chose (#2497).
      expect(screen.getByText('No overrides · rest from Accessory')).toBeInTheDocument();

      await user.click(screen.getByRole('switch', { name: 'Shorter durations for accessories' }));
      expect(screen.getByText('No overrides · rest from Standard')).toBeInTheDocument();
    });

    it('shows a context row falling back to the active preset, not to Standard', async () => {
      const user = userEvent.setup();
      // A persisted blob whose accessory section carries only `restWork` — the
      // shape normalizeTimerSettings keeps as-is, since it only replaces a section
      // that narrowed to *nothing*.
      window.localStorage.setItem(
        TIMER_STORAGE_KEY,
        JSON.stringify({
          settings: {
            preset: 'Light day',
            presets: { 'Light day': { warmupSet: 30, workSet: 45, restWarmup: 60, restWork: 150, prep: 10 } },
            context: { accessoryOn: true, accessory: { restWork: 90 } },
          },
          run: null,
        }),
      );
      await renderView();
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      // The accessory context does not set workSet, so it falls through to the
      // ACTIVE preset (Light day = 0:45). Showing STANDARD_DURATIONS' 1:00 here
      // would disagree with the countdown the timer actually runs — and write that
      // wrong baseline back on the next stepper click.
      expect(
        (screen.getByLabelText('Working set (Accessory)') as HTMLInputElement).value,
      ).toBe('0:45');
      expect(
        (screen.getByLabelText('Between working sets (Accessory)') as HTMLInputElement).value,
      ).toBe('1:30');
    });

    it('records a per-lift override and can clear it', async () => {
      const user = userEvent.setup();
      await renderView();
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      await user.click(screen.getByRole('button', { name: /Bench Press/ }));
      expect(screen.getByText('No overrides · rest from Standard')).toBeInTheDocument();

      const overrideInput = screen.getByLabelText('Working set (Bench Press)');
      await user.clear(overrideInput);
      await user.type(overrideInput, '1:30');
      await user.tab();

      expect(screen.getByText('1 override')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Clear overrides for Bench Press/ }));
      expect(screen.getByText('No overrides · rest from Standard')).toBeInTheDocument();
    });
  });

  describe('a lift stored under an id (#1811)', () => {
    const CUSTOM_ID = 'custom-lift-7f3a';

    /** One planned lift stored as `lift`, mapped as the workout pages map it. */
    function storedAs(lift: string): TimerLiftPlan[] {
      return toTimerLiftPlans(
        [
          {
            lift,
            tm: 200,
            activationMovement: undefined,
            plannedSets: [
              { type: 'work', setLabel: 'Set 1', weight: 150, reps: 5 },
              { type: 'work', setLabel: 'Set 2', weight: 160, reps: 3 },
            ],
          },
        ],
        'lbs',
        [{ id: CUSTOM_ID, name: 'Landmine Press', classification: 'compound' }],
        null,
      );
    }

    it.each([
      ['a custom lift', CUSTOM_ID, 'Landmine Press'],
      ['a catalog lift', 'barbell-row', 'Barbell Row'],
    ])('shows %s by its name on the dial, the queue, the progress line and up next', async (_kind, stored, name) => {
      const user = userEvent.setup();
      const { container } = await renderView(storedAs(stored));

      // The lift line, and each setup row in the queue.
      expect(screen.getAllByText(name, { exact: true }).length).toBeGreaterThan(0);
      const queue = screen.getByRole('list');
      expect(within(queue).getAllByText(new RegExp(`^${name}`)).length).toBeGreaterThan(0);

      await user.click(screen.getByRole('button', { name: 'Start' }));
      expect(screen.getByText(`Before workout set 1 of 2 · ${name}`)).toBeInTheDocument();
      // The polite live region announces each phase with the lift.
      expect(screen.getByText(`Prepare, ${name}`)).toBeInTheDocument();

      // Prepare, then the set, then its rest, which says what comes next.
      await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
      await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
      expect(screen.getByText(`Up next: ${name} · Set 2 · 160 lbs × 3`)).toBeInTheDocument();

      expect(container).not.toHaveTextContent(stored);
    });

    it('names the override row, and applies an override saved under the stored lift', async () => {
      const user = userEvent.setup();
      // Saved before the timer named the lift: its key is the lift as stored.
      window.localStorage.setItem(
        TIMER_STORAGE_KEY,
        JSON.stringify({ settings: { ...settingsWithoutLiftChange(), overrides: { [CUSTOM_ID]: { workSet: 90 } } }, run: null }),
      );
      await renderView(storedAs(CUSTOM_ID));

      // 2 sets: prep 10 + work 90 + rest 240 + prep 10 + work 90 = 440s, where the preset's
      // working set (60s) would make it 6:20.
      expect(screen.getByText(/2 timed sets · 7:20 estimated/)).toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: 'Settings' }));
      await user.click(screen.getByRole('button', { name: /Landmine Press/ }));
      expect(screen.getByText('1 override')).toBeInTheDocument();
      expect(screen.getByLabelText('Working set (Landmine Press)')).toHaveValue('1:30');

      await user.click(screen.getByRole('button', { name: 'Clear overrides for Landmine Press' }));
      expect(screen.getByText(/2 timed sets · 6:20 estimated/)).toBeInTheDocument();
    });
  });

  describe('one lift stored two ways (#1837)', () => {
    const CUSTOM_ID = 'custom-lift-7f3a';

    /** A one-set slot per stored spelling, mapped as the workout pages map them. */
    function storedTwice(...lifts: string[]): TimerLiftPlan[] {
      return toTimerLiftPlans(
        lifts.map((lift) => ({
          lift,
          tm: 200,
          activationMovement: undefined,
          plannedSets: [{ type: 'work' as const, setLabel: 'Set 1', weight: 150, reps: 5 }],
        })),
        'lbs',
        [{ id: CUSTOM_ID, name: 'Landmine Press', classification: 'compound' }],
        null,
      );
    }

    async function typeWorkingSet(user: ReturnType<typeof userEvent.setup>, name: string, value: string) {
      const input = screen.getByLabelText(`Working set (${name})`);
      await user.clear(input);
      await user.type(input, value);
      await user.tab();
    }

    it.each([
      ['a catalog lift', 'barbell-row', 'Barbell Row'],
      ["a custom lift's id and name", CUSTOM_ID, 'Landmine Press'],
    ])('shows one override row for %s, which edits and clears both occurrences', async (_kind, stored, name) => {
      const user = userEvent.setup();
      await renderView(storedTwice(stored, name));
      // prep 10 + work 60 + rest 240 + prep 10 + work 60.
      expect(screen.getByText(/2 timed sets · 6:20 estimated/)).toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: 'Settings' }));
      await user.click(screen.getByRole('button', { name: new RegExp(name) }));
      await typeWorkingSet(user, name, '1:30');
      // Both occurrences' working sets grew by 30s.
      expect(screen.getByText(/2 timed sets · 7:20 estimated/)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: `Clear overrides for ${name}` }));
      expect(screen.getByText(/2 timed sets · 6:20 estimated/)).toBeInTheDocument();
    });

    it('brings overrides saved separately under each spelling together on the next edit', async () => {
      const user = userEvent.setup();
      // As the two rows this list used to show could leave them.
      window.localStorage.setItem(
        TIMER_STORAGE_KEY,
        JSON.stringify({
          settings: { ...settingsWithoutLiftChange(), overrides: { [CUSTOM_ID]: { workSet: 90 }, 'Landmine Press': { prep: 20 } } },
          run: null,
        }),
      );
      await renderView(storedTwice(CUSTOM_ID, 'Landmine Press'));

      await user.click(screen.getByRole('tab', { name: 'Settings' }));
      await user.click(screen.getByRole('button', { name: /Landmine Press/ }));
      expect(screen.getByText('2 overrides')).toBeInTheDocument();
      await typeWorkingSet(user, 'Landmine Press', '2:00');

      // Both: prep 20 + work 120, around one 240s rest.
      expect(screen.getByText(/2 timed sets · 8:40 estimated/)).toBeInTheDocument();
    });
  });

  // #1839: the panel unmounts with its tab, so the view holds which row is open.
  it('keeps an override row open across a tab switch', async () => {
    const user = userEvent.setup();
    await renderView();
    await user.click(screen.getByRole('tab', { name: 'Settings' }));
    await user.click(screen.getByRole('button', { name: /Bench Press/ }));

    await user.click(screen.getByRole('tab', { name: 'Timer' }));
    await user.click(screen.getByRole('tab', { name: 'Settings' }));

    // Anchored: an open row's steppers name the lift too.
    expect(screen.getByRole('button', { name: /^Bench Press/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Working set (Bench Press)')).toBeVisible();
  });

  describe('activation (#960)', () => {
    const WITH_ACTIVATION: TimerLiftPlan[] = LIFTS.map((lift) => ({
      ...lift,
      activation: 'Hip Airplane',
    }));

    it('labels the activation queue row by kind and names the movement', async () => {
      await renderView(WITH_ACTIVATION);
      const rows = within(screen.getByRole('list')).getAllByRole('listitem');

      // The badge is the phase's own label (#1921); this pins the copy and that
      // the movement name is shown.
      expect(rows[0]).toHaveTextContent('Activation');
      expect(rows[0]).toHaveTextContent('Hip Airplane');
      expect(rows).toHaveLength(6);
    });

    it('counts the activation in the estimate but not in the set count', async () => {
      await renderView(WITH_ACTIVATION);
      // The 3:20 of the plain plan plus a 60s activation.
      expect(screen.getByText(/2 timed sets · 4:20 estimated/)).toBeInTheDocument();
    });

    it('offers an activation duration in the preset settings', async () => {
      const user = userEvent.setup();
      await renderView(WITH_ACTIVATION);
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      // Level 2: the Sounds section has its own "Activation" card (#1584).
      expect(screen.getByRole('heading', { name: 'Activation', level: 2 })).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Activation' })).toHaveValue('1:00');
    });

    it('offers a per-lift activation override only for a lift that has one', async () => {
      const user = userEvent.setup();
      await renderView(WITH_ACTIVATION);
      await user.click(screen.getByRole('tab', { name: 'Settings' }));
      await user.click(screen.getByRole('button', { name: /Bench Press/ }));

      // Disambiguated from the preset-level "Activation" row above it, so both
      // are individually addressable by assistive tech.
      expect(screen.getByLabelText('Activation (Bench Press)')).toBeInTheDocument();
    });

    it('omits the per-lift activation row for a lift the program gives none', async () => {
      const user = userEvent.setup();
      await renderView(); // LIFTS carries no activation
      await user.click(screen.getByRole('tab', { name: 'Settings' }));
      await user.click(screen.getByRole('button', { name: /Bench Press/ }));

      // A row here would control nothing — the queue emits no activation phase
      // for a lift whose program spec names no movement.
      expect(screen.queryByLabelText('Activation (Bench Press)')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Working set (Bench Press)')).toBeInTheDocument();
    });
  });

  // spec: rule-334
  // #3081: the phone notification, on by default, asked for at the first Start, and its limits.
  describe('the notification (#3081)', () => {
    let permission: NotificationPermission;
    const requestPermission = jest.fn(async () => {
      permission = 'granted';
      return permission;
    });

    beforeEach(() => {
      permission = 'default';
      requestPermission.mockClear();
      Object.defineProperty(window, 'Notification', {
        configurable: true,
        value: {
          get permission() {
            return permission;
          },
          requestPermission: () => requestPermission(),
        },
      });
      const registration = { showNotification: jest.fn(async () => undefined), getNotifications: jest.fn(async () => []) };
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
          register: jest.fn(async () => registration),
          ready: Promise.resolve(registration),
          getRegistration: jest.fn(async () => registration),
          addEventListener: jest.fn(),
          removeEventListener: jest.fn(),
        },
      });
    });

    afterEach(() => {
      Reflect.deleteProperty(window, 'Notification');
      Reflect.deleteProperty(navigator, 'serviceWorker');
    });

    it('asks the browser at the first Start only, never on load', async () => {
      const user = userEvent.setup();
      await renderView();
      expect(requestPermission).not.toHaveBeenCalled();

      // A string name matches the whole accessible name, so "Restart this set" doesn't match.
      await user.click(screen.getByRole('button', { name: 'Start' }));
      expect(requestPermission).toHaveBeenCalledTimes(1);
      await user.click(screen.getByRole('button', { name: 'End timer' }));
      permission = 'default';
      await user.click(screen.getByRole('button', { name: 'Start' }));
      expect(requestPermission).toHaveBeenCalledTimes(1);
    });

    it('is on, says in plain words what the browser stops it doing, and turns off', async () => {
      const user = userEvent.setup();
      const { container } = await renderView(LIFTS, 'tab=settings');
      const row = screen.getByRole('group', { name: 'Notification' });
      const toggle = within(row).getByRole('switch', { name: 'Notification' });
      expect(toggle).toHaveAttribute('aria-checked', 'true');
      // Asked at the next Start comes first, then what it does and what the browser stops it doing.
      expect(row).toHaveTextContent(/^.*Your browser asks to allow it when you next press Start\./);
      expect(row).toHaveTextContent(/not a countdown/);
      expect(row).toHaveTextContent(/keeps time with the screen off.*freezes this page.*can’t change or sound until you open/);
      expect(row).toHaveTextContent(/Swiped away, it’s back at the next phase/);

      await user.click(toggle);
      expect(toggle).toHaveAttribute('aria-checked', 'false');
      expect(container).toHaveTextContent('Notification: off, saved');
      expect((await timerStorage.loadSettings())?.behavior.notify).toBe(false);
      expect(requestPermission).not.toHaveBeenCalled();

      // Turning it back on is a tap, so the browser may ask then.
      await user.click(toggle);
      expect(requestPermission).toHaveBeenCalledTimes(1);
    });

    it('says when the site is blocked, and when the browser has no notifications', async () => {
      permission = 'denied';
      const { unmount } = await renderView(LIFTS, 'tab=settings');
      const blocked = screen.getByRole('group', { name: 'Notification' });
      // Blocked, the switch reads so and can't be pressed; the steps to allow it come with what it does.
      expect(blocked).toHaveTextContent(/Blocked: notifications are off for this site\..*Permissions, then Notifications\./);
      expect(blocked).toHaveTextContent(/not a countdown/);
      expect(within(blocked).getByText('Blocked')).toBeInTheDocument();
      expect(within(blocked).getByRole('switch', { name: 'Notification' })).toBeDisabled();
      unmount();

      // Allowed in the browser's settings, the page learns it on coming back.
      permission = 'granted';
      const allowed = await renderView(LIFTS, 'tab=settings');
      expect(within(screen.getByRole('group', { name: 'Notification' })).getByText('On')).toBeInTheDocument();
      permission = 'denied';
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(within(screen.getByRole('group', { name: 'Notification' })).getByText('Blocked')).toBeInTheDocument();
      allowed.unmount();

      Reflect.deleteProperty(window, 'Notification');
      await renderView(LIFTS, 'tab=settings');
      const row = screen.getByRole('group', { name: 'Notification' });
      expect(row).toHaveTextContent("This browser can't show the timer's notification.");
      expect(within(row).getByRole('switch', { name: 'Notification' })).toBeDisabled();
    });
  });
});
