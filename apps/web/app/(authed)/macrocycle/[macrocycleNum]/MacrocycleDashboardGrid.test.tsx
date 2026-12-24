import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WeekRow, WorkoutCell } from '@lifting-logbook/view-models';
import MacrocycleDashboardGrid, { groupWeeksIntoBlocks } from './MacrocycleDashboardGrid';

const weeksOf = (n: number): WeekRow[] =>
  Array.from({ length: n }, (_, i) => ({
    week: i + 1,
    workouts: [
      { workoutNum: i + 1, date: '2099-01-01', status: 'upcoming' as const, lifts: [] },
    ],
  }));

describe('groupWeeksIntoBlocks', () => {
  it('groups 5/3/1 into four 3-week blocks', () => {
    const blocks = groupWeeksIntoBlocks(weeksOf(12), 3);
    expect(blocks?.map((b) => [b.block, b.firstWeek, b.lastWeek])).toEqual([
      [1, 1, 3],
      [2, 4, 6],
      [3, 7, 9],
      [4, 10, 12],
    ]);
  });

  it('does not group one-week blocks (Leangains, RPT)', () => {
    expect(groupWeeksIntoBlocks(weeksOf(12), 1)).toBeNull();
  });

  it('does not group a program that is a single block', () => {
    expect(groupWeeksIntoBlocks(weeksOf(3), 3)).toBeNull();
  });
});

describe('MacrocycleDashboardGrid', () => {
  // #2935: a bodyweight set with nothing added is the lifter's body weight, not "0 lbs".
  it('reads a bodyweight set with no load as body weight, a loaded one as its total, and a barbell lift at its weight', () => {
    const set = (setLabel: string, weight: number) => ({ setLabel, type: 'work' as const, weight, reps: 5 });
    const cell: WorkoutCell = {
      workoutNum: 1,
      date: '2099-01-01',
      status: 'upcoming',
      lifts: [
        { name: 'Chin-up', bodyweight: true, sets: [set('Set 1', 0), set('Set 2', 225)] },
        { name: 'Squat', sets: [set('Set 1', 0)] },
      ],
    };
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={[{ week: 1, workouts: [cell] }]} unit="lbs" />);
    const chinUp = screen.getByText('Chin-up').closest('li')!;
    expect(within(chinUp).getByText('Set 1: Body weight × 5')).toBeInTheDocument();
    // A loaded one is its total, body weight included, and says so (#2935 usability test).
    expect(within(chinUp).getByText('Set 2: 225 lbs total × 5')).toBeInTheDocument();
    expect(within(screen.getByText('Squat').closest('li')!).getByText('Set 1: 0 lbs × 5')).toBeInTheDocument();
  });

  it('labels the macrocycle and links its glossary entry', () => {
    render(<MacrocycleDashboardGrid macrocycleNum={2} weeks={weeksOf(1)} unit="lbs" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Macrocycle 2' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Macrocycle progress' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'What does “Macrocycle” mean?' })).toHaveAttribute(
      'href',
      '/glossary#macrocycle',
    );
  });

  // #2198: Finish workout arrives with the workout it finished.
  it('says the workout just finished in a status message that takes focus, and nothing otherwise', () => {
    window.history.replaceState(null, '', '/macrocycle/2?finished=3');
    const { unmount } = render(<MacrocycleDashboardGrid macrocycleNum={2} weeks={weeksOf(1)} unit="lbs" finishedWorkoutNum={3} />);
    expect(screen.getByRole('status')).toHaveTextContent('Workout 3 finished.');
    expect(screen.getByRole('status')).toHaveFocus();
    unmount();

    render(<MacrocycleDashboardGrid macrocycleNum={2} weeks={weeksOf(1)} unit="lbs" />);
    expect(screen.queryByText(/finished\./)).not.toBeInTheDocument();
  });

  it('labels the quick-nav links so the current program and the catalog are distinct', () => {
    render(<MacrocycleDashboardGrid macrocycleNum={2} weeks={weeksOf(1)} unit="lbs" />);
    expect(screen.getByRole('link', { name: /Current Program/ })).toHaveAttribute(
      'href',
      '/macrocycle/2/program',
    );
    expect(screen.getByRole('link', { name: /Macrocycle Plan/ })).toHaveAttribute(
      'href',
      '/macrocycle/2/plan',
    );
    expect(screen.getByRole('link', { name: /Program Catalog/ })).toHaveAttribute(
      'href',
      '/programs',
    );
  });

  // #2556: Focus work was reachable only from Programs.
  it('links to Focus work in one click', () => {
    render(<MacrocycleDashboardGrid macrocycleNum={2} weeks={weeksOf(1)} unit="lbs" />);
    expect(screen.getByRole('link', { name: /Focus Work/ })).toHaveAttribute('href', '/programs/focus');
  });

  it('groups weeks under mesocycle headings when mesocycles are longer than a week', () => {
    render(
      <MacrocycleDashboardGrid
        macrocycleNum={1}
        weeks={weeksOf(6)}
        unit="lbs"
        mesocycleWeeks={3}
      />,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Mesocycle 1 · Weeks 1–3' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Mesocycle 2 · Weeks 4–6' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'What does “Mesocycle” mean?' })).toHaveLength(2);
    // Each week is a heading under its mesocycle's, holding the week's toggle (#1963).
    const week4 = screen.getByRole('heading', { level: 3, name: 'Week 4' });
    expect(within(week4).getByRole('button', { name: 'Week 4' })).toBeInTheDocument();
  });

  it('keeps a flat week list for one-week blocks', () => {
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={weeksOf(3)} unit="lbs" />);
    expect(screen.queryByRole('heading', { name: /Mesocycle/ })).toBeNull();
    expect(screen.getAllByRole('heading', { level: 2, name: /^Week \d/ })).toHaveLength(3);
    expect(screen.getAllByRole('button', { name: /Week \d/ })).toHaveLength(3);
  });

  it('shows the current week’s Planned and Done sets, and notes sets it couldn’t place (#1019)', () => {
    const volume = (chest: number) => ({
      week: 1,
      counts: chest > 0 ? [{ key: 'Chest', sets: chest }] : [],
      uncounted: [],
    });
    const weeks: WeekRow[] = [
      {
        week: 1,
        workouts: [{ workoutNum: 1, date: '2099-01-01', status: 'upcoming', lifts: [] }],
        volume: {
          planned: { muscles: volume(6), patterns: { week: 1, counts: [{ key: 'Horizontal Push', sets: 6 }], uncounted: [] } },
          done: { muscles: volume(3), patterns: { week: 1, counts: [{ key: 'Horizontal Push', sets: 3 }], uncounted: [] } },
        },
      },
    ];
    render(
      <MacrocycleDashboardGrid
        macrocycleNum={1}
        weeks={weeks}
        unit="lbs"
        unlistedLogged={[{ workoutNum: 7, sets: 1 }]}
        volumeNotes={{ customLiftsFailed: true }}
      />,
    );

    const table = screen.getByRole('table', { name: 'Week 1 working sets by muscle group' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Muscle', 'Planned', 'Done']);
    expect(within(table).getByRole('row', { name: /Chest/ })).toHaveTextContent(/Chest\s*6\s*3/);
    expect(screen.getByText(/workout 7 \(1 set logged\)/)).toBeInTheDocument();
    expect(screen.getByText(/custom lifts didn’t load/)).toBeInTheDocument();
  });
});

describe('the current week (#1976)', () => {
  const weeksWith = (...statuses: WorkoutCell['status'][]): WeekRow[] =>
    statuses.map((status, i) => ({
      week: i + 1,
      workouts: [{ workoutNum: i + 1, date: '2026-01-01', status, lifts: [] }],
    }));

  it('says in words which week is current: the first with a workout still to do', () => {
    render(
      <MacrocycleDashboardGrid macrocycleNum={1} weeks={weeksWith('completed', 'missed', 'upcoming', 'upcoming')} unit="lbs" />,
    );
    expect(screen.getByRole('button', { name: 'Week 3 Current week' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByText('Current week')).toHaveLength(1);
  });

  it('calls no week current when no workout is left to do, and still opens the last', () => {
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={weeksWith('completed', 'skipped', 'completed')} unit="lbs" />);
    expect(screen.queryByText('Current week')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Week 3' })).toHaveAttribute('aria-expanded', 'true');
  });

  // #2926: a macrocycle whose dates have all passed opened on its last week, hiding workout 1.
  // spec: requirement-261
  it('opens the week of the first missed workout when none is upcoming, with its Day cards showing', () => {
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={weeksWith('completed', 'missed', 'missed')} unit="lbs" />);
    expect(screen.queryByText('Current week')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Week 2' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Week 3' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('link', { name: 'Start Logging, 2026-01-01' })).toHaveAttribute('href', '/macrocycle/1/workout/2');
  });

  it('opens week 1 when workout 1 is the next to do, missed or upcoming, and none after it is upcoming', () => {
    for (const status of ['missed', 'upcoming'] as const) {
      const { unmount } = render(
        <MacrocycleDashboardGrid macrocycleNum={1} weeks={weeksWith(status, 'missed', 'missed')} unit="lbs" />,
      );
      expect(screen.getByRole('button', { name: /^Week 1/ })).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('link', { name: 'Details, 2026-01-01' })).toHaveAttribute(
        'href',
        '/macrocycle/1/workout/1/detail',
      );
      unmount();
    }
  });

  it('says what a missed workout does to training maxes, in an open week that has one (#1963)', async () => {
    const user = userEvent.setup();
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={weeksWith('missed', 'upcoming')} unit="lbs" />);
    expect(screen.queryByText(/doesn’t change your training maxes/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Week 1' }));
    expect(screen.getByText(/A missed workout doesn’t change your training maxes/)).toBeInTheDocument();
  });

  it('names its row of links (#1963)', () => {
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={weeksWith('upcoming')} unit="lbs" />);
    const nav = screen.getByRole('navigation', { name: 'Macrocycle pages' });
    expect(within(nav).getByRole('link', { name: /Macrocycle Plan/ })).toBeInTheDocument();
  });
});

describe('the day of the program on each workout card (#1848)', () => {
  it('leads a card with its day of the program, and a card with none with its date', () => {
    const weeks: WeekRow[] = [
      {
        week: 2,
        workouts: [
          { workoutNum: 4, dayNumber: 1, date: '2099-01-08', status: 'upcoming', lifts: [] },
          { workoutNum: 5, date: '2099-01-10', status: 'upcoming', lifts: [] },
        ],
      },
    ];
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={weeks} unit="lbs" />);

    // The week's cards are articles; the Up next card (#3057) links workout 4's details too.
    const card = (n: number) =>
      screen
        .getAllByRole('link')
        .map((l) => l.closest('article'))
        .find((a) => a?.querySelector(`a[href="/macrocycle/1/workout/${n}/detail"]`));
    expect(card(4)).toHaveTextContent(/^Day 1 · 2099-01-08/);
    expect(card(5)).toHaveTextContent(/^2099-01-10/);
    expect(card(5)).not.toHaveTextContent(/Day \d/);
  });
});

// #2941: heading navigation reaches each workout, one level below its week.
// spec: requirement-277
describe('each workout card’s heading (#2941)', () => {
  const weeks: WeekRow[] = [
    {
      week: 1,
      workouts: [
        { workoutNum: 1, dayNumber: 1, date: '2099-01-05', status: 'upcoming', lifts: [] },
        { workoutNum: 2, date: '2099-01-07', status: 'upcoming', lifts: [] },
      ],
      // The week's set counts follow its cards, under a heading of their own.
      volume: {
        planned: {
          muscles: { week: 1, counts: [{ key: 'Chest', sets: 6 }], uncounted: [] },
          patterns: { week: 1, counts: [{ key: 'Horizontal Push', sets: 6 }], uncounted: [] },
        },
        done: {
          muscles: { week: 1, counts: [], uncounted: [] },
          patterns: { week: 1, counts: [], uncounted: [] },
        },
      },
    },
    { week: 2, workouts: [{ workoutNum: 3, dayNumber: 1, date: '2099-01-12', status: 'upcoming', lifts: [] }] },
  ];

  it('is an h3 under an h2 week when weeks aren’t grouped', () => {
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={weeks} unit="lbs" />);

    expect(screen.getByRole('heading', { level: 2, name: /^Week 1\b/ })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Day 1 · 2099-01-05',
      '2099-01-07',
      'Working sets',
    ]);
  });

  it('is an h4 under an h3 week when weeks are grouped into mesocycles', () => {
    // Two 2-week mesocycles: a single block isn't grouped.
    const fourWeeks: WeekRow[] = [
      ...weeks,
      { week: 3, workouts: [{ workoutNum: 4, date: '2099-01-19', status: 'upcoming', lifts: [] }] },
      { week: 4, workouts: [{ workoutNum: 5, date: '2099-01-26', status: 'upcoming', lifts: [] }] },
    ];
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={fourWeeks} unit="lbs" mesocycleWeeks={2} />);

    expect(screen.getByRole('heading', { level: 3, name: /^Week 1\b/ })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual([
      'Day 1 · 2099-01-05',
      '2099-01-07',
      'Working sets',
    ]);
  });
});

// #2871: a workout starts from its card, without opening its details first.
// spec: requirement-255
describe('starting a workout from its card (#2871)', () => {
  const weeks: WeekRow[] = [
    {
      week: 1,
      workouts: [
        { workoutNum: 1, dayNumber: 1, date: '2026-01-05', status: 'completed', lifts: [] },
        { workoutNum: 2, dayNumber: 2, date: '2026-01-07', status: 'missed', lifts: [] },
        { workoutNum: 3, dayNumber: 3, date: '2026-01-09', status: 'skipped', lifts: [] },
        { workoutNum: 4, date: '2099-01-11', status: 'upcoming', lifts: [] },
      ],
    },
  ];

  it('offers Start Logging on every upcoming or missed card, and none on a completed or skipped one', () => {
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={weeks} unit="lbs" />);

    // The week grid's cards; the Up next card's link (#3057) is tested on its own below.
    const starts = screen.getAllByRole('link', { name: /^Start Logging, (?!up next)/ });
    expect(starts.map((l) => [l.getAttribute('href'), l.getAttribute('aria-label')])).toEqual([
      ['/macrocycle/1/workout/2', 'Start Logging, Day 2 · 2026-01-07'],
      ['/macrocycle/1/workout/4', 'Start Logging, 2099-01-11'],
    ]);
  });

  it('links every card to its details by a name that says which workout', () => {
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={weeks} unit="lbs" />);

    expect(screen.getByRole('link', { name: 'Details, Day 1 · 2026-01-05' })).toHaveAttribute(
      'href',
      '/macrocycle/1/workout/1/detail',
    );
    expect(screen.getByRole('link', { name: 'Details, Day 3 · 2026-01-09' })).toHaveAttribute(
      'href',
      '/macrocycle/1/workout/3/detail',
    );
    expect(screen.getByRole('link', { name: 'Details, 2099-01-11' })).toHaveAttribute(
      'href',
      '/macrocycle/1/workout/4/detail',
    );
  });

  // spec: requirement-265
  it('puts a card’s links above its sets, so a long day needs no scroll to start (#2934)', () => {
    const longDay: WeekRow[] = [
      {
        week: 1,
        workouts: [
          {
            workoutNum: 1,
            dayNumber: 1,
            date: '2099-01-05',
            status: 'upcoming',
            lifts: [
              {
                name: 'Squat',
                sets: [
                  { type: 'warmup', setLabel: 'W1', weight: 135, reps: 5 },
                  { type: 'work', setLabel: '1', weight: 225, reps: 5 },
                ],
              },
            ],
          },
        ],
      },
    ];
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={longDay} unit="lbs" />);

    const start = screen.getByRole('link', { name: 'Start Logging, Day 1 · 2099-01-05' });
    const details = screen.getByRole('link', { name: 'Details, Day 1 · 2099-01-05' });
    const firstSet = screen.getByText(/^W1:/);
    for (const link of [start, details]) {
      expect(link.compareDocumentPosition(firstSet) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('nests no link or button inside another', () => {
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={weeks} unit="lbs" />);

    for (const control of [...screen.getAllByRole('link'), ...screen.getAllByRole('button')]) {
      expect(control.parentElement?.closest('a, button')).toBeNull();
    }
  });
});

// spec: requirement-276
describe('the Up next card (#3057)', () => {
  const cell = (workoutNum: number, status: WorkoutCell['status'], lifts: string[] = []): WorkoutCell => ({
    workoutNum,
    dayNumber: ((workoutNum - 1) % 3) + 1,
    date: `2026-01-0${workoutNum}`,
    status,
    lifts: lifts.map((name) => ({ name, sets: [] })),
  });
  const twoWeeks = (...statuses: WorkoutCell['status'][]): WeekRow[] => [
    { week: 1, workouts: statuses.slice(0, 3).map((s, i) => cell(i + 1, s, ['Squat', 'Bench Press'])) },
    { week: 2, workouts: statuses.slice(3).map((s, i) => cell(i + 4, s, ['Deadlift', 'Overhead Press'])) },
  ];
  const upNext = () => screen.getByRole('region', { name: 'Up next' });

  it('names the first upcoming workout and its lifts, and links its logger and details', () => {
    render(
      <MacrocycleDashboardGrid
        macrocycleNum={2}
        weeks={twoWeeks('completed', 'completed', 'completed', 'upcoming', 'upcoming')}
        unit="lbs"
      />,
    );
    const card = upNext();
    expect(within(card).getByText('Day 1 ·')).toBeInTheDocument();
    expect(within(card).getByText('2026-01-04')).toBeInTheDocument();
    expect(within(card).getByText('Deadlift · Overhead Press')).toBeInTheDocument();
    expect(within(card).getByText('Upcoming')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Start Logging, up next, Day 1 · 2026-01-04' })).toHaveAttribute(
      'href',
      '/macrocycle/2/workout/4',
    );
    expect(within(card).getByRole('link', { name: 'Details, up next, Day 1 · 2026-01-04' })).toHaveAttribute(
      'href',
      '/macrocycle/2/workout/4/detail',
    );
  });

  it('names a lift the day repeats once, in the order the day first lists it', () => {
    const day = cell(1, 'upcoming', ['Squat', 'Bench Press', 'Squat']);
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={[{ week: 1, workouts: [day] }]} unit="lbs" />);
    expect(within(upNext()).getByText('Squat · Bench Press')).toBeInTheDocument();
  });

  it('says Today when the workout is today’s, and not otherwise', () => {
    const { unmount } = render(
      <MacrocycleDashboardGrid macrocycleNum={1} weeks={twoWeeks('completed', 'upcoming')} unit="lbs" today="2026-01-02" />,
    );
    expect(within(upNext()).getByText('Today ·')).toBeInTheDocument();
    unmount();
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={twoWeeks('completed', 'upcoming')} unit="lbs" today="2026-01-01" />);
    expect(within(upNext()).queryByText('Today ·')).not.toBeInTheDocument();
  });

  it('sits above the progress bar and the week grid', () => {
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={twoWeeks('completed', 'upcoming')} unit="lbs" />);
    const card = upNext();
    const follows = (el: Element) => card.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(follows(screen.getByRole('progressbar'))).toBeTruthy();
    expect(follows(screen.getByRole('button', { name: /^Week 1/ }))).toBeTruthy();
  });

  it('offers an upcoming workout ahead of an earlier missed one', () => {
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={twoWeeks('missed', 'upcoming')} unit="lbs" />);
    expect(within(upNext()).getByRole('link', { name: /^Start Logging, up next/ })).toHaveAttribute(
      'href',
      '/macrocycle/1/workout/2',
    );
  });

  it('with none upcoming, offers the first missed workout and marks it Missed', () => {
    render(
      <MacrocycleDashboardGrid macrocycleNum={1} weeks={twoWeeks('completed', 'skipped', 'missed', 'missed')} unit="lbs" />,
    );
    const card = upNext();
    expect(within(card).getByText('Missed')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /^Start Logging, up next/ })).toHaveAttribute(
      'href',
      '/macrocycle/1/workout/3',
    );
  });

  it('is not shown when every workout is done or skipped', () => {
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={twoWeeks('completed', 'skipped', 'completed')} unit="lbs" />);
    expect(screen.queryByRole('region', { name: 'Up next' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Start Logging/ })).not.toBeInTheDocument();
  });

  it('gives its links names apart from the same workout’s links in its week', () => {
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={twoWeeks('completed', 'upcoming')} unit="lbs" />);
    expect(screen.getByRole('link', { name: 'Start Logging, up next, Day 2 · 2026-01-02' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start Logging, Day 2 · 2026-01-02' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Details, up next, Day 2 · 2026-01-02' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Details, Day 2 · 2026-01-02' })).toBeInTheDocument();
  });
});
