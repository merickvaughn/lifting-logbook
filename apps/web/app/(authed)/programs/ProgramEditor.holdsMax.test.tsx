import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProgramEditor from './ProgramEditor';
import { createCustomProgram } from './actions';

// Stubbed as in ProgramEditor.loadPct.test.tsx, so Save resolves without a network call.
jest.mock('./actions', () => ({
  createCustomProgram: jest.fn().mockResolvedValue({ id: 'saved-id' }),
  updateCustomProgram: jest.fn(),
  switchProgram: jest.fn(),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));

const HOLDS = (week: number) => `Back Squat #1 Day 1 Week ${week} holds max`;

async function renderWithOneLift(user: ReturnType<typeof userEvent.setup>) {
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
  await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), 'Back Squat');
}

async function savedSpecs(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /^Save$/ }));
  await waitFor(() => expect(createCustomProgram).toHaveBeenCalledTimes(1));
  return jest.mocked(createCustomProgram).mock.calls[0]?.[0].specs ?? [];
}

// #1527: a row whose logged sets don't move the lift's max.
describe('ProgramEditor — holds max', () => {
  beforeEach(() => jest.mocked(createCustomProgram).mockClear());

  it('starts unchecked, and sends null for a row that moves the max', async () => {
    const user = userEvent.setup();
    await renderWithOneLift(user);
    expect(screen.getByLabelText(HOLDS(1))).not.toBeChecked();
    const specs = await savedSpecs(user);
    expect(specs.map((s) => s.holdsMax)).toEqual([null, null, null]);
  });

  it('sends true for the checked week only', async () => {
    const user = userEvent.setup();
    await renderWithOneLift(user);
    await user.click(screen.getByLabelText(HOLDS(2)));
    const specs = await savedSpecs(user);
    expect(specs.map((s) => [s.week, s.holdsMax])).toEqual([
      [1, null],
      [2, true],
      [3, null],
    ]);
  });
});
