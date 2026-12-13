import { render, screen, within } from '@testing-library/react';
import type { WeekRow } from '@lifting-logbook/view-models';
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

  it('groups weeks under block headings when mesocycles are longer than a week', () => {
    render(
      <MacrocycleDashboardGrid
        macrocycleNum={1}
        weeks={weeksOf(6)}
        unit="lbs"
        mesocycleWeeks={3}
      />,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Block 1 · Weeks 1–3' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Block 2 · Weeks 4–6' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'What does “Mesocycle” mean?' })).toHaveLength(2);
    // Week toggles are unchanged inside the blocks.
    expect(screen.getByRole('button', { name: /Week 4/ })).toBeInTheDocument();
  });

  it('keeps a flat week list for one-week blocks', () => {
    render(<MacrocycleDashboardGrid macrocycleNum={1} weeks={weeksOf(3)} unit="lbs" />);
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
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

    const card = (n: number) =>
      screen.getAllByRole('link').find((l) => l.getAttribute('href') === `/macrocycle/1/workout/${n}/detail`);
    expect(card(4)).toHaveTextContent(/^Day 1 · 2099-01-08/);
    expect(card(5)).toHaveTextContent(/^2099-01-10/);
    expect(card(5)).not.toHaveTextContent(/Day \d/);
  });
});
