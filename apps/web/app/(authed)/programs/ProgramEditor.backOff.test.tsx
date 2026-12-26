import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToString } from 'react-dom/server';
import type { CustomProgramResponse, CustomProgramSpecRow } from '@lifting-logbook/types';
import ProgramEditor from './ProgramEditor';
import { createCustomProgram, updateCustomProgram } from './actions';

// Stubbed as in ProgramEditor.loadPct.test.tsx, so Save resolves without a network call.
jest.mock('./actions', () => ({
  createCustomProgram: jest.fn().mockResolvedValue({ id: 'saved-id' }),
  updateCustomProgram: jest.fn().mockResolvedValue({ id: 'cp-1' }),
  switchProgram: jest.fn(),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
// The editor reads the lifter's proposed additions when it opens (#2854); none here.
jest.mock('@/lib/client-api', () => ({
  fetchLiftModificationsByLift: jest.fn().mockResolvedValue({}),
  fetchProposedAdditions: jest.fn().mockResolvedValue([]),
}));

const BACK_OFF = (lift: string, week: number) => `${lift} #1 Day 1 Week ${week} back-off percent`;

const program: CustomProgramResponse = {
  id: 'p1', name: 'LG_Modified', description: null, baseTemplate: null, lengthWeeks: null, createdAt: '',
  specs: [1, 2, 3].map((week) => ({
    week, offset: 0, order: 1, lift: 'Bench Press', increment: 5, sets: 3, reps: 6, amrap: true,
    warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0.05, activation: '',
  })),
};

function renderEdit() {
  render(
    <ProgramEditor
      mode="edit"
      existing={program}
      activeProgram={null}
      defaultWeightIncrement={null}
      onSaved={() => {}}
      onCancel={() => {}}
    />,
  );
}

async function savedUpdate(user: ReturnType<typeof userEvent.setup>): Promise<CustomProgramSpecRow[]> {
  await user.click(screen.getByRole('button', { name: /^Save$/ }));
  await waitFor(() => expect(updateCustomProgram).toHaveBeenCalledTimes(1));
  return jest.mocked(updateCustomProgram).mock.calls[0]?.[1].specs ?? [];
}

// #2858: each week's back-off decrement, shown and edited as a percent, stored as a fraction.
// spec: requirement-256, rule-83
describe('ProgramEditor — back-off percentage', () => {
  beforeEach(() => {
    jest.mocked(createCustomProgram).mockClear();
    jest.mocked(updateCustomProgram).mockReset();
    jest.mocked(updateCustomProgram).mockResolvedValue(program);
  });

  it("shows a loaded row's stored decrement as a percent", () => {
    renderEdit();
    for (const week of [1, 2, 3]) expect(screen.getByLabelText(BACK_OFF('Bench Press', week))).toHaveValue(5);
  });

  it('sends a changed value as wtDecrementPct for that week only', async () => {
    const user = userEvent.setup();
    renderEdit();
    await user.clear(screen.getByLabelText(BACK_OFF('Bench Press', 2)));
    await user.type(screen.getByLabelText(BACK_OFF('Bench Press', 2)), '7.5');
    const specs = await savedUpdate(user);
    expect(specs.map((s) => [s.week, s.wtDecrementPct])).toEqual([
      [1, 0.05],
      [2, 0.075],
      [3, 0.05],
    ]);
  });

  it('shows the default 10% on a lift added from the picker', async () => {
    const user = userEvent.setup();
    render(
      <ProgramEditor mode="new" activeProgram={null} defaultWeightIncrement={null} onSaved={() => {}} onCancel={() => {}} />,
    );
    await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), 'Back Squat');
    expect(screen.getByLabelText(BACK_OFF('Back Squat', 1))).toHaveValue(10);
  });

  it('refuses a decrement that drives the last set below zero, and the field says why', async () => {
    const user = userEvent.setup();
    renderEdit();
    const field = screen.getByLabelText(BACK_OFF('Bench Press', 1));
    await user.clear(field);
    await user.type(field, '60');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(/^At most 50% with 3 sets How much lighter each set is than the one before/);

    await user.click(screen.getByRole('button', { name: /^Save$/ }));
    expect(updateCustomProgram).not.toHaveBeenCalled();
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toContain(
      "Week 1, Day 1, Bench Press: Back-off % can be at most 50% with 3 sets, or the last set's weight goes below zero.",
    );

    // Fewer sets bring the value back within bounds, and the save goes through.
    await user.clear(screen.getByLabelText('Bench Press #1 Day 1 Week 1 sets'));
    await user.type(screen.getByLabelText('Bench Press #1 Day 1 Week 1 sets'), '2');
    expect(field).not.toHaveAttribute('aria-invalid', 'true');
    const specs = await savedUpdate(user);
    expect(specs.find((s) => s.week === 1)?.wtDecrementPct).toBe(0.6);
  });

  it('names a maximum that saves, even where the exact bound has no short decimal', async () => {
    const user = userEvent.setup();
    renderEdit();
    const sets = screen.getByLabelText('Bench Press #1 Day 1 Week 1 sets');
    await user.clear(sets);
    await user.type(sets, '7');
    const field = screen.getByLabelText(BACK_OFF('Bench Press', 1));
    await user.clear(field);
    await user.type(field, '20');
    expect(field).toHaveAccessibleDescription(/^At most 16\.6666% with 7 sets How much lighter each set is than the one before/);

    await user.clear(field);
    await user.type(field, '16.6666');
    expect(field).not.toHaveAttribute('aria-invalid', 'true');
    const specs = await savedUpdate(user);
    expect(specs.find((s) => s.week === 1)?.wtDecrementPct).toBeCloseTo(0.166666, 6);
  });

  it('says on a row whose sets climb that each set is heavier', () => {
    const climbing: CustomProgramResponse = {
      ...program,
      specs: program.specs.map((s) => ({ ...s, ascending: true })),
    };
    render(
      <ProgramEditor mode="edit" existing={climbing} activeProgram={null} defaultWeightIncrement={null}
        onSaved={() => {}} onCancel={() => {}} />,
    );
    const field = screen.getByLabelText(BACK_OFF('Bench Press', 1));
    expect(field).toHaveAttribute('title', expect.stringContaining('heavier'));
    // The tooltip doesn't show on a phone, so the row says it climbs in words too.
    expect(field).toHaveAccessibleDescription(/^Sets climb: each set heavier How much lighter each set is than the one before/);
  });

  // The slot-id counter differs between the server's render and the browser's, so note ids built
  // from slot ids failed hydration and could come apart from the field after an update.
  it("hydrates a climbing row's note ids without a mismatch", () => {
    const climbing: CustomProgramResponse = {
      ...program,
      specs: program.specs.map((s) => ({ ...s, ascending: true })),
    };
    const editor = (
      <ProgramEditor mode="edit" existing={climbing} activeProgram={null} defaultWeightIncrement={null}
        onSaved={() => {}} onCancel={() => {}} />
    );
    const container = document.createElement('div');
    document.body.appendChild(container);
    container.innerHTML = renderToString(editor);
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    render(editor, { container, hydrate: true });
    expect(errSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
    expect(screen.getByLabelText(BACK_OFF('Bench Press', 1))).toHaveAccessibleDescription(/^Sets climb: each set heavier How much lighter each set is than the one before/);
  });

  it('explains the field in words tied to it, as its tooltip does not show on a phone (#2909)', () => {
    renderEdit();
    expect(screen.getByLabelText(BACK_OFF('Bench Press', 1))).toHaveAccessibleDescription(
      /^How much lighter each set is than the one before, as a percent of the load/,
    );
  });

  it('announces the field message when a value goes past the bound', async () => {
    const user = userEvent.setup();
    renderEdit();
    const field = screen.getByLabelText(BACK_OFF('Bench Press', 2));
    await user.clear(field);
    await user.type(field, '60');
    expect(screen.getByRole('alert')).toHaveTextContent('At most 50% with 3 sets');
  });

  it('clamps an entry above 100 to 100', async () => {
    const user = userEvent.setup();
    renderEdit();
    const field = screen.getByLabelText(BACK_OFF('Bench Press', 3));
    await user.clear(field);
    await user.type(field, '150');
    await user.tab();
    expect(field).toHaveValue(100);
  });
});
