import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CustomProgramResponse, LastSetPlan } from '@lifting-logbook/types';
import ProgramEditor from './ProgramEditor';
import { createCustomProgram, updateCustomProgram } from './actions';

// Stubbed as in ProgramEditor.group.test.tsx, so Save resolves without a network call.
jest.mock('./actions', () => ({
  createCustomProgram: jest.fn().mockResolvedValue({ id: 'saved-id' }),
  updateCustomProgram: jest.fn(),
  switchProgram: jest.fn(),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));

/** A field of Bench Press's first slot on Day 1, in one week. */
const FIELD = (week: number, name: string) => `Bench Press #1 Day 1 Week ${week} ${name}`;

async function renderNew(user: ReturnType<typeof userEvent.setup>) {
  render(
    <ProgramEditor mode="new" activeProgram={null} defaultWeightIncrement={null} onSaved={() => {}} onCancel={() => {}} />,
  );
  await user.type(screen.getByLabelText('Program Name'), 'Test');
  await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), 'Bench Press');
}

async function savedSpecs(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /^Save$/ }));
  await waitFor(() => expect(createCustomProgram).toHaveBeenCalledTimes(1));
  return jest.mocked(createCustomProgram).mock.calls[0]?.[0].specs ?? [];
}

// #1740: each week of a slot can plan its last working set as drop or rest-pause stages.
describe('ProgramEditor — last set', () => {
  beforeEach(() => jest.mocked(createCustomProgram).mockClear());

  it('starts at None with no plan fields, and sends null on every week', async () => {
    const user = userEvent.setup();
    await renderNew(user);
    expect(screen.getByLabelText(FIELD(1, 'last set'))).toHaveValue('');
    expect(screen.queryByLabelText(FIELD(1, 'stages'))).not.toBeInTheDocument();
    const specs = await savedSpecs(user);
    expect(specs.map((s) => s.lastSet)).toEqual([null, null, null]);
  });

  it('saves a drop plan on its week, and a rest-pause plan with the default rest and rule', async () => {
    const user = userEvent.setup();
    await renderNew(user);

    await user.selectOptions(screen.getByLabelText(FIELD(1, 'last set')), 'Drop');
    expect(screen.queryByLabelText(FIELD(1, 'stage rest seconds'))).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(FIELD(1, 'stages')), '2');
    await user.type(screen.getByLabelText(FIELD(1, 'drop percent')), '20');

    await user.selectOptions(screen.getByLabelText(FIELD(3, 'last set')), 'Rest-pause');
    expect(screen.queryByLabelText(FIELD(3, 'drop percent'))).not.toBeInTheDocument();
    expect(screen.getByLabelText(FIELD(3, 'stage rest seconds'))).toHaveAttribute('placeholder', '15');
    await user.type(screen.getByLabelText(FIELD(3, 'stages')), '3');
    await user.type(screen.getByLabelText(FIELD(3, 'stage reps')), '4');

    const specs = await savedSpecs(user);
    const drop: LastSetPlan = { style: 'drop', stages: 2, reps: null, dropPct: 20, rule: 'first' };
    const restPause: LastSetPlan = { style: 'rest_pause', stages: 3, reps: 4, restSeconds: 15, rule: 'first' };
    expect(specs.map((s) => [s.week, s.lastSet])).toEqual([
      [1, drop],
      [2, null],
      [3, restPause],
    ]);
  });

  it('refuses a plan that does not hold together before saving, naming the week, day, lift and field', async () => {
    const user = userEvent.setup();
    await renderNew(user);
    await user.selectOptions(screen.getByLabelText(FIELD(2, 'last set')), 'Drop');
    await user.type(screen.getByLabelText(FIELD(2, 'stages')), '2');

    await user.click(screen.getByRole('button', { name: /^Save$/ }));

    expect(
      await screen.findByText('Week 2, Day 1, Bench Press: A drop set needs a Drop %, a whole number from 1 to 90.'),
    ).toBeInTheDocument();
    expect(createCustomProgram).not.toHaveBeenCalled();
  });

  // The logger logs a set's stages since #1741, so a new plan can pick All stages again.
  it('offers both stage rules on a new plan, and saves All stages', async () => {
    const user = userEvent.setup();
    await renderNew(user);
    await user.selectOptions(screen.getByLabelText(FIELD(1, 'last set')), 'Drop');
    const rule = screen.getByLabelText(FIELD(1, 'stage rule'));
    expect([...rule.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['First stage', 'All stages']);
    await user.type(screen.getByLabelText(FIELD(1, 'stages')), '2');
    await user.type(screen.getByLabelText(FIELD(1, 'drop percent')), '20');
    await user.selectOptions(rule, 'All stages');

    const specs = await savedSpecs(user);
    expect(specs[0]?.lastSet).toEqual({ style: 'drop', stages: 2, reps: null, dropPct: 20, rule: 'all' });
  });

  // The Drop % and Stage rest boxes sit in one place; switching style must not carry one's text
  // into the other.
  it('clears the Drop % box on a switch to rest-pause, and saves the default rest', async () => {
    const user = userEvent.setup();
    await renderNew(user);
    await user.selectOptions(screen.getByLabelText(FIELD(1, 'last set')), 'Drop');
    await user.type(screen.getByLabelText(FIELD(1, 'stages')), '2');
    await user.type(screen.getByLabelText(FIELD(1, 'drop percent')), '20');

    await user.selectOptions(screen.getByLabelText(FIELD(1, 'last set')), 'Rest-pause');
    const rest = screen.getByLabelText(FIELD(1, 'stage rest seconds'));
    expect(rest).toHaveValue(null);
    expect(rest).toHaveAttribute('placeholder', '15');

    const specs = await savedSpecs(user);
    expect(specs[0]?.lastSet).toEqual({ style: 'rest_pause', stages: 2, reps: null, restSeconds: 15, rule: 'first' });
  });

  // A number box reports text that isn't a number yet ("3e") as '' with validity.badInput set,
  // which jsdom doesn't model, so the test sets it. That is still typing, not a cleared box.
  it('keeps the last number committed while the box holds text that is not a number yet', async () => {
    const user = userEvent.setup();
    await renderNew(user);
    await user.selectOptions(screen.getByLabelText(FIELD(1, 'last set')), 'Rest-pause');
    await user.type(screen.getByLabelText(FIELD(1, 'stages')), '2');
    const reps = screen.getByLabelText(FIELD(1, 'stage reps'));
    await user.type(reps, '4');

    Object.defineProperty(reps, 'validity', { value: { badInput: true }, configurable: true });
    fireEvent.change(reps, { target: { value: '' } });

    const specs = await savedSpecs(user);
    expect(specs[0]?.lastSet).toMatchObject({ reps: 4 });
  });
});

// A stored plan loads into its week, and a save without a change sends it back as it was.
describe('ProgramEditor — a stored last-set plan (#1740)', () => {
  const plan: LastSetPlan = { style: 'rest_pause', stages: 2, reps: 3, restSeconds: 20, rule: 'all' };
  const program: CustomProgramResponse = {
    id: 'p1', name: 'Mine', description: null, baseTemplate: null, lengthWeeks: null, createdAt: '',
    specs: [1, 2, 3].map((week) => ({
      week, offset: 0, order: 1, lift: 'Bench Press', increment: 5, sets: 3, reps: 10, amrap: false,
      warmUpPct: '0.5', wtDecrementPct: 0, activation: '', ...(week === 2 && { lastSet: plan }),
    })),
  };

  beforeEach(() => {
    jest.mocked(updateCustomProgram).mockReset();
    jest.mocked(updateCustomProgram).mockResolvedValue(program);
  });

  it('shows the plan on its week and saves it unchanged, and clears it when set to None', async () => {
    const user = userEvent.setup();
    render(
      <ProgramEditor mode="edit" existing={program} activeProgram={null} defaultWeightIncrement={null}
        onSaved={() => {}} onCancel={() => {}} />,
    );
    expect(screen.getByLabelText(FIELD(2, 'last set'))).toHaveValue('rest_pause');
    expect(screen.getByLabelText(FIELD(2, 'stage rest seconds'))).toHaveValue(20);
    expect(screen.getByLabelText(FIELD(2, 'stage rule'))).toHaveValue('all');

    await user.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(updateCustomProgram).toHaveBeenCalledTimes(1));
    expect(jest.mocked(updateCustomProgram).mock.calls[0]?.[1].specs?.map((s) => s.lastSet)).toEqual([null, plan, null]);

    await user.selectOptions(screen.getByLabelText(FIELD(2, 'last set')), 'None');
    expect(screen.queryByLabelText(FIELD(2, 'stages'))).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(updateCustomProgram).toHaveBeenCalledTimes(2));
    expect(jest.mocked(updateCustomProgram).mock.calls[1]?.[1].specs?.map((s) => s.lastSet)).toEqual([null, null, null]);
  });
});
