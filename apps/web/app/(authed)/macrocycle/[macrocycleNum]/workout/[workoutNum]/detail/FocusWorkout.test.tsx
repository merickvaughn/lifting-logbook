import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FocusDayPlanResponse, FocusDayState } from '@lifting-logbook/types';
import { emptyFocusDayState } from '@lifting-logbook/types/values';
import { focusRowIds, plannedRowIds } from '@/lib/focusWorkout';
import { focusBlock, focusPlan, planGroup, planItem, poolEntry } from '@/lib/__tests__/focusPlanFixture';
import { toTimerLiftPlans } from '@/lib/timerPlan';
import WorkoutTimerProvider from '@/components/timer/WorkoutTimerProvider';
import { LIFT_CATALOG } from '@lifting-logbook/core';
import type { CustomLiftName } from '@/lib/liftNames';
import FocusWorkout from './FocusWorkout';
import type { LiftDetail } from './CollapsibleLiftList';

const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

jest.mock('@/lib/timerAlerts', () => ({
  playSound: jest.fn(),
  supportsAudioSession: jest.fn(() => false),
  buzz: jest.fn(),
  requestWakeLock: jest.fn(async () => null),
  releaseWakeLock: jest.fn(async () => undefined),
}));

jest.mock('@/lib/client-api', () => ({ saveFocusDayState: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

import { saveFocusDayState } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

const mockedSave = saveFocusDayState as unknown as jest.Mock;
const mockedLog = logClientError as unknown as jest.Mock;

const LIFT_DETAILS: LiftDetail[] = [
  {
    lift: 'Squat',
    tm: 315,
    activationMovement: undefined,
    warmUpCount: 1,
    workCount: 1,
    plannedSets: [
      { type: 'warmup', setLabel: 'Warm-up 1', weight: 135, reps: 5 },
      { type: 'work', setLabel: 'Set 1', weight: 285, reps: 5 },
    ],
  },
  {
    lift: 'Bench Press',
    tm: 285,
    activationMovement: undefined,
    warmUpCount: 0,
    workCount: 1,
    plannedSets: [{ type: 'work', setLabel: 'Set 1', weight: 255, reps: 5 }],
  },
];

const [SQUAT_ID = '', BENCH_ID = ''] = plannedRowIds(['Squat', 'Bench Press']);
const [LATERAL_ID = '', FACE_ID = ''] = focusRowIds('b-shoulders', ['Lateral Raise', 'Face Pull']);

/** jsdom has no DataTransfer; the handlers only set and read its data. */
const DRAG = { dataTransfer: { effectAllowed: '', setData: jest.fn(), getData: () => '' } };

function dayState(overrides: Partial<FocusDayState> = {}): FocusDayState {
  return { ...emptyFocusDayState(), ...overrides };
}

function renderFocus(plan: FocusDayPlanResponse = focusPlan(), liftDetails = LIFT_DETAILS, customLifts?: readonly CustomLiftName[]) {
  return render(
    <FocusWorkout
      program="5-3-1"
      macrocycleNum={1}
      workoutNum={1}
      week={2}
      unit="lbs"
      liftDetails={liftDetails}
      customLifts={customLifts}
      plan={plan}
    />,
  );
}

/** Saves run from a queue, so the request goes out a microtask after the click. */
async function expectSaved(state: FocusDayState) {
  await waitFor(() => expect(mockedSave).toHaveBeenLastCalledWith('5-3-1', 1, state, undefined));
}

/** The module headings, in the order they are on the page. */
function moduleOrder(): string[] {
  return screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent ?? '');
}

function summarySection(): HTMLElement {
  const section = screen.getByRole('heading', { name: 'Workout Summary' }).parentElement;
  if (!section) throw new Error('summary section not found');
  return section;
}

/** Lift names in one module's list, in order. */
function liftsIn(heading: string): string[] {
  const section = screen.getByRole('region', { name: heading });
  // identity-obj-proxy maps each CSS-module class to its own name.
  return Array.from(section.querySelectorAll('[data-row-id] .liftName')).map((name) => name.textContent ?? '');
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedSave.mockImplementation(async (_p: string, _w: number, body: FocusDayState) => body);
});

describe('FocusWorkout — summary', () => {
  it('shows planned and focus sets against the guide, and the time estimates', () => {
    renderFocus(focusPlan({ sets: 6, seconds: 600, budget: { sets: 9, minutes: 20 } }));

    const summary = summarySection();
    expect(within(summary).getByText('Planned').nextSibling?.textContent).toBe('3 sets');
    expect(within(summary).getByText('Focus').nextSibling?.textContent).toBe('6 sets / 9 guide');
    // Standard preset: warm-up 10 + 30 + 90, two work sets 10 + 60 + 240 → 750 s, plus 600 s of focus.
    expect(within(summary).getByText('Estimated time').nextSibling?.textContent).toBe('23 min');
    expect(within(summary).getByText('Focus time').nextSibling?.textContent).toBe('10 min / 20 guide');
  });

  it('marks focus sets and time over the guide', () => {
    renderFocus(focusPlan({ sets: 12, seconds: 1800, over: true }));
    const summary = summarySection();
    expect(within(summary).getByText('Focus').nextSibling).toHaveClass('warnText');
    expect(within(summary).getByText('Focus time').nextSibling).toHaveClass('warnText');
  });

  it('marks focus time over the guide by the seconds, as the API does, not the rounded minutes', () => {
    // 20 min 20 s rounds to "20 min", but it is over a 20-minute guide.
    renderFocus(focusPlan({ sets: 6, seconds: 1220, over: true }));
    expect(within(summarySection()).getByText('Focus time').nextSibling).toHaveClass('warnText');
  });
});

describe('FocusWorkout — priority', () => {
  it('numbers the day’s focus blocks from 1, as the focus page does (#2454)', () => {
    const back = focusBlock({ id: 'b-back', area: 'Back', priority: 4 });
    const groups = [planGroup({ block: focusBlock({ priority: 2 }) }), planGroup({ block: back, items: [planItem('Face Pull')] })];
    renderFocus(focusPlan({ groups }));
    expect(screen.getAllByText(/· priority \d/).map((line) => line.textContent?.split('· ')[1])).toEqual(['priority 1', 'priority 2']);
  });
});

describe('FocusWorkout — placement', () => {
  it('puts focus work after the planned lifts by default', () => {
    renderFocus();
    expect(moduleOrder()).toEqual(['Workout Summary', 'Planned', 'Focus work']);
    expect(liftsIn('Planned')).toEqual(['Squat, Training max: 315 lbs', 'Bench Press, Training max: 285 lbs']);
    expect(liftsIn('Focus work')).toEqual(['Lateral Raise', 'Face Pull']);
  });

  it('puts focus work first when placed before', () => {
    renderFocus(focusPlan({ dayState: dayState({ placement: 'before' }) }));
    expect(moduleOrder()).toEqual(['Workout Summary', 'Focus work', 'Planned']);
  });

  it('applies a placement change at once, saves it, and refreshes so the timer re-queues (#1060)', async () => {
    renderFocus();
    await userEvent.click(screen.getByRole('radio', { name: 'Before' }));

    expect(moduleOrder()).toEqual(['Workout Summary', 'Focus work', 'Planned']);
    await expectSaved(dayState({ placement: 'before' }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('radio', { name: 'Before' })).toHaveAttribute('aria-checked', 'true');
  });

  it('moves through the placements with the arrow keys, one tab stop for the group', async () => {
    renderFocus();
    const after = screen.getByRole('radio', { name: 'After' });
    expect(after).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('radio', { name: 'Before' })).toHaveAttribute('tabindex', '-1');

    after.focus();
    await userEvent.keyboard('{ArrowRight}');

    const interleave = screen.getByRole('radio', { name: 'Interleave' });
    expect(interleave).toHaveAttribute('aria-checked', 'true');
    expect(interleave).toHaveFocus();
    await expectSaved(dayState({ placement: 'interleave' }));

    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Before' })).toHaveAttribute('aria-checked', 'true');
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('swaps the modules when one is dragged onto the other by its grip', async () => {
    renderFocus();
    const planned = screen.getByRole('region', { name: 'Planned' });
    const focus = screen.getByRole('region', { name: 'Focus work' });

    fireEvent.dragStart(within(focus).getByTitle('Drag to move'), DRAG);
    fireEvent.drop(planned);

    expect(moduleOrder()).toEqual(['Workout Summary', 'Focus work', 'Planned']);
    expect(DRAG.dataTransfer.setData).toHaveBeenCalledWith('text/plain', 'focus');
    await expectSaved(dayState({ placement: 'before' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('ignores a drag that starts inside a module but not on its grip', () => {
    renderFocus();
    const planned = screen.getByRole('region', { name: 'Planned' });
    const focus = screen.getByRole('region', { name: 'Focus work' });

    const [historyLink] = within(planned).getAllByRole('link', { name: /History/ });
    if (!historyLink) throw new Error('expected a History link');
    fireEvent.dragStart(historyLink, DRAG);
    fireEvent.drop(focus);

    expect(moduleOrder()).toEqual(['Workout Summary', 'Planned', 'Focus work']);
    expect(mockedSave).not.toHaveBeenCalled();
  });

  it('interleaves a focus lift after each planned lift, tagged with its area', () => {
    renderFocus(focusPlan({ dayState: dayState({ placement: 'interleave' }) }));

    expect(moduleOrder()).toEqual(['Workout Summary', 'Today’s order', 'Focus controls for today']);
    expect(liftsIn('Today’s order')).toEqual([
      'Squat, Training max: 315 lbs',
      'Lateral Raise, Shoulders',
      'Bench Press, Training max: 285 lbs',
      'Face Pull, Shoulders',
    ]);
    expect(screen.queryByText(/together/)).not.toBeInTheDocument();
    // The focus block's controls stay reachable without a list of their own.
    expect(screen.getByRole('combobox', { name: 'How lifts are chosen today for Shoulders' })).toBeInTheDocument();
  });

  it('reorders with the arrow buttons and saves the order', async () => {
    renderFocus(focusPlan({ dayState: dayState({ placement: 'interleave' }) }));
    expect(screen.getByRole('button', { name: 'Move Squat up' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Move Lateral Raise up' }));

    await expectSaved(dayState({ placement: 'interleave', order: [LATERAL_ID, SQUAT_ID, BENCH_ID, FACE_ID] }));
    expect(liftsIn('Today’s order')[0]).toBe('Lateral Raise, Shoulders');
    // The timer queues lifts in this order, so the page re-plans (#1060).
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  it('keeps keyboard focus on the moved row, and announces where it went', async () => {
    renderFocus(focusPlan({ dayState: dayState({ placement: 'interleave' }) }));

    await userEvent.click(screen.getByRole('button', { name: 'Move Lateral Raise up' }));

    // At the top its ↑ is disabled, so focus goes to its ↓ rather than to <body>.
    expect(screen.getByRole('button', { name: 'Move Lateral Raise up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Lateral Raise down' })).toHaveFocus();
    expect(screen.getByText('Lateral Raise moved to position 1 of 4')).toBeInTheDocument();
  });

  it('keeps a superset together when interleaving, and moves it as one (#2462)', async () => {
    const superset = LIFT_DETAILS.map((d) => ({ ...d, group: 'A' }));
    renderFocus(focusPlan({ dayState: dayState({ placement: 'interleave' }) }), superset);
    const names = () => liftsIn('Today’s order').map((text) => text.split(',')[0]);
    expect(names()).toEqual(['Squat', 'Bench Press', 'Lateral Raise', 'Face Pull']);
    expect(screen.getByText(/Superset A stays together, so other lifts go before or after it\./)).toBeInTheDocument();

    // Inside the group a lift moves on its own; the arrow out of it names the group it takes along.
    expect(screen.getByRole('button', { name: 'Move Squat down' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Move Superset A down' }));

    expect(names()).toEqual(['Lateral Raise', 'Squat', 'Bench Press', 'Face Pull']);
    expect(screen.getByText('Superset A moved to positions 2 to 3 of 4')).toBeInTheDocument();
    await expectSaved(dayState({ placement: 'interleave', order: [LATERAL_ID, SQUAT_ID, BENCH_ID, FACE_ID] }));
  });

  it('reorders by dragging a lift onto another by its grip', async () => {
    renderFocus(focusPlan({ dayState: dayState({ placement: 'interleave' }) }));
    const section = screen.getByRole('region', { name: 'Today’s order' });
    const [first, , , fourth] = Array.from(section.querySelectorAll('[data-row-id]'));
    const grip = fourth?.querySelector('[title="Drag to reorder"]');
    if (!first || !grip) throw new Error('expected four rows with grips');

    fireEvent.dragStart(grip, DRAG);
    fireEvent.drop(first);

    expect(liftsIn('Today’s order')).toEqual([
      'Face Pull, Shoulders',
      'Squat, Training max: 315 lbs',
      'Lateral Raise, Shoulders',
      'Bench Press, Training max: 285 lbs',
    ]);
    expect(DRAG.dataTransfer.setData).toHaveBeenCalledWith('text/plain', FACE_ID);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('follows a saved order and resets it', async () => {
    const order = [BENCH_ID, FACE_ID, SQUAT_ID, LATERAL_ID];
    renderFocus(focusPlan({ dayState: dayState({ placement: 'interleave', order }) }));
    expect(liftsIn('Today’s order')[0]).toBe('Bench Press, Training max: 285 lbs');

    await userEvent.click(screen.getByRole('button', { name: 'Reset order' }));

    expect(liftsIn('Today’s order')[0]).toBe('Squat, Training max: 315 lbs');
    await expectSaved(dayState({ placement: 'interleave', order: null }));
    expect(screen.queryByRole('button', { name: 'Reset order' })).not.toBeInTheDocument();
  });

  it('renders the same lift twice in a focus block as two rows', () => {
    renderFocus(
      focusPlan({
        dayState: dayState({ placement: 'interleave' }),
        groups: [planGroup({ items: [planItem('Lateral Raise'), planItem('Lateral Raise')] })],
      }),
    );
    expect(liftsIn('Today’s order').filter((name) => name.startsWith('Lateral Raise'))).toHaveLength(2);
  });
});

describe('FocusWorkout — the timed workout (#1060)', () => {
  /** The page as the server builds it: the timer's plan from the same focus plan. */
  function renderTimed(plan: FocusDayPlanResponse) {
    return render(
      <WorkoutTimerProvider
        lifts={toTimerLiftPlans(LIFT_DETAILS, 'lbs', [], plan)}
        program="5-3-1"
        macrocycleNum={1}
        workoutNum={1}
      >
        <FocusWorkout
          program="5-3-1"
          macrocycleNum={1}
          workoutNum={1}
          week={2}
          unit="lbs"
          liftDetails={LIFT_DETAILS}
          plan={plan}
        />
      </WorkoutTimerProvider>,
    );
  }

  beforeEach(() => {
    window.localStorage.clear();
  });

  it.each(['before', 'after', 'interleave'] as const)(
    'starts each row’s own sets with focus work placed %s',
    async (placement) => {
      const user = userEvent.setup();
      renderTimed(focusPlan({ dayState: dayState({ placement }) }));

      // Expand both lifts by their headers (not their ↑ ↓ buttons, when interleaved).
      const headers = screen
        .getAllByRole('button', { name: /^(Squat|Face Pull)/ })
        .filter((button) => button.hasAttribute('aria-expanded'));
      for (const header of headers) await user.click(header);

      await user.click(screen.getByRole('button', { name: 'Start timer at Squat Set 1' }));
      expect(screen.getByText(/Squat — Get ready: Set 1 · 285 lbs × 5/)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Start timer at Face Pull Set 2' }));
      expect(screen.getByText(/Face Pull — Get ready: Set 2 · 10–12 reps @ 25 lbs/)).toBeInTheDocument();
    },
  );

  it('holds every re-planning change while a run is going, so it cannot end or move the run', async () => {
    const user = userEvent.setup();
    renderTimed(focusPlan({ dayState: dayState({ placement: 'interleave' }) }));
    expect(screen.getByRole('button', { name: 'Move Lateral Raise up' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Squat/ }));
    await user.click(screen.getByRole('button', { name: 'Start timer at Squat Set 1' }));

    expect(screen.getByRole('radio', { name: 'Before' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Move Lateral Raise up' })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'How lifts are chosen today for Shoulders' })).toBeDisabled();
    expect(screen.getByText('Focus work changes wait until the timer ends, since they reorder its queue.')).toBeInTheDocument();
    expect(mockedSave).not.toHaveBeenCalled();
  });

  it('gives a focus lift already on the list no ▶ of its own, and says why', async () => {
    const user = userEvent.setup();
    renderTimed(focusPlan({ groups: [planGroup({ items: [planItem('Lateral Raise'), planItem('Lateral Raise')] })] }));
    const focus = screen.getByRole('region', { name: 'Focus work' });

    for (const header of within(focus).getAllByRole('button', { name: /^Lateral Raise/ })) await user.click(header);

    expect(within(focus).getAllByRole('button', { name: 'Start timer at Lateral Raise Set 1' })).toHaveLength(1);
    expect(within(focus).getByText('Already on today’s list, so it runs there.')).toBeInTheDocument();
  });

  it('keeps each row on its place in the queue the server built until the page re-plans', async () => {
    // The lifter moves Lateral Raise up; until the refresh lands, the queue still has
    // Squat first, so Squat's ▶ must still start Squat.
    const user = userEvent.setup();
    renderTimed(focusPlan({ dayState: dayState({ placement: 'interleave' }) }));

    await user.click(screen.getByRole('button', { name: 'Move Lateral Raise up' }));
    expect(liftsIn('Today’s order')[0]).toBe('Lateral Raise, Shoulders');

    await user.click(screen.getByRole('button', { name: /^Squat/ }));
    await user.click(screen.getByRole('button', { name: 'Start timer at Squat Set 1' }));
    expect(screen.getByText(/Squat — Get ready: Set 1 · 285 lbs × 5/)).toBeInTheDocument();
    // Let the reorder's save and re-plan settle inside the test.
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });
});

describe('FocusWorkout — over-guide advice', () => {
  const overPlan = () =>
    focusPlan({
      sets: 12,
      seconds: 1500,
      over: true,
      suggestion: { blockId: 'b-shoulders', lift: 'Face Pull', sets: 9, seconds: 1080 },
    });

  it('suggests trimming the lowest-priority lift', () => {
    renderFocus(overPlan());
    const advice = screen.getByRole('region', { name: 'Focus guide advice' });
    expect(advice).toHaveTextContent(
      '12 of 9 sets, 25 of 20 min. Shoulders is your lowest priority; trimming Face Pull brings today to 9 sets, 18 min.',
    );
  });

  it('trims the suggested lift and re-plans the day', async () => {
    renderFocus(overPlan());
    await userEvent.click(screen.getByRole('button', { name: 'Trim Face Pull' }));

    await expectSaved(dayState({ trims: { 'b-shoulders': ['Face Pull'] } }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('trims once however often Trim is clicked while the save is in flight', async () => {
    let resolveSave: (state: FocusDayState) => void = () => undefined;
    mockedSave.mockImplementation(
      (_p: string, _w: number, body: FocusDayState) =>
        new Promise<FocusDayState>((resolve) => {
          resolveSave = () => resolve(body);
        }),
    );
    renderFocus(overPlan());
    const trim = screen.getByRole('button', { name: 'Trim Face Pull' });

    fireEvent.click(trim);
    fireEvent.click(trim);

    expect(trim).toBeDisabled();
    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(1));
    await act(async () => resolveSave(dayState()));
    expect(mockedSave).toHaveBeenCalledTimes(1);
    expect(mockedSave).toHaveBeenCalledWith('5-3-1', 1, dayState({ trims: { 'b-shoulders': ['Face Pull'] } }), undefined);
  });

  it('lists only the trims the plan applies, and undoes them', async () => {
    // Face Pull is still in the saved trims but no longer selected (another mode
    // skips it), so the plan reports no trim for it and neither does the page.
    renderFocus(
      focusPlan({
        dayState: dayState({ trims: { 'b-shoulders': ['Face Pull', 'Arnold Press'] } }),
        groups: [planGroup({ items: [planItem('Lateral Raise')], trimmed: ['Arnold Press'] })],
      }),
    );
    expect(screen.getByText(/Trimmed today: Arnold Press\./)).toBeInTheDocument();
    expect(screen.queryByText(/Trimmed today:.*Face Pull/)).not.toBeInTheDocument();
    expect(screen.getByText(/trimmed for today/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));

    await expectSaved(dayState({ trims: {} }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('keeps everything, and can bring the suggestion back', async () => {
    renderFocus(overPlan());
    await userEvent.click(screen.getByRole('button', { name: 'Keep everything' }));

    expect(screen.queryByRole('region', { name: 'Focus guide advice' })).not.toBeInTheDocument();
    expect(screen.getByText(/Over the guide; keeping everything\./)).toBeInTheDocument();
    await expectSaved(dayState({ dismissed: true }));
    expect(refresh).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Show suggestion' }));
    expect(screen.getByRole('region', { name: 'Focus guide advice' })).toBeInTheDocument();
    await expectSaved(dayState({ dismissed: false }));
  });

  it('shows no advice under the guide', () => {
    renderFocus();
    expect(screen.queryByRole('region', { name: 'Focus guide advice' })).not.toBeInTheDocument();
  });
});

describe('FocusWorkout — focus block controls', () => {
  it('overrides the selection mode for today and re-plans', async () => {
    renderFocus();
    const select = screen.getByRole('combobox', { name: 'How lifts are chosen today for Shoulders' });
    expect(select).toHaveValue('');
    expect(within(select).getByRole('option', { name: 'Focus block default (Rules)' })).toBeInTheDocument();

    await userEvent.selectOptions(select, 'rotate');
    await expectSaved(dayState({ modes: { 'b-shoulders': 'rotate' } }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('clears an override back to the focus block default', async () => {
    renderFocus(focusPlan({ dayState: dayState({ modes: { 'b-shoulders': 'fixed' } }) }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'How lifts are chosen today for Shoulders' }), '');
    await expectSaved(dayState({ modes: {} }));
  });

  // #2761: a screen reader hears what the change did once the day is re-planned.
  describe('announcing a selection change', () => {
    const props = { program: '5-3-1', macrocycleNum: 1, workoutNum: 1, week: 2, unit: 'lbs' as const, liftDetails: LIFT_DETAILS };

    it('says the new choice and the block’s totals in a status region once the re-planned day arrives', async () => {
      const { rerender } = render(<FocusWorkout {...props} plan={focusPlan()} />);
      const status = screen.getByRole('status');
      expect(status).toBeEmptyDOMElement();

      await userEvent.selectOptions(screen.getByRole('combobox', { name: 'How lifts are chosen today for Shoulders' }), 'rotate');
      await waitFor(() => expect(refresh).toHaveBeenCalled());
      // Nothing is said before the new plan, which carries the totals.
      expect(status).toBeEmptyDOMElement();

      const replanned = focusPlan({
        dayState: dayState({ modes: { 'b-shoulders': 'rotate' } }),
        groups: [planGroup({ mode: 'rotate', items: [planItem('Face Pull', 4)] })],
        sets: 4,
        seconds: 480,
      });
      rerender(<FocusWorkout {...props} plan={replanned} />);
      expect(screen.getByRole('status')).toHaveTextContent('Shoulders: Rotate today. 1 lift, 4 sets. Focus work is now 4 sets · 8 min.');
    });

    it('names the block default as the dropdown does when the override is cleared', async () => {
      const start = focusPlan({ dayState: dayState({ modes: { 'b-shoulders': 'fixed' } }) });
      const { rerender } = render(<FocusWorkout {...props} plan={start} />);
      await userEvent.selectOptions(screen.getByRole('combobox', { name: 'How lifts are chosen today for Shoulders' }), '');
      await waitFor(() => expect(refresh).toHaveBeenCalled());
      rerender(<FocusWorkout {...props} plan={focusPlan()} />);
      expect(screen.getByRole('status')).toHaveTextContent('Shoulders: Focus block default (Rules). 2 lifts, 6 sets.');
    });

    // The usability test found one line, above the placement control, off screen from the dropdown.
    it('says it under the changed block’s dropdown, and only there', async () => {
      const biceps = focusBlock({ id: 'b-biceps', series: 'b-biceps', area: 'Biceps', pool: [poolEntry('Hammer Curl')] });
      const twoBlocks = (bicepsItems = [planItem('Hammer Curl')]) =>
        focusPlan({ groups: [planGroup(), planGroup({ block: biceps, items: bicepsItems })], sets: 9, seconds: 900 });
      const { rerender } = render(<FocusWorkout {...props} plan={twoBlocks()} />);
      expect(screen.getAllByRole('status')).toHaveLength(2);

      await userEvent.selectOptions(screen.getByRole('combobox', { name: 'How lifts are chosen today for Biceps' }), 'pick');
      await waitFor(() => expect(refresh).toHaveBeenCalled());
      rerender(<FocusWorkout {...props} plan={twoBlocks([])} />);

      const [shoulders, bicepsStatus] = screen.getAllByRole('status');
      expect(shoulders).toBeEmptyDOMElement();
      expect(bicepsStatus).toHaveTextContent('Biceps: I pick today. 0 lifts, 0 sets.');
      // Next to its own dropdown: the two share the block's heading area.
      const head = screen.getByRole('heading', { name: 'Biceps' }).parentElement?.parentElement;
      expect(head).toContainElement(bicepsStatus ?? null);
      expect(head).toContainElement(screen.getByRole('combobox', { name: 'How lifts are chosen today for Biceps' }));
    });

    it('says nothing in the status region when the save fails, and the alert says why', async () => {
      mockedSave.mockRejectedValue(new Error('API down'));
      const { rerender } = render(<FocusWorkout {...props} plan={focusPlan()} />);
      await userEvent.selectOptions(screen.getByRole('combobox', { name: 'How lifts are chosen today for Shoulders' }), 'rotate');
      expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save your focus work changes. Please try again.');
      rerender(<FocusWorkout {...props} plan={focusPlan()} />);
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });
  });

  it('toggles pick chips', async () => {
    renderFocus(
      focusPlan({
        dayState: dayState({ picks: { 'b-shoulders': ['Lateral Raise'] } }),
        groups: [
          planGroup({
            mode: 'pick',
            items: [planItem('Lateral Raise')],
            suggestions: [poolEntry('Lateral Raise'), poolEntry('Face Pull')],
          }),
        ],
      }),
    );
    expect(screen.getByRole('button', { name: '✓ Lateral Raise' })).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(screen.getByRole('button', { name: '+ Face Pull' }));
    await expectSaved(dayState({ picks: { 'b-shoulders': ['Lateral Raise', 'Face Pull'] } }));
  });

  // #2702: any lift can be picked, the pool's lifts still first.
  describe('picking a lift outside the pool', () => {
    const pickPlan = (picks: string[], items = [planItem('Lateral Raise')]) =>
      focusPlan({
        dayState: dayState({ picks: { 'b-shoulders': picks } }),
        groups: [planGroup({ mode: 'pick', items, suggestions: [poolEntry('Lateral Raise'), poolEntry('Face Pull')] })],
      });
    const another = () => screen.getByRole('combobox', { name: 'Pick another lift for Shoulders today' });

    it('offers every other lift under headings: the area’s, the rest, then the lifter’s own (#2724)', () => {
      renderFocus(pickPlan(['Lateral Raise']), LIFT_DETAILS, [
        { id: 'c1', name: 'Band Pull-Apart' },
        { id: 'c2', name: 'Old Lift', archived: true },
      ]);
      const groups = [...another().querySelectorAll('optgroup')];
      expect(groups.map((group) => group.label)).toEqual(['Trains Shoulders', 'Other lifts', 'Your lifts']);
      const inGroup = (index: number) => [...(groups[index]?.querySelectorAll('option') ?? [])].map((option) => option.textContent);
      const options = within(another()).getAllByRole('option').map((option) => option.textContent);
      expect(options[0]).toBe('Another lift…');
      // The pool's two lifts are chips, so the list has every other catalog lift and the lifter's own.
      expect(options).toHaveLength(1 + LIFT_CATALOG.length - 2 + 1);
      expect(options).not.toContain('Lateral Raise');
      expect(inGroup(0)).toContain('Arnold Press');
      expect(inGroup(1)).toContain('Bench Press');
      expect(inGroup(2)).toEqual(['Band Pull-Apart']);
      expect(options).not.toContain('Old Lift');
    });

    it('says the chips are tapped to add or remove, and when nothing is picked', () => {
      renderFocus(pickPlan([], []));
      expect(screen.getByText('Nothing picked yet. Tap a lift to do it today:')).toBeInTheDocument();
      cleanup();
      renderFocus(pickPlan(['Lateral Raise']));
      expect(screen.getByText('Today (tap to add or remove):')).toBeInTheDocument();
    });

    // #2725: picking replaces the planner's choice, so the empty day says how to get it back.
    it('says how to get the planner’s choice back when nothing is picked', () => {
      renderFocus(focusPlan({ dayState: dayState({ modes: { 'b-shoulders': 'pick' } }), groups: [planGroup({ mode: 'pick', items: [] })] }));
      expect(
        screen.getByText('To let the planner choose instead, set how lifts are chosen today back to Focus block default.'),
      ).toBeInTheDocument();
      cleanup();
      // A block whose own selection is I pick has no planner's choice to go back to today.
      renderFocus(focusPlan({ groups: [planGroup({ block: focusBlock({ selection: 'pick' }), items: [] })] }));
      expect(screen.getByText(/This block is set to I pick, so the planner chooses nothing/)).toBeInTheDocument();
      cleanup();
      renderFocus(pickPlan(['Lateral Raise']));
      expect(screen.queryByText(/planner choose/)).not.toBeInTheDocument();
    });

    // #2711: a visible label the accessible name starts with.
    it('labels the selection dropdown visibly', () => {
      renderFocus();
      expect(screen.getByRole('combobox', { name: /^How lifts are chosen today/ })).toBeInTheDocument();
      expect(screen.getByText('How lifts are chosen today')).toBeVisible();
    });

    it('saves a lift chosen there as one of today’s picks', async () => {
      renderFocus(pickPlan(['Lateral Raise']));
      await userEvent.selectOptions(another(), 'Bench Press');
      await expectSaved(dayState({ picks: { 'b-shoulders': ['Lateral Raise', 'Bench Press'] } }));
    });

    it('shows it as a pressed chip that unpicks it, and says it doesn’t train the area and isn’t tracked', async () => {
      renderFocus(pickPlan(['Bench Press'], [planItem('Bench Press', 3, { offTarget: true })]));
      expect(
        screen.getByText('Bench Press doesn’t train Shoulders. Bench Press isn’t in this block’s lift pool, so the block won’t progress it or count it in its summary'),
      ).toBeInTheDocument();
      expect(within(another()).queryByRole('option', { name: 'Bench Press' })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: '✓ Bench Press' }));
      await expectSaved(dayState({ picks: { 'b-shoulders': [] } }));
    });

    it('doesn’t offer a pool lift the planner chooses by its own setting, but offers an Off one', () => {
      const pool = [
        poolEntry('Lateral Raise'),
        poolEntry('Face Pull'),
        poolEntry('Arnold Press', { include: 'rule', ruleLift: 'Overhead Press' }),
        poolEntry('Upright Row', { include: 'off' }),
      ];
      renderFocus(
        focusPlan({
          dayState: dayState({ picks: { 'b-shoulders': ['Lateral Raise'] } }),
          groups: [
            planGroup({
              block: focusBlock({ pool }),
              mode: 'pick',
              items: [planItem('Lateral Raise')],
              suggestions: [poolEntry('Lateral Raise'), poolEntry('Face Pull')],
              skipped: [{ lift: 'Arnold Press', reason: 'rule', detail: 'Overhead Press' }],
            }),
          ],
        }),
      );
      const options = within(another()).getAllByRole('option').map((option) => option.textContent ?? '');
      expect(options.some((option) => option.startsWith('Arnold Press'))).toBe(false);
      expect(options.some((option) => option.startsWith('Upright Row'))).toBe(true);
      // A pool lift isn't named as outside it.
      expect(screen.queryByText(/isn’t in this block’s lift pool/)).not.toBeInTheDocument();
    });

    it('keeps focus on the chip pressed when an earlier one is unpicked', async () => {
      renderFocus(pickPlan(['Bench Press', 'Cable Curl'], [planItem('Bench Press'), planItem('Cable Curl')]));
      const curl = screen.getByRole('button', { name: '✓ Cable Curl' });
      curl.focus();
      await userEvent.click(screen.getByRole('button', { name: '✓ Bench Press' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: '✓ Bench Press' })).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: '✓ Cable Curl' })).toBe(curl);
    });
  });

  it('explains overlap, skipped lifts and a reduced lift', () => {
    renderFocus(
      focusPlan({
        groups: [
          planGroup({
            overlap: { lifts: ['Bench Press'], mode: 'reduce' },
            items: [planItem('Lateral Raise', 2, { reducedFrom: 3 })],
            skipped: [{ lift: 'Arnold Press', reason: 'rule', detail: 'Overhead Press' }],
          }),
        ],
      }),
    );
    expect(screen.getByText('Bench Press trains shoulders today, so one set fewer per lift.')).toBeInTheDocument();
    expect(screen.getByText('Arnold Press').parentElement).toHaveTextContent(
      'Arnold Press skipped: your rule: Overhead Press is planned',
    );
    expect(screen.getByText('Reduced 3 → 2 sets: Bench Press trains shoulders today')).toBeInTheDocument();
  });

  it('says a deload week skipped the focus work, lift by lift (#2234)', () => {
    renderFocus(
      focusPlan({
        groups: [
          planGroup({
            deload: 'skip',
            items: [],
            skipped: [
              { lift: 'Lateral Raise', reason: 'deload', detail: '' },
              { lift: 'Face Pull', reason: 'deload', detail: '' },
            ],
          }),
        ],
      }),
    );
    expect(screen.getByText('Deload week, so focus work is skipped to give the week to recovery.')).toBeInTheDocument();
    expect(screen.getByText('Lateral Raise').parentElement).toHaveTextContent('Lateral Raise skipped: deload week');
    expect(screen.getByText('Face Pull').parentElement).toHaveTextContent('Face Pull skipped: deload week');
  });

  it('offers no lifts to pick when a deload week skips a pick-mode block (#2234)', () => {
    renderFocus(
      focusPlan({
        groups: [
          planGroup({
            deload: 'skip',
            mode: 'pick',
            items: [],
            suggestions: [poolEntry('Face Pull')],
            skipped: [{ lift: 'Face Pull', reason: 'deload', detail: '' }],
          }),
        ],
      }),
    );
    expect(screen.queryByText(/Tap a lift|tap to add/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Face Pull' })).not.toBeInTheDocument();
  });

  it('says a deload week halved the sets, with each lift’s count before (#2234)', () => {
    renderFocus(
      focusPlan({
        groups: [planGroup({ deload: 'reduce', items: [planItem('Lateral Raise', 2, { deloadFrom: 3 })] })],
      }),
    );
    expect(screen.getByText('Deload week, so half the sets per lift, rounded up.')).toBeInTheDocument();
    expect(screen.getByText('Deload week: 3 → 2 sets')).toBeInTheDocument();
  });

  it('adds no deload note under No change or outside a deload week (#2234)', () => {
    renderFocus(focusPlan({ groups: [planGroup({ deload: 'none' })] }));
    expect(screen.queryByText(/Deload week/)).not.toBeInTheDocument();
  });

  it('shows each focus lift’s prescription when expanded', async () => {
    renderFocus(focusPlan({ groups: [planGroup({ block: focusBlock(), items: [planItem('Lateral Raise')] })] }));
    await userEvent.click(screen.getByRole('button', { name: /Lateral Raise/ }));

    expect(screen.getByText('Focus sets · Double progression')).toBeInTheDocument();
    expect(screen.getAllByText('10–12 reps @ 25 lbs')).toHaveLength(3);
    expect(
      screen.getByText('Hit 12 on every set and the weight goes up next time. Timer: 0:10 setup · 0:45 set · 1:00 rest.'),
    ).toBeInTheDocument();
  });
});

describe('FocusWorkout — a failed save', () => {
  it('logs the error, reverts the change and says so', async () => {
    const err = new Error('API down');
    mockedSave.mockRejectedValue(err);
    renderFocus();

    await userEvent.click(screen.getByRole('radio', { name: 'Interleave' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save your focus work changes.');
    expect(mockedLog).toHaveBeenCalledWith('saveFocusDayState', err, { program: '5-3-1', macrocycleNum: 1, workoutNum: 1 });
    expect(moduleOrder()).toEqual(['Workout Summary', 'Planned', 'Focus work']);
  });

  it('does not revert a later change that saved, nor skip its re-plan, when an earlier save fails', async () => {
    // The earlier change (a re-planning mode override) fails; the later layout change
    // carries it and succeeds, so the page keeps both, re-plans, and shows no error.
    const err = new Error('flaky');
    mockedSave
      .mockImplementationOnce(async () => {
        throw err;
      })
      .mockImplementationOnce(async (_p: string, _w: number, body: FocusDayState) => body);
    renderFocus();

    fireEvent.change(screen.getByRole('combobox', { name: 'How lifts are chosen today for Shoulders' }), {
      target: { value: 'fixed' },
    });
    fireEvent.click(screen.getByRole('radio', { name: 'Before' }));

    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(2));
    expect(mockedSave).toHaveBeenLastCalledWith('5-3-1', 1, dayState({ modes: { 'b-shoulders': 'fixed' }, placement: 'before' }), undefined);
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(moduleOrder()).toEqual(['Workout Summary', 'Focus work', 'Planned']);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mockedLog).toHaveBeenCalledWith('saveFocusDayState', err, expect.any(Object));
  });
});

describe('FocusWorkout — a lift stored under an id (#1780)', () => {
  // A planned row stored under a custom lift's id (#1291), and focus work naming it and a
  // catalog id (#1118).
  const CUSTOM_ID = 'custom-lift-7f3a';
  const customDetails: LiftDetail[] = [
    {
      lift: CUSTOM_ID,
      tm: 100,
      activationMovement: undefined,
      warmUpCount: 0,
      workCount: 1,
      plannedSets: [{ type: 'work', setLabel: 'Set 1', weight: 80, reps: 5 }],
    },
  ];

  function renderNamed(plan: FocusDayPlanResponse) {
    return render(
      <FocusWorkout
        program="5-3-1"
        macrocycleNum={1}
        workoutNum={1}
        week={2}
        unit="lbs"
        liftDetails={customDetails}
        customLifts={[{ id: CUSTOM_ID, name: 'Landmine Press' }]}
        plan={plan}
      />,
    );
  }

  it('names the lifts in focus entries, skips and overlap notes', () => {
    renderNamed(
      focusPlan({
        groups: [
          planGroup({
            // The pool holds its lifts as stored, so the planned one isn't named as outside it.
            block: focusBlock({ pool: [poolEntry('barbell-row'), poolEntry('face-pull')] }),
            mode: 'pick',
            overlap: { lifts: [CUSTOM_ID], mode: 'reduce' },
            items: [planItem('barbell-row', 2, { reducedFrom: 3 })],
            suggestions: [poolEntry('barbell-row')],
            skipped: [{ lift: 'face-pull', reason: 'rule', detail: CUSTOM_ID }],
            trimmed: [CUSTOM_ID],
          }),
        ],
      }),
    );

    expect(screen.getByRole('button', { name: /^Landmine Press/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Barbell Row/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ Barbell Row' })).toBeInTheDocument();
    expect(screen.getByText('Landmine Press trains shoulders today, so one set fewer per lift.')).toBeInTheDocument();
    expect(screen.getByText('Reduced 3 → 2 sets: Landmine Press trains shoulders today')).toBeInTheDocument();
    expect(screen.getByText('Face Pull').parentElement).toHaveTextContent(
      'Face Pull skipped: your rule: Landmine Press is planned',
    );
    expect(screen.getByText(/Trimmed today: Landmine Press\./)).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(CUSTOM_ID))).not.toBeInTheDocument();
  });

  it('names the trim suggestion and saves the trim under the stored lift', async () => {
    renderNamed(
      focusPlan({
        sets: 12,
        seconds: 1500,
        over: true,
        groups: [planGroup({ items: [planItem(CUSTOM_ID)] })],
        suggestion: { blockId: 'b-shoulders', lift: CUSTOM_ID, sets: 9, seconds: 1080 },
      }),
    );
    expect(screen.getByRole('region', { name: 'Focus guide advice' })).toHaveTextContent('trimming Landmine Press');

    await userEvent.click(screen.getByRole('button', { name: 'Trim Landmine Press' }));

    await expectSaved(dayState({ trims: { 'b-shoulders': [CUSTOM_ID] } }));
  });
});
