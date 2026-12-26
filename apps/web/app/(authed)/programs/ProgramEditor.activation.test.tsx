import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CustomProgramResponse } from '@lifting-logbook/types';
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

const ACTIVATION = (lift: string, slot: number) => `${lift} #${slot} Day 1 activation`;

// #973: a lifter names a lift's activation movement in the editor, without a CSV.
describe('ProgramEditor — activation', () => {
  beforeEach(() => jest.mocked(createCustomProgram).mockClear());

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

  it('starts a new lift with no activation, and saves none on every week', async () => {
    const user = userEvent.setup();
    await renderNew(user);
    const field = screen.getByLabelText(ACTIVATION('Bench Press', 1));
    expect(field).toHaveValue('');
    expect(field).toHaveAttribute('placeholder', 'None');
    // The tooltip doesn't show on a phone, so the field is also explained in words tied to it (#2909).
    expect(field).toHaveAccessibleDescription(/^A movement you do before the lift's first set, such as Glute Bridge\./);
    const specs = await savedSpecs(user);
    expect(specs.map((s) => s.activation)).toEqual(['', '', '']);
  });

  it('saves a typed movement on all three weeks', async () => {
    const user = userEvent.setup();
    await renderNew(user);
    await user.type(screen.getByLabelText(ACTIVATION('Bench Press', 1)), 'Glute Bridge');
    const specs = await savedSpecs(user);
    expect(specs.map((s) => s.activation)).toEqual(['Glute Bridge', 'Glute Bridge', 'Glute Bridge']);
  });

  it('saves none again once the movement is cleared', async () => {
    const user = userEvent.setup();
    await renderNew(user);
    const field = screen.getByLabelText(ACTIVATION('Bench Press', 1));
    await user.type(field, 'Glute Bridge');
    await user.clear(field);
    const specs = await savedSpecs(user);
    expect(specs.map((s) => s.activation)).toEqual(['', '', '']);
  });
});

describe('ProgramEditor — an activation that differs by week (#973)', () => {
  const activations: Record<number, string> = { 1: 'Band Pull-Apart', 2: 'Band Pull-Apart', 3: '' };
  const program: CustomProgramResponse = {
    id: 'p1', name: 'Mine', description: null, baseTemplate: null, lengthWeeks: null, createdAt: '',
    specs: [1, 2, 3].map((week) => ({
      week, offset: 0, order: 1, lift: 'Bench Press', increment: 5, sets: 3, reps: 10, amrap: false,
      warmUpPct: '0.5', wtDecrementPct: 0, activation: activations[week] ?? '',
    })),
  };

  beforeEach(() => {
    jest.mocked(updateCustomProgram).mockReset();
    jest.mocked(updateCustomProgram).mockResolvedValue(program);
  });

  function renderEdit() {
    render(
      <ProgramEditor mode="edit" existing={program} activeProgram={null} defaultWeightIncrement={null}
        onSaved={() => {}} onCancel={() => {}} />,
    );
  }

  async function savedUpdate(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(updateCustomProgram).toHaveBeenCalledTimes(1));
    return jest.mocked(updateCustomProgram).mock.calls[0]?.[1].specs ?? [];
  }

  it('shows the slot as varying by week, and saves each week unchanged', async () => {
    const user = userEvent.setup();
    renderEdit();
    const field = screen.getByLabelText(ACTIVATION('Bench Press', 1));
    expect(field).toHaveValue('');
    expect(field).toHaveAttribute('placeholder', 'Varies by week');
    const specs = await savedUpdate(user);
    expect(specs.map((s) => s.activation)).toEqual(['Band Pull-Apart', 'Band Pull-Apart', '']);
  });

  it('sets a typed movement on all three weeks', async () => {
    const user = userEvent.setup();
    renderEdit();
    await user.type(screen.getByLabelText(ACTIVATION('Bench Press', 1)), 'Face Pull');
    const specs = await savedUpdate(user);
    expect(specs.map((s) => s.activation)).toEqual(['Face Pull', 'Face Pull', 'Face Pull']);
  });
});
