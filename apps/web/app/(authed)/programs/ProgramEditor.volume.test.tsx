import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProgramEditor from './ProgramEditor';

// Stubbed as in ProgramEditor.group.test.tsx; nothing here saves.
jest.mock('./actions', () => ({
  createCustomProgram: jest.fn(),
  updateCustomProgram: jest.fn(),
  switchProgram: jest.fn(),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));

const MUSCLE_TABLE = 'Weekly working sets by muscle group';

function chestCells() {
  const table = screen.getByRole('table', { name: MUSCLE_TABLE });
  const row = within(table).getByRole('rowheader', { name: 'Chest' }).closest('tr');
  if (!row) throw new Error('no Chest row');
  return Array.from(row.querySelectorAll('td'), (td) => td.textContent);
}

// #1018: the editor counts the program's weekly sets as it's built.
describe('ProgramEditor — weekly sets', () => {
  it('counts the days as they are edited, grouped lifts included', async () => {
    const user = userEvent.setup();
    render(
      <ProgramEditor
        mode="new"
        activeProgram={null}
        defaultWeightIncrement={null}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    );
    // An empty day has no sets to count.
    expect(screen.queryByRole('table', { name: MUSCLE_TABLE })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), 'Bench Press');
    expect(chestCells()).toEqual(['3']);

    // A superset's sets count the same as straight sets.
    await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), 'Barbell Row');
    await user.selectOptions(screen.getByLabelText('Bench Press #1 Day 1 group'), 'A');
    await user.selectOptions(screen.getByLabelText('Barbell Row #2 Day 1 group'), 'A');
    expect(chestCells()).toEqual(['3']);

    const week2 = screen.getByLabelText('Bench Press #1 Day 1 Week 2 sets');
    await user.clear(week2);
    await user.type(week2, '5');
    expect(chestCells()).toContain('5');
  });

  // #1975: an edit's effect on the counts is announced, and focus stays in the field being edited.
  it('announces the muscle counts an edit changed, without moving focus', async () => {
    const user = userEvent.setup();
    render(
      <ProgramEditor
        mode="new"
        activeProgram={null}
        defaultWeightIncrement={null}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    );
    const said = () => screen.getAllByRole('status').map((el) => el.textContent ?? '');
    expect(said().filter((text) => text.startsWith('Weekly sets'))).toEqual([]);
    const regionsBefore = screen.getAllByRole('status');

    await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), 'Bench Press');
    await waitFor(() => expect(said()).toContainEqual(expect.stringMatching(/^Weekly sets: Chest: was 0, now 3;/)));
    // The first lift is read from the region that was already in the page, not a new one (#1975 review).
    const speaking = screen.getAllByRole('status').find((el) => el.textContent?.startsWith('Weekly sets'));
    expect(regionsBefore).toContain(speaking);

    const week2 = screen.getByLabelText('Bench Press #1 Day 1 Week 2 sets');
    await user.clear(week2);
    await user.type(week2, '5');
    await waitFor(() =>
      expect(said()).toContainEqual(
        expect.stringMatching(/^Weekly sets: Chest, Week 2: was 3, now 5; Front Delts, Week 2: was 1\.5, now 2\.5; Triceps, Week 2: was 1\.5, now 2\.5\.$/),
      ),
    );
    expect(week2).toHaveFocus();

    // Emptying the program says so in one line rather than listing every muscle (usability re-run).
    await user.click(screen.getByRole('button', { name: 'Remove Bench Press #1 from Day 1' }));
    await waitFor(() => expect(said()).toContain('Weekly sets: every muscle is now at 0.'));
  });

  // #1975 usability: typing "10" was first announced as a change to 1.
  it('announces a typed number once typing pauses, not each keystroke', async () => {
    const user = userEvent.setup();
    render(
      <ProgramEditor
        mode="new"
        activeProgram={null}
        defaultWeightIncrement={null}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    );
    const said = () => screen.getAllByRole('status').map((el) => el.textContent ?? '');
    await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), 'Bench Press');
    await waitFor(() => expect(said()).toContainEqual(expect.stringMatching(/^Weekly sets: Chest: was 0, now 3;/)));

    const week2 = screen.getByLabelText('Bench Press #1 Day 1 Week 2 sets');
    await user.clear(week2);
    await user.type(week2, '1');
    expect(said()).toContainEqual(expect.stringMatching(/^Weekly sets: Chest: was 0, now 3;/));
    await user.type(week2, '0');
    await waitFor(() => expect(said()).toContainEqual(expect.stringMatching(/^Weekly sets: Chest, Week 2: was 3, now 10;/)));
  });
});
