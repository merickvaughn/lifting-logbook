import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TimerLiftPlan } from '@lifting-logbook/core';
import { settleTimerStorage } from '@/lib/__tests__/support/settleTimerStorage';
import { toTimerLiftPlans } from '@lifting-logbook/view-models/timer';
import WorkoutTimerProvider, { useTimerRowState } from './WorkoutTimerProvider';
import { seedSettingsWithoutLiftChange } from '../../lib/__tests__/support/seedSettingsWithoutLiftChange';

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

function Harness({ lifts = LIFTS }: { lifts?: TimerLiftPlan[] }) {
  return (
    <WorkoutTimerProvider lifts={lifts} program="531" macrocycleNum={1} workoutNum={1}>
      <StartButton />
    </WorkoutTimerProvider>
  );
}

// A minimal stand-in for the detail page's start action, so these tests exercise
// the dock through the same context the real page uses.
function StartButton() {
  const timer = useTimerRowState();
  return (
    <button type="button" data-timer-start onClick={() => timer?.startSession()}>
      Start timed workout
    </button>
  );
}

/** Renders, then settles the timer's async read of storage after mount. */
async function renderHarness() {
  const result = render(<Harness />);
  await settleTimerStorage();
  return result;
}

// The live region repeats the phase for screen readers (#1838); text queries read the dock itself.
const VISIBLE_ONLY = 'script, style, [aria-live="polite"], [aria-live="polite"] *';

beforeEach(() => {
  window.localStorage.clear();
  // Setup time off: these tests pin the queue's shape for other behaviour (#3064).
  seedSettingsWithoutLiftChange();
});

describe('WorkoutTimerDock', () => {
  it('renders nothing until a session starts', async () => {
    await renderHarness();
    expect(screen.queryByRole('button', { name: 'Expand timer' })).not.toBeInTheDocument();
  });

  it('appears once a session starts, showing the phase and lift', async () => {
    const user = userEvent.setup();
    await renderHarness();

    await user.click(screen.getByRole('button', { name: 'Start timed workout' }));

    expect(screen.getByRole('button', { name: 'Expand timer' })).toBeInTheDocument();
    expect(screen.getByText(/Bench Press/, { ignore: VISIBLE_ONLY })).toBeInTheDocument();
    expect(screen.getByRole('timer')).toBeInTheDocument();
  });

  it('toggles pause and back', async () => {
    const user = userEvent.setup();
    await renderHarness();
    await user.click(screen.getByRole('button', { name: 'Start timed workout' }));

    await user.click(screen.getByRole('button', { name: 'Pause' }));
    expect(screen.getByRole('button', { name: 'Resume' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Resume' }));
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
  });

  describe('skipping while paused (#2397)', () => {
    async function pausedOnPrep() {
      const user = userEvent.setup();
      await renderHarness();
      await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
      await user.click(screen.getByRole('button', { name: 'Pause' }));
      return user;
    }

    it('shows the stay-paused button only while paused', async () => {
      const user = userEvent.setup();
      await renderHarness();
      await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
      expect(screen.queryByRole('button', { name: 'Skip prep, stay paused' })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Pause' }));
      // Its name is shown above it on hover and keyboard focus, not only in a `title` (#2730).
      const stay = screen.getByRole('button', { name: 'Skip prep, stay paused' });
      expect(stay.querySelector('[data-tip]')).toHaveTextContent('Skip prep, stay paused');
      expect(stay).not.toHaveAttribute('title');
    });

    it('on the bar, skips and stays paused: "Paused · <phase>" and Resume', async () => {
      const user = await pausedOnPrep();
      await user.click(screen.getByRole('button', { name: 'Skip prep, stay paused' }));
      const bar = screen.getByRole('region', { name: 'Workout timer' });
      expect(within(bar).getByText(/Paused · Working set/)).toBeInTheDocument();
      expect(within(bar).getByRole('button', { name: 'Resume' })).toBeInTheDocument();
      // Said, since the countdown it lands on doesn't move.
      expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent(
        'Paused: Working set, Bench Press',
      );
    });

    it('on the bar, the main button skips and starts', async () => {
      const user = await pausedOnPrep();
      await user.click(screen.getByRole('button', { name: 'Skip prep and start' }));
      const bar = screen.getByRole('region', { name: 'Workout timer' });
      expect(within(bar).queryByText(/Paused/)).not.toBeInTheDocument();
      expect(within(bar).getByRole('button', { name: 'Pause' })).toBeInTheDocument();
    });

    it('in the sheet, skips and stays paused, or skips and starts', async () => {
      const user = await pausedOnPrep();
      await user.click(screen.getByRole('button', { name: 'Expand timer' }));
      const sheet = screen.getByRole('dialog', { name: 'Workout timer' });
      await user.click(within(sheet).getByRole('button', { name: 'Skip prep, stay paused' }));
      expect(within(sheet).getByText(/Paused · Working set/)).toBeInTheDocument();
      expect(within(sheet).getByRole('button', { name: 'Resume' })).toBeInTheDocument();

      await user.click(within(sheet).getByRole('button', { name: 'End set and start' }));
      expect(within(sheet).queryByText(/Paused/)).not.toBeInTheDocument();
      expect(within(sheet).getByRole('button', { name: 'Pause' })).toBeInTheDocument();
    });

    it('Previous keeps the pause', async () => {
      const user = await pausedOnPrep();
      await user.click(screen.getByRole('button', { name: 'Skip prep, stay paused' }));
      await user.click(screen.getByRole('button', { name: 'Expand timer' }));
      const sheet = screen.getByRole('dialog', { name: 'Workout timer' });
      await user.click(within(sheet).getByRole('button', { name: 'Previous' }));
      expect(within(sheet).getByText(/Paused · Prepare/)).toBeInTheDocument();
    });
  });

  it('advances through phases when skipped', async () => {
    const user = userEvent.setup();
    await renderHarness();
    await user.click(screen.getByRole('button', { name: 'Start timed workout' }));

    // Opens on the prep phase ("Prepare"); skipping lands on the working set.
    expect(screen.getByText(/Prepare/i, { ignore: VISIBLE_ONLY })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
    expect(screen.getByText(/Working set/i, { ignore: VISIBLE_ONLY })).toBeInTheDocument();
  });

  // #2730: a bare "Skip" read like a set row's "Skip set N today", which drops the set.
  it('names what the main button ends, phase by phase', async () => {
    const user = userEvent.setup();
    await renderHarness();
    await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
    const bar = screen.getByRole('region', { name: 'Workout timer' });

    await user.click(within(bar).getByRole('button', { name: 'Skip prep' }));
    await user.click(within(bar).getByRole('button', { name: 'End set' }));
    expect(within(bar).getByRole('button', { name: 'Skip rest' })).toBeInTheDocument();
    expect(within(bar).queryByRole('button', { name: 'Skip' })).not.toBeInTheDocument();
  });

  // #1838: a lifter timing from the detail page hears each phase change.
  it('announces each phase change in a polite live region', async () => {
    const user = userEvent.setup();
    const { container } = await renderHarness();
    const region = () => container.querySelector('[aria-live="polite"]');
    expect(region()).toBeInTheDocument();
    expect(region()).toHaveTextContent('');
    const before = region();

    await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
    // The same node: a region remounted with its text is often not read.
    expect(region()).toBe(before);
    expect(region()).toHaveTextContent(/Prepare/i);

    await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
    expect(region()).toHaveTextContent(/Working set, Bench Press/i);
  });

  // #2310: the phase stays the same on a pause, so the pause itself is said.
  it('announces a pause and a resume', async () => {
    const user = userEvent.setup();
    const { container } = await renderHarness();
    const region = () => container.querySelector('[aria-live="polite"]');
    await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
    await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));

    await user.click(screen.getByRole('button', { name: 'Pause' }));
    expect(region()).toHaveTextContent('Paused: Working set, Bench Press');

    await user.click(screen.getByRole('button', { name: 'Resume' }));
    expect(region()).toHaveTextContent('Resumed: Working set, Bench Press');
  });

  // #2312: a lifter moving by landmarks finds the bar, and it has one button that opens the sheet.
  it('is a named region with one button that opens the sheet', async () => {
    const user = userEvent.setup();
    await renderHarness();
    await user.click(screen.getByRole('button', { name: 'Start timed workout' }));

    const bar = screen.getByRole('region', { name: 'Workout timer' });
    expect(within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-label') || b.textContent)).toEqual([
      'Expand timer',
      'End timer',
      'Pause',
      'Skip prep',
    ]);
    // The ring shows that it opens the timer, not only says so (#2730).
    expect(within(bar).getByRole('button', { name: 'Expand timer' }).querySelector('[data-expand-mark]')).toBeVisible();
    // The bar's text is read as its content, and still opens the sheet for a pointer.
    expect(bar).toHaveTextContent(/Prepare.*Bench Press — Get ready: Set 1/);
    await user.click(within(bar).getByText(/Bench Press — Get ready: Set 1/));
    expect(screen.getByRole('dialog', { name: 'Workout timer' })).toBeInTheDocument();
  });

  // #2187: restarting the current countdown, for example after an interruption.
  it('resets the current set to its full length from the sheet, kept paused and saved', async () => {
    const T0 = 1_800_000_000_000;
    let now = T0;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const user = userEvent.setup();
      await renderHarness();
      await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
      await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
      await user.click(screen.getByRole('button', { name: 'Expand timer' }));
      const sheet = screen.getByRole('dialog', { name: 'Workout timer' });
      // A working set is a minute by default; twenty seconds of it pass, then a pause.
      now = T0 + 20_000;
      await user.click(within(sheet).getByRole('button', { name: 'Pause' }));
      expect(within(sheet).getByRole('timer')).toHaveTextContent('0:40');

      now = T0 + 50_000;
      await user.click(within(sheet).getByRole('button', { name: 'Reset countdown' }));

      expect(within(sheet).getByRole('timer')).toHaveTextContent('1:00');
      expect(within(sheet).getByRole('button', { name: 'Resume' })).toBeInTheDocument();
      // The countdown is a silent role="timer", so the reset is said in the sheet's polite region.
      expect(sheet.querySelector('[aria-live="polite"]')).toHaveTextContent(
        'Countdown reset to 1:00, paused: Working set, Bench Press',
      );
      // The saved run is the reset one, so a reload shows the full minute too.
      await settleTimerStorage();
      const saved = JSON.parse(window.localStorage.getItem('ll.timer.v1') ?? '{}').run;
      expect(saved).toMatchObject({ startedAt: T0 + 50_000, pausedAt: T0 + 50_000, pausedMs: 0, bonus: 0 });
    } finally {
      clock.mockRestore();
    }
  });

  // spec: rule-329
  // #3065: on a set's rest, Restart this set goes back to that set's prep, not on to the next set.
  it('restarts the set just done from its rest, back to its prep', async () => {
    const user = userEvent.setup();
    await renderHarness();
    await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
    await user.click(screen.getByRole('button', { name: 'Expand timer' }));
    const sheet = screen.getByRole('dialog', { name: 'Workout timer' });
    await user.click(within(sheet).getByRole('button', { name: /^Skip prep/ }));
    await user.click(within(sheet).getByRole('button', { name: /^End set/ }));
    // A whole word: the button's own label, Restart this set, starts with "Rest".
    expect(sheet).toHaveTextContent(/\bRest\b/);
    expect(sheet).not.toHaveTextContent(/Get ready: Set 1/);

    // It names the set just done, which the logger shows apart from the set the rest leads to.
    await user.click(within(sheet).getByRole('button', { name: 'Restart Set 1' }));

    expect(sheet).toHaveTextContent(/Get ready: Set 1/);
    expect(sheet).not.toHaveTextContent(/\bRest\b/);
  });

  // #2013: stopping for the day doesn't mean finding the expand button first.
  it('ends the session from the collapsed bar, clearing the saved run', async () => {
    const user = userEvent.setup();
    await renderHarness();
    await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
    expect(JSON.parse(window.localStorage.getItem('ll.timer.v1') ?? '{}').run).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'End timer' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Expand timer' })).not.toBeInTheDocument();
    // The bar is gone, so focus goes to the start button rather than the top of the page.
    expect(screen.getByRole('button', { name: 'Start timed workout' })).toHaveFocus();
    await settleTimerStorage();
    expect(JSON.parse(window.localStorage.getItem('ll.timer.v1') ?? '{}').run).toBeNull();
  });

  // #2886: When a rest ends, flipped for this workout from the bar, beside End timer.
  it('switches Auto next set for this workout beside End timer, leaving the saved setting', async () => {
    const user = userEvent.setup();
    await renderHarness();
    await user.click(screen.getByRole('button', { name: 'Start timed workout' }));

    const bar = screen.getByRole('region', { name: 'Workout timer' });
    const auto = within(bar).getByRole('switch', { name: 'Auto next set' });
    // The saved default keeps counting, so the switch starts off.
    expect(auto).toHaveAttribute('aria-checked', 'false');
    // Just before End timer, in reading order too.
    const end = within(bar).getByRole('button', { name: 'End timer' });
    expect(auto.compareDocumentPosition(end) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(auto.nextElementSibling?.contains(end)).toBe(true);

    await user.click(auto);

    expect(auto).toHaveAttribute('aria-checked', 'true');
    await settleTimerStorage();
    const saved = JSON.parse(window.localStorage.getItem('ll.timer.v1') ?? '{}').settings;
    expect(saved?.behavior?.countUp ?? true).toBe(true);
    expect(JSON.parse(window.localStorage.getItem('ll.timer.restEnd.v1') ?? '{}').countUp).toBe(false);
  });

  // #1921: running past the last set is announced, not only the dock going away.
  it('announces that every timed set is done after the last one', async () => {
    const user = userEvent.setup();
    const { container } = await renderHarness();
    await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
    // Prep, set 1, rest, prep, set 2: the queue ends on the last set.
    for (let i = 0; i < 5; i++) await user.click(screen.getByRole('button', { name: /^(Skip|End set)/ }));

    expect(screen.queryByRole('button', { name: 'Expand timer' })).not.toBeInTheDocument();
    expect(container.querySelector('[aria-live="polite"]')).toHaveTextContent('Every timed set is done');
  });

  // The usability test for #2541: a set's ▶ that starts the timer keeps focus, and the dock then
  // appears over it, so the focused control is scrolled clear (WCAG 2.2 SC 2.4.11).
  it('scrolls a focused control the dock would cover into view, and leaves one above it alone', async () => {
    const user = userEvent.setup();
    const height = jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(96);
    const scroll = jest.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scroll;
    try {
      await renderHarness();
      const start = screen.getByRole('button', { name: 'Start timed workout' });
      // window.innerHeight is 768 in jsdom, so the dock settles with its top at 672.
      const rect = jest.spyOn(start, 'getBoundingClientRect').mockReturnValue({ top: 670, bottom: 700 } as DOMRect);
      await user.click(start);
      expect(start).toHaveFocus();
      expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
      expect(scroll.mock.contexts[0]).toBe(start);

      await user.click(screen.getByRole('button', { name: 'Expand timer' }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End timer' }));
      scroll.mockClear();
      rect.mockReturnValue({ top: 370, bottom: 400 } as DOMRect);
      start.focus();
      await user.click(start);
      expect(scroll).not.toHaveBeenCalled();

      // Wholly below the screen (a lifter scrolled away): not covered, so the page stays put.
      await user.click(screen.getByRole('button', { name: 'Expand timer' }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End timer' }));
      rect.mockReturnValue({ top: 900, bottom: 930 } as DOMRect);
      start.focus();
      await user.click(start);
      expect(scroll).not.toHaveBeenCalled();
    } finally {
      height.mockRestore();
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  // Review round 4 on #2605: with the sheet open, focus is inside the full-screen sheet, which the
  // dock can't cover, so a dock resize doesn't scroll it.
  it('leaves a focused control inside the open sheet alone when the dock resizes', async () => {
    const user = userEvent.setup();
    const height = jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(96);
    const scroll = jest.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    const originalObserver = window.ResizeObserver;
    const callbacks: Array<() => void> = [];
    window.ResizeObserver = class {
      constructor(cb: () => void) {
        callbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    HTMLElement.prototype.scrollIntoView = scroll;
    try {
      await renderHarness();
      await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
      await user.click(screen.getByRole('button', { name: 'Expand timer' }));
      const end = within(screen.getByRole('dialog')).getByRole('button', { name: 'End timer' });
      end.focus();
      jest.spyOn(end, 'getBoundingClientRect').mockReturnValue({ top: 670, bottom: 700 } as DOMRect);
      scroll.mockClear();
      expect(callbacks.length).toBeGreaterThan(0);
      act(() => callbacks.forEach((cb) => cb()));
      expect(end).toHaveFocus();
      expect(scroll).not.toHaveBeenCalled();
    } finally {
      height.mockRestore();
      HTMLElement.prototype.scrollIntoView = original;
      window.ResizeObserver = originalObserver;
    }
  });

  // #1923: the fixed dock pads the page by its own height, so the page's end scrolls clear of it.
  it('pads the page by its height while it shows, and not otherwise', async () => {
    const user = userEvent.setup();
    const height = jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(96);
    try {
      await renderHarness();
      expect(document.body.style.paddingBottom).toBe('');

      await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
      expect(document.body.style.paddingBottom).toBe('96px');
      // A focused control, ring and all, scrolls into view above the dock, not under it (SC 2.4.11),
      // and above a bar the page fixes on the dock, such as the logger's strip (#2709).
      expect(document.documentElement.style.scrollPaddingBottom).toBe('calc(104px + var(--bottom-strip-room, 0px))');
      // The dock's height, which the logger's strip sits on (#2709).
      expect(document.documentElement.style.getPropertyValue('--timer-dock-room')).toBe('96px');

      await user.click(screen.getByRole('button', { name: 'Expand timer' }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End timer' }));
      expect(document.body.style.paddingBottom).toBe('');
      expect(document.documentElement.style.scrollPaddingBottom).toBe('');
      expect(document.documentElement.style.getPropertyValue('--timer-dock-room')).toBe('');
    } finally {
      height.mockRestore();
    }
  });

  // #1876: a superset round shows its place on the bar, and its rest shows no one lift's max.
  it('shows the round on the bar, and no training max on a round rest', async () => {
    const user = userEvent.setup();
    const work = (spec: string) => [{ type: 'work' as const, setLabel: 'Set 1', spec }];
    render(
      <Harness
        lifts={[
          { lift: 'Bench Press', tm: 'TM: 285 lbs', group: 'A', sets: work('5 × 200 lbs') },
          { lift: 'Deadlift', tm: 'TM: 400 lbs', group: 'A', sets: work('5 × 300 lbs') },
          { lift: 'Curl', sets: work('10 × 40 lbs') },
        ]}
      />,
    );
    await settleTimerStorage();
    await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
    expect(screen.getByText('Prepare · Round 1 of 1')).toBeInTheDocument();

    // Prep and set for each lift, then the round's rest.
    for (let i = 0; i < 4; i++) await user.click(screen.getByRole('button', { name: /^(Skip|End set)/ }));
    await user.click(screen.getByRole('button', { name: 'Expand timer' }));
    const sheet = screen.getByRole('dialog', { name: 'Workout timer' });
    expect(within(sheet).getByText('Superset A (Bench Press + Deadlift)')).toBeInTheDocument();
    expect(within(sheet).queryByText(/TM:/)).not.toBeInTheDocument();
  });

  // #1834: a rest's sub-label already names the next set's lift, so the line adds no other.
  it('names the lift once during a rest', async () => {
    const user = userEvent.setup();
    await renderHarness();
    await user.click(screen.getByRole('button', { name: 'Start timed workout' }));

    // Prepare, then the set, then its rest.
    await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
    await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));

    expect(screen.getByText(/Up next:/).textContent).toBe('Up next: Bench Press · Set 2 · 3 × 230 lbs');
  });

  // #1882: the sheet, like the bar, shows no other lift beside "Up next", and says the set is done.
  it('shows only what comes next on the sheet during a rest', async () => {
    const user = userEvent.setup();
    await renderHarness();
    await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
    await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
    await user.click(screen.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));

    await user.click(screen.getByRole('button', { name: 'Expand timer' }));
    const sheet = screen.getByRole('dialog', { name: 'Workout timer' });
    expect(within(sheet).getByText('After Bench Press Set 1')).toBeInTheDocument();
    expect(within(sheet).getByText('Up next: Bench Press · Set 2 · 3 × 230 lbs')).toBeInTheDocument();
    // The lift line under the dial (the queue's rows name each lift too) and its max are empty.
    expect(within(sheet).queryByText('Bench Press', { exact: true, selector: 'p' })).not.toBeInTheDocument();
    expect(within(sheet).queryByText('TM: 285 lbs', { selector: 'p' })).not.toBeInTheDocument();
  });

  it('names the workout’s count on the sheet during a set', async () => {
    const user = userEvent.setup();
    await renderHarness();
    await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
    await user.click(screen.getByRole('button', { name: 'Expand timer' }));
    const sheet = screen.getByRole('dialog', { name: 'Workout timer' });
    // The prep comes before the set, so it isn't called one (#2313).
    expect(within(sheet).getByText(/^Before workout set 1 of 2\b/)).toBeInTheDocument();
    expect(within(sheet).getByText('Get ready: Set 1 · 5 × 200 lbs')).toBeInTheDocument();

    await user.click(within(sheet).getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
    expect(within(sheet).getByText(/^Workout set 1 of 2\b/)).toBeInTheDocument();
    expect(within(sheet).getByText('Bench Press', { selector: 'p' })).toBeInTheDocument();
  });

  describe('the expanded sheet', () => {
    it('opens as a modal dialog and closes again', async () => {
      const user = userEvent.setup();
      await renderHarness();
      await user.click(screen.getByRole('button', { name: 'Start timed workout' }));

      await user.click(screen.getByRole('button', { name: 'Expand timer' }));

      const dialog = screen.getByRole('dialog', { name: 'Workout timer' });
      expect(dialog).toHaveAttribute('aria-modal', 'true');

      await user.click(within(dialog).getByRole('button', { name: /Back to workout/ }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // #2207: a screen reader moving by headings lands on the phase the sheet shows.
    it('is headed by the phase it shows', async () => {
      const user = userEvent.setup();
      await renderHarness();
      await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
      await user.click(screen.getByRole('button', { name: 'Expand timer' }));

      const dialog = screen.getByRole('dialog', { name: 'Workout timer' });
      // The sheet's first heading; the session queue's comes after it.
      const phaseHeading = () => within(dialog).getAllByRole('heading', { level: 2 })[0];
      expect(phaseHeading()).toHaveTextContent(/^Prepare$/i);

      await user.click(within(dialog).getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
      expect(phaseHeading()).toHaveTextContent(/^Working set$/i);
    });

    // #2310: some screen readers don't read a live region outside an open modal.
    it('announces a phase change in a live region inside the sheet, and not twice', async () => {
      const user = userEvent.setup();
      const { container } = await renderHarness();
      await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
      await user.click(screen.getByRole('button', { name: 'Expand timer' }));
      const dialog = screen.getByRole('dialog', { name: 'Workout timer' });
      const inSheet = () => dialog.querySelector('[aria-live="polite"]');
      // Opening says nothing again: the phase was announced when it began.
      expect(inSheet()).toHaveTextContent('');

      await user.click(within(dialog).getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }));
      expect(inSheet()).toHaveTextContent('Working set, Bench Press');
      // The page's region, outside the modal, doesn't say it too.
      expect(container.querySelector('[aria-live="polite"]')).toHaveTextContent('');

      // Back on the page, the page's region speaks again.
      await user.keyboard('{Escape}');
      await user.click(screen.getByRole('button', { name: 'Pause' }));
      expect(container.querySelector('[aria-live="polite"]')).toHaveTextContent('Paused: Working set, Bench Press');
    });

    it('closes on Escape', async () => {
      const user = userEvent.setup();
      await renderHarness();
      await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
      await user.click(screen.getByRole('button', { name: 'Expand timer' }));

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('moves focus into the dialog on open and restores it on close', async () => {
      const user = userEvent.setup();
      await renderHarness();
      await user.click(screen.getByRole('button', { name: 'Start timed workout' }));

      const expand = screen.getByRole('button', { name: 'Expand timer' });
      await user.click(expand);

      const dialog = screen.getByRole('dialog');
      expect(dialog.contains(document.activeElement)).toBe(true);

      await user.keyboard('{Escape}');
      expect(document.activeElement).toBe(expand);
    });

    // The old timer page's Settings tab, now the sheet's (#2399, #3067).
    it('offers the timer settings as a tab of the sheet', async () => {
      const user = userEvent.setup();
      await renderHarness();
      await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
      await user.click(screen.getByRole('button', { name: 'Expand timer' }));

      await user.click(within(screen.getByRole('dialog')).getByRole('tab', { name: 'Settings' }));
      expect(screen.getByRole('heading', { name: 'Timer settings' })).toBeInTheDocument();
    });

    // It works with no run too, so it stays, ready to start again (#3067); the dock goes.
    it('stays open, ready to start again, when the session ends', async () => {
      const user = userEvent.setup();
      await renderHarness();
      await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
      await user.click(screen.getByRole('button', { name: 'Expand timer' }));

      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End timer' }));

      expect(within(screen.getByRole('dialog')).getByText('Ready')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Expand timer' })).not.toBeInTheDocument();
    });

    it('hands focus to the sheet’s Start when the session ends, since End timer is disabled', async () => {
      const user = userEvent.setup();
      await renderHarness();
      await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
      await user.click(screen.getByRole('button', { name: 'Expand timer' }));

      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End timer' }));

      expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Start' })).toHaveFocus();
    });

    it('closes onto the page’s start button once the session has ended, since the dock is gone', async () => {
      const user = userEvent.setup();
      await renderHarness();
      await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
      await user.click(screen.getByRole('button', { name: 'Expand timer' }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End timer' }));

      await user.keyboard('{Escape}');
      expect(screen.getByRole('button', { name: 'Start timed workout' })).toHaveFocus();
    });

    it('takes focus back when the page moves it outside the sheet', async () => {
      const user = userEvent.setup();
      await renderHarness();
      await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
      await user.click(screen.getByRole('button', { name: 'Expand timer' }));

      act(() => screen.getByRole('button', { name: 'Start timed workout' }).focus());

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Back to workout/ })).toHaveFocus();
    });
  });

  it('builds the column’s session queue only once it is opened (#3067)', async () => {
    const user = userEvent.setup();
    render(
      <WorkoutTimerProvider lifts={LIFTS} program="531" macrocycleNum={1} workoutNum={1} column>
        <StartButton />
      </WorkoutTimerProvider>,
    );
    await settleTimerStorage();
    await user.click(screen.getByRole('button', { name: 'Start timed workout' }));
    const dock = screen.getByRole('region', { name: 'Workout timer' });
    expect(within(dock).queryByRole('list')).not.toBeInTheDocument();

    await user.click(within(dock).getByText('Session queue'));
    expect(within(dock).getByRole('list')).toBeInTheDocument();
  });

  it('leaves focus where it is when the page loads', async () => {
    await renderHarness();
    expect(document.body).toHaveFocus();
  });

  describe('a lift stored under an id (#1811)', () => {
    /** One planned lift stored as `lift`, mapped as the workout pages map it. */
    function storedAs(lift: string): TimerLiftPlan[] {
      return toTimerLiftPlans(
        [
          {
            lift,
            tm: 200,
            activationMovement: undefined,
            plannedSets: [{ type: 'work', setLabel: 'Set 1', weight: 150, reps: 5 }],
          },
        ],
        'lbs',
        [{ id: 'custom-lift-7f3a', name: 'Landmine Press', classification: 'compound' }],
        null,
      );
    }

    it.each([
      ['a custom lift', 'custom-lift-7f3a', 'Landmine Press'],
      ['a catalog lift', 'barbell-row', 'Barbell Row'],
    ])('shows %s by its name in the dock and the sheet', async (_kind, stored, name) => {
      const user = userEvent.setup();
      render(<Harness lifts={storedAs(stored)} />);
      await settleTimerStorage();
      await user.click(screen.getByRole('button', { name: 'Start timed workout' }));

      // The dock's text: its phase, its countdown and the current-set line.
      const dock = screen.getByRole('region', { name: 'Workout timer' });
      expect(dock).toHaveTextContent(`${name} — Get ready: Set 1`);
      expect(dock).not.toHaveTextContent(stored);

      await user.click(screen.getByRole('button', { name: 'Expand timer' }));
      const sheet = screen.getByRole('dialog', { name: 'Workout timer' });
      expect(within(sheet).getByText(name, { exact: true, selector: 'p' })).toBeInTheDocument();
      expect(sheet).not.toHaveTextContent(stored);
    });
  });
});
