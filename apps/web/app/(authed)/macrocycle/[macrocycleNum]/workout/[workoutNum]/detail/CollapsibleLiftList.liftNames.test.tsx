import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TimerLiftPlan } from '@lifting-logbook/core';
import WorkoutTimerProvider from '@/components/timer/WorkoutTimerProvider';
import { moveRow, plannedRowIds } from '@lifting-logbook/view-models/focusWorkout';
import CollapsibleLiftList, { type LiftDetail, type LiftListRow } from './CollapsibleLiftList';

jest.mock('@/lib/timerAlerts', () => ({
  playSound: jest.fn(),
  supportsAudioSession: jest.fn(() => false),
  buzz: jest.fn(),
  requestWakeLock: jest.fn(async () => null),
  releaseWakeLock: jest.fn(async () => undefined),
}));

// A lift stored on its program row under a custom lift's id (#1291) and one under a catalog id
// (#1118), which the detail page lists by name (#1780).
const CUSTOM_ID = 'custom-lift-7f3a';
const CUSTOM_LIFTS = [{ id: CUSTOM_ID, name: 'Landmine Press' }];

function detail(lift: string): LiftDetail {
  return {
    lift,
    tm: 100,
    activationMovement: undefined,
    warmUpCount: 0,
    workCount: 1,
    plannedSets: [{ type: 'work', setLabel: 'Set 1', weight: 80, reps: 5 }],
  };
}

function timerLift(lift: string): TimerLiftPlan {
  return { lift, tm: 'TM: 100 lbs', sets: [{ type: 'work', setLabel: 'Set 1', spec: '5 × 80 lbs' }] };
}

const LIFT_DETAILS = [detail(CUSTOM_ID), detail('barbell-row')];

function renderList(rows?: LiftListRow[]) {
  return render(
    <WorkoutTimerProvider
      lifts={[timerLift(CUSTOM_ID), timerLift('barbell-row')]}
      program="531"
      macrocycleNum={1}
      workoutNum={1}
    >
      <CollapsibleLiftList
        liftDetails={LIFT_DETAILS}
        customLifts={CUSTOM_LIFTS}
        macrocycleNum={1}
        workoutNum={1}
        unit="lbs"
        {...(rows && { rows })}
        reorder={{ onMove: (from, to) => moveRow(plannedRowIds(LIFT_DETAILS.map((d) => d.lift)), from, to) }}
      />
    </WorkoutTimerProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
});

it('makes each lift a heading that holds its expand button (#2398)', () => {
  renderList();
  const heading = screen.getByRole('heading', { level: 3, name: /^Landmine Press/ });
  expect(within(heading).getByRole('button', { name: /^Landmine Press/ })).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(2);
});

describe('CollapsibleLiftList — a row header’s accessible name (#1835)', () => {
  it('separates the lift name, its training max and its set summary', () => {
    renderList();

    // jsdom puts a space before each hidden comma, where a browser may not; the parts are what count.
    expect(
      screen.getByRole('button', { name: /^Landmine Press ?, Training max: 100 lbs ?, 1 working$/ }),
    ).toBeInTheDocument();
  });

  // A browser tool that reads text rather than the accessibility tree showed the chevron first
  // ("›Squat, …"); a screen reader must not hear it, open or closed (#2806).
  it('leaves the decorative chevron out of the name, closed and open', async () => {
    const user = userEvent.setup();
    renderList();
    const button = screen.getByRole('button', { name: /^Landmine Press/ });
    const heading = screen.getByRole('heading', { level: 3, name: /^Landmine Press/ });
    for (const el of [button, heading]) expect(el).not.toHaveAccessibleName(/[›⌄]/);

    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    for (const el of [button, heading]) expect(el).not.toHaveAccessibleName(/[›⌄]/);
  });
});

it('writes a set as the logger does, its weight before its reps (#2486)', async () => {
  renderList();
  await userEvent.setup().click(screen.getByRole('button', { name: /^Landmine Press/ }));
  expect(screen.getAllByText('80 lbs × 5').length).toBeGreaterThan(0);
});

describe('CollapsibleLiftList — a lift stored under an id (#1780)', () => {
  it('shows a custom lift by its name, in the list and its move and timer labels', () => {
    renderList();
    const [first] = screen.getAllByRole('listitem');
    if (!first) throw new Error('expected a lift item');

    expect(within(first).getByRole('button', { name: /^Landmine Press/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move Landmine Press down' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start timer at Landmine Press Set 1' })).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(CUSTOM_ID))).not.toBeInTheDocument();
  });

  it('shows a catalog id by the catalog name, in the same places', () => {
    renderList();
    const [, second] = screen.getAllByRole('listitem');
    if (!second) throw new Error('expected two lift items');

    expect(within(second).getByRole('button', { name: /^Barbell Row/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move Barbell Row up' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start timer at Barbell Row Set 1' })).toBeInTheDocument();
  });

  it('announces a move by the name', async () => {
    renderList();
    await userEvent.click(screen.getByRole('button', { name: 'Move Landmine Press down' }));

    expect(screen.getByText('Landmine Press moved to position 2 of 2')).toBeInTheDocument();
  });

  it('keeps the stored lift in the History link, which the history page looks up', () => {
    renderList();
    const links = screen.getAllByRole('link', { name: /History/ }).map((link) => link.getAttribute('href'));

    expect(links).toEqual([
      `/macrocycle/1/workout/1/detail/${CUSTOM_ID}`,
      '/macrocycle/1/workout/1/detail/barbell-row',
    ]);
  });

  it('names a focus row stored under a custom lift’s id', () => {
    renderList([
      {
        kind: 'focus',
        id: 'focus-row',
        timerIndex: 0,
        lift: CUSTOM_ID,
        summary: '3 × 10–12',
        groupLabel: 'Focus sets · Double progression',
        sets: 1,
        perSet: '10–12 reps @ 25 lbs',
        hint: '',
        note: null,
        area: null,
      },
    ]);

    expect(screen.getByRole('button', { name: /^Landmine Press/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start timer at Landmine Press Set 1' })).toBeInTheDocument();
  });
});

describe('CollapsibleLiftList — a grouped lift (#1876)', () => {
  it('names the superset on each of its lifts, and on no other', () => {
    render(
      <WorkoutTimerProvider lifts={[]} program="531" macrocycleNum={1} workoutNum={1}>
        <CollapsibleLiftList
          liftDetails={[
            { ...detail('Bench Press'), group: 'A', workCount: 3 },
            { ...detail('Barbell Row'), group: 'A', workCount: 2 },
            detail('Squat'),
            // A letter only one lift has groups nothing.
            { ...detail('Curl'), group: 'B' },
          ]}
          customLifts={[]}
          macrocycleNum={1}
          workoutNum={1}
          unit="lbs"
        />
      </WorkoutTimerProvider>,
    );
    const items = screen.getAllByRole('listitem');
    // As many rounds as its lift with the most working sets.
    expect(items.map((item) => within(item).queryByText('Superset A · 3 rounds') !== null)).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(screen.queryByText(/Superset B|Circuit/)).not.toBeInTheDocument();
  });
});
