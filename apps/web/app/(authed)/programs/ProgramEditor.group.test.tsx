import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProgramEditor from './ProgramEditor';
import { createCustomProgram } from './actions';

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
});
