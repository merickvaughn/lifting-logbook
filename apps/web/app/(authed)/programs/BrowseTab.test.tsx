import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import BrowseTab from './BrowseTab';
import { PROGRAMS, type Goal } from '@lifting-logbook/view-models';

// BrowseTab statically imports SwitchProgramDialog, which transitively pulls in
// the server-only `./actions` module (switchProgram). The dialog only renders
// after a "Choose This Program" click and is not under test here, so stub it to
// keep this a pure client render of the filter/availability UI.
jest.mock('./SwitchProgramDialog', () => ({
  __esModule: true,
  default: () => null,
}));

describe('BrowseTab — availability toggle', () => {
  it('hides unavailable programs by default and reveals them via the toggle', async () => {
    const user = userEvent.setup();
    const unavailable = PROGRAMS.find((p) => !p.available);
    if (!unavailable) throw new Error('Test setup: expected ≥1 unavailable program in PROGRAMS');

    render(<BrowseTab activeProgram={null} workoutSchedule={null} />);

    // Hidden by default (the availability filter defaults on).
    expect(screen.queryByText(unavailable.name)).not.toBeInTheDocument();

    const toggle = screen.getByRole('button', { name: /show coming soon/i });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(unavailable.name)).toBeInTheDocument();
  });

  it('keeps available programs visible regardless of toggle state', async () => {
    const user = userEvent.setup();
    const available = PROGRAMS.find((p) => p.available);
    if (!available) throw new Error('Test setup: expected ≥1 available program in PROGRAMS');

    render(<BrowseTab activeProgram={null} workoutSchedule={null} />);

    expect(screen.getByText(available.name)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /show coming soon/i }));
    expect(screen.getByText(available.name)).toBeInTheDocument();
  });
});

describe('BrowseTab — empty state', () => {
  it('shows the toggle-aware hint when an experience filter hides all available programs', async () => {
    const user = userEvent.setup();
    // No available program is 'advanced'. Clicking 'Advanced' leaves zero available programs
    // visible; unavailable advanced programs (Conjugate, Smolov) exist, so
    // hiddenUnavailableCount > 0 and the hint renders. ('Beginner' no longer works: the
    // Javorek complexes program is an available beginner program, #1818.)
    render(<BrowseTab activeProgram={null} workoutSchedule={null} />);

    await user.click(screen.getByRole('button', { name: /^advanced$/i }));

    expect(
      screen.getByText(/turn on.*show coming soon.*to preview/i),
    ).toBeInTheDocument();
  });
});

describe('BrowseTab — leangains availability', () => {
  it('shows leangains without enabling the coming-soon toggle', () => {
    render(<BrowseTab activeProgram={null} workoutSchedule={null} />);
    expect(screen.getByText('Leangains (Berkhan)')).toBeInTheDocument();
  });
});

describe('BrowseTab — weekly sets (#1018)', () => {
  it("shows a built-in program's weekly sets per muscle in its details", async () => {
    const user = userEvent.setup();
    render(<BrowseTab activeProgram={null} workoutSchedule={null} />);
    // The name sits in the card's header; the card is the header's parent.
    const card = screen.getByText('Leangains (Berkhan)').parentElement?.parentElement;
    if (!(card instanceof HTMLElement)) throw new Error('Test setup: no Leangains card');
    await user.click(within(card).getByRole('button', { name: 'View Details' }));
    const table = within(card).getByRole('table', { name: 'Weekly working sets by muscle group' });
    expect(within(table).getByRole('rowheader', { name: 'Chest' }).closest('tr')).toHaveTextContent('Chest9');
  });
});

describe('BrowseTab — goal coverage guard', () => {
  it('every goal has at least one available program', () => {
    // Guard: if a new goal is added to the Goal type without a matching available program,
    // this test fails loudly. Update the available set or this assertion when goals expand.
    const availableGoals = new Set(PROGRAMS.filter((p) => p.available).flatMap((p) => p.goals));
    const ALL_GOALS: Goal[] = ['strength', 'muscle-gain', 'fat-loss', 'body-composition'];
    for (const g of ALL_GOALS) {
      expect(availableGoals.has(g)).toBe(true);
    }
  });
});

// #1974: the open/closed and selected states, and the page outline, for assistive technology.
describe('BrowseTab — state and outline for assistive technology (#1974)', () => {
  function outline(): number[] {
    return screen.getAllByRole('heading').map((h) => Number(h.tagName.slice(1)));
  }
  function expectNoSkippedLevel(levels: number[]) {
    // The page's own H1 sits above this tab.
    let previous = 1;
    for (const level of levels) {
      expect(level).toBeLessThanOrEqual(previous + 1);
      previous = level;
    }
  }

  it('says whether a program’s details are open', async () => {
    const user = userEvent.setup();
    render(<BrowseTab activeProgram={null} workoutSchedule={null} />);
    const card = screen.getByRole('heading', { name: 'Leangains (Berkhan)' }).parentElement?.parentElement;
    if (!(card instanceof HTMLElement)) throw new Error('Test setup: no Leangains card');
    const toggle = within(card).getByRole('button', { name: 'View Details' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await user.click(toggle);
    const open = within(card).getByRole('button', { name: 'Hide Details' });
    expect(open).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(open.getAttribute('aria-controls') ?? '')).toBeInTheDocument();
  });

  it('describes each card’s buttons by its program, and heads the parts of its details', async () => {
    const user = userEvent.setup();
    render(<BrowseTab activeProgram={null} workoutSchedule={null} />);
    const heading = screen.getByRole('heading', { level: 3, name: 'Leangains (Berkhan)' });
    const card = heading.parentElement?.parentElement;
    if (!(card instanceof HTMLElement)) throw new Error('Test setup: no Leangains card');
    const view = within(card).getByRole('button', { name: 'View Details' });
    expect(view).toHaveAccessibleDescription('Leangains (Berkhan)');
    expect(within(card).getByRole('button', { name: 'Choose This Program' })).toHaveAccessibleDescription(
      'Leangains (Berkhan)',
    );

    await user.click(view);
    expect(within(card).getByRole('heading', { level: 4, name: 'Progression' })).toBeInTheDocument();
    expect(within(card).getByRole('heading', { level: 4, name: 'Sample Schedule' })).toBeInTheDocument();
  });

  it('says which experience level and goal are selected', async () => {
    const user = userEvent.setup();
    render(<BrowseTab activeProgram={null} workoutSchedule={null} />);
    const levels = screen.getByRole('group', { name: 'Experience level' });
    expect(within(levels).getByRole('button', { name: 'All Levels' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(levels).getByRole('button', { name: 'Beginner' })).toHaveAttribute('aria-pressed', 'false');

    await user.click(within(levels).getByRole('button', { name: 'Beginner' }));
    expect(within(levels).getByRole('button', { name: 'Beginner' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(levels).getByRole('button', { name: 'All Levels' })).toHaveAttribute('aria-pressed', 'false');

    const goals = screen.getByRole('group', { name: 'Goal' });
    const pressed = within(goals).getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true');
    expect(pressed).toHaveLength(1);
  });

  it('heads each program by name, under its tier, skipping no level', async () => {
    const user = userEvent.setup();
    render(<BrowseTab activeProgram={null} workoutSchedule={null} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Beginner' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Leangains (Berkhan)' })).toBeInTheDocument();
    expectNoSkippedLevel(outline());

    // Filtered to one level there is no tier heading, so names move up a level.
    await user.click(screen.getByRole('button', { name: 'Beginner' }));
    expect(screen.queryByRole('heading', { name: 'Beginner' })).not.toBeInTheDocument();
    expect(outline().every((level) => level === 2)).toBe(true);
  });
});
