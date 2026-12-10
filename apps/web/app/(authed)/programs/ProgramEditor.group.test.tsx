import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CustomProgramResponse } from '@lifting-logbook/types';
import ProgramEditor from './ProgramEditor';
import { createCustomProgram, updateCustomProgram } from './actions';

// Stubbed as in ProgramEditor.holdsMax.test.tsx, so Save resolves without a network call.
jest.mock('./actions', () => ({
  createCustomProgram: jest.fn().mockResolvedValue({ id: 'saved-id' }),
  updateCustomProgram: jest.fn(),
  switchProgram: jest.fn(),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));

const GROUP = (lift: string, slot: number) => `${lift} #${slot} Day 1 group`;

async function renderWithLifts(user: ReturnType<typeof userEvent.setup>, lifts: string[]) {
  render(
    <ProgramEditor
      mode="new"
      activeProgram={null}
      defaultWeightIncrement={null}
      onSaved={() => {}}
      onCancel={() => {}}
    />,
  );
  await user.type(screen.getByLabelText('Program Name'), 'Test');
  for (const lift of lifts) await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), lift);
}

async function savedSpecs(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /^Save$/ }));
  await waitFor(() => expect(createCustomProgram).toHaveBeenCalledTimes(1));
  return jest.mocked(createCustomProgram).mock.calls[0]?.[0].specs ?? [];
}

// #1739: a day's lifts with the same group letter are a superset or circuit.
describe('ProgramEditor — group', () => {
  beforeEach(() => jest.mocked(createCustomProgram).mockClear());

  it('starts at None, and sends null on every week of a lift in no group', async () => {
    const user = userEvent.setup();
    await renderWithLifts(user, ['Bench Press', 'Barbell Row']);
    expect(screen.getByLabelText(GROUP('Bench Press', 1))).toHaveValue('');
    const specs = await savedSpecs(user);
    expect(specs.map((s) => s.group)).toEqual([null, null, null, null, null, null]);
  });

  it('offers a letter per two lifts on the day', async () => {
    const user = userEvent.setup();
    await renderWithLifts(user, ['Bench Press']);
    const options = (label: string) => within(screen.getByLabelText(label)).getAllByRole('option').map((o) => o.textContent);
    expect(options(GROUP('Bench Press', 1))).toEqual(['None']);
    await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), 'Barbell Row');
    expect(options(GROUP('Bench Press', 1))).toEqual(['None', 'A']);
  });

  it('sends the picked letter on every week of each lift in the group', async () => {
    const user = userEvent.setup();
    await renderWithLifts(user, ['Bench Press', 'Barbell Row', 'Back Squat']);
    await user.selectOptions(screen.getByLabelText(GROUP('Bench Press', 1)), 'A');
    await user.selectOptions(screen.getByLabelText(GROUP('Barbell Row', 2)), 'A');
    const specs = await savedSpecs(user);
    expect(specs.map((s) => [s.lift, s.week, s.group])).toEqual([
      ['Bench Press', 1, 'A'],
      ['Bench Press', 2, 'A'],
      ['Bench Press', 3, 'A'],
      ['Barbell Row', 1, 'A'],
      ['Barbell Row', 2, 'A'],
      ['Barbell Row', 3, 'A'],
      ['Back Squat', 1, null],
      ['Back Squat', 2, null],
      ['Back Squat', 3, null],
    ]);
  });

  // The API refuses a group with one lift too, but a production server action hides its message,
  // which names a spec file's offset rather than the editor's day (#1719).
  it('refuses a group with one lift before saving, naming the day as the editor numbers it', async () => {
    const user = userEvent.setup();
    await renderWithLifts(user, ['Bench Press']);
    await user.click(screen.getByRole('button', { name: '+ Add Day' }));
    for (const lift of ['Barbell Row', 'Back Squat']) {
      await user.selectOptions(screen.getByLabelText('Add lift to Day 2'), lift);
    }
    await user.selectOptions(screen.getByLabelText('Barbell Row #1 Day 2 group'), 'A');

    await user.click(screen.getByRole('button', { name: /^Save$/ }));

    expect(
      await screen.findByText(
        'Week 1, Day 2: group A has only one lift. A group needs two or more: two make a superset, three or more a circuit.',
      ),
    ).toBeInTheDocument();
    expect(createCustomProgram).not.toHaveBeenCalled();
  });
});

// A spec file can group a slot on some weeks only. The editor shows that slot's group as varying,
// and a save keeps each week's, until a letter is picked for all three.
describe('ProgramEditor — groups that differ by week (#1739)', () => {
  const groups: Record<number, [string | null, string | null]> = { 1: [null, null], 2: [null, null], 3: ['A', 'A'] };
  const program: CustomProgramResponse = {
    id: 'p1', name: 'Mine', description: null, baseTemplate: null, lengthWeeks: null, createdAt: '',
    specs: [1, 2, 3].flatMap((week) =>
      ['Bench Press', 'Barbell Row'].map((lift, i) => ({
        week, offset: 0, order: i + 1, lift, increment: 5, sets: 3, reps: 10, amrap: false,
        warmUpPct: '0.5', wtDecrementPct: 0, activation: '', group: groups[week]?.[i] ?? null,
      })),
    ),
  };

  beforeEach(() => {
    jest.mocked(updateCustomProgram).mockReset();
    jest.mocked(updateCustomProgram).mockResolvedValue(program);
  });

  async function savedUpdate(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(updateCustomProgram).toHaveBeenCalledTimes(1));
    return jest.mocked(updateCustomProgram).mock.calls[0]?.[1].specs ?? [];
  }

  function renderEdit() {
    render(
      <ProgramEditor mode="edit" existing={program} activeProgram={null} defaultWeightIncrement={null}
        onSaved={() => {}} onCancel={() => {}} />,
    );
  }

  it('shows the slot as varying by week, and saves each week’s group unchanged', async () => {
    const user = userEvent.setup();
    renderEdit();

    const select = screen.getByLabelText(GROUP('Bench Press', 1));
    expect(select).toHaveValue('varies');
    expect(within(select).getByRole('option', { name: 'Varies by week' })).toBeDisabled();

    const specs = await savedUpdate(user);
    const byRow = (rows: { week: number; lift: string; group?: string | null }[]) => Object.fromEntries(rows.map((s) => [`${s.week} ${s.lift}`, s.group]));
    expect(byRow(specs)).toEqual(byRow(program.specs));
  });

  it('sets a picked letter on all three weeks', async () => {
    const user = userEvent.setup();
    renderEdit();
    await user.selectOptions(screen.getByLabelText(GROUP('Bench Press', 1)), 'A');
    await user.selectOptions(screen.getByLabelText(GROUP('Barbell Row', 2)), 'A');

    const specs = await savedUpdate(user);
    expect(specs.map((s) => s.group)).toEqual(['A', 'A', 'A', 'A', 'A', 'A']);
  });
});
