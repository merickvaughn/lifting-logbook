import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@lifting-logbook/api-client';
import type { CustomProgramResponse, ProposedAdditionResponse } from '@lifting-logbook/types';
import ProgramEditor from './ProgramEditor';
import { updateCustomProgram } from './actions';
import {
  createProposedAddition,
  deleteProposedAddition,
  fetchProposedAdditions,
  updateProposedAddition,
} from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

jest.mock('./actions', () => ({
  createCustomProgram: jest.fn(),
  updateCustomProgram: jest.fn(),
  switchProgram: jest.fn(),
  redateMacrocycle: jest.fn(),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock('@/lib/client-api', () => ({
  fetchLiftModificationsByLift: jest.fn().mockResolvedValue({}),
  fetchProposedAdditions: jest.fn(),
  createProposedAddition: jest.fn(),
  updateProposedAddition: jest.fn(),
  deleteProposedAddition: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const row = (offset: number, lift: string) =>
  [1, 2, 3].map((week) => ({
    week, offset, order: 1, lift, increment: 5, sets: 3, reps: 8, amrap: false,
    warmUpPct: '', wtDecrementPct: 0, activation: '',
  }));

// Two days, the second at offset 2 (a Mon/Wed spacing), so the editor's Day 2 is stored as day 3.
const program: CustomProgramResponse = {
  id: 'p1', name: 'LG_Modified', description: null, baseTemplate: null, lengthWeeks: null, createdAt: '',
  specs: [...row(0, 'Bench Press'), ...row(2, 'Back Squat')],
} as CustomProgramResponse;

const entry = (over: Partial<ProposedAdditionResponse>): ProposedAdditionResponse => ({
  id: 'e', lift: 'Face Pull', liftName: 'Face Pull', programId: null, day: null, note: null,
  createdAt: '2026-12-01T00:00:00Z', ...over,
});

const OTHER = entry({ id: 'e-other', lift: 'Upright Row', liftName: 'Upright Row', createdAt: '2026-11-01T00:00:00Z' });
const MINE = entry({ id: 'e-mine', lift: 'Spider Curl', liftName: 'Spider Curl', programId: 'p1', day: 3, note: 'once the elbow settles' });

function renderEditor(onSaved = jest.fn()) {
  render(
    <ProgramEditor
      mode="edit"
      existing={program}
      activeProgram={null}
      defaultWeightIncrement={null}
      customPrograms={[{ id: 'p1', name: 'LG_Modified', description: null, baseTemplate: null, createdAt: '' }]}
      onSaved={onSaved}
      onCancel={() => {}}
    />,
  );
  return onSaved;
}

const list = () => screen.getByRole('list', { name: 'Proposed additions' });

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchProposedAdditions).mockResolvedValue([OTHER, MINE]);
  jest.mocked(updateCustomProgram).mockResolvedValue(program);
});

// spec: requirement-237, requirement-242
describe('ProgramEditor — proposed additions list (#2854)', () => {
  it('lists the entries naming the open program first, with their day as the editor numbers it', async () => {
    renderEditor();
    const items = within(await screen.findByRole('list', { name: 'Proposed additions' })).getAllByRole('listitem');
    expect(items.map((li) => li.querySelector('strong')?.textContent)).toEqual(['Spider Curl', 'Upright Row']);
    // Stored day 3 is offset 2, the editor's Day 2.
    expect(items[0]).toHaveTextContent('LG_Modified, Day 2');
    expect(items[0]).toHaveTextContent('once the elbow settles');
    expect(items[1]).toHaveTextContent('No program');
  });

  it('adds, edits and removes an entry, each kept at once without saving the program', async () => {
    const user = userEvent.setup();
    renderEditor();
    await screen.findByRole('list', { name: 'Proposed additions' });

    jest.mocked(createProposedAddition).mockResolvedValue(
      entry({ id: 'e-new', lift: 'Reverse Lunge', liftName: 'Reverse Lunge', programId: 'p1', day: 3 }),
    );
    await user.selectOptions(screen.getByLabelText('New proposed addition lift'), 'Reverse Lunge');
    await user.selectOptions(screen.getByLabelText('New proposed addition program'), 'p1');
    await user.selectOptions(screen.getByLabelText('New proposed addition day'), 'Day 2');
    await user.click(screen.getByRole('button', { name: 'Add to proposed additions' }));
    expect(createProposedAddition).toHaveBeenCalledWith({ lift: 'Reverse Lunge', programId: 'p1', day: 3, note: null });
    expect(await within(list()).findByText('Reverse Lunge')).toBeInTheDocument();

    jest.mocked(updateProposedAddition).mockResolvedValue({ ...OTHER, note: 'light only' });
    await user.click(screen.getByRole('button', { name: 'Edit Upright Row' }));
    await user.type(screen.getByLabelText('Upright Row note'), 'light only');
    await user.click(screen.getByRole('button', { name: 'Save change' }));
    expect(updateProposedAddition).toHaveBeenCalledWith('e-other', { programId: null, note: 'light only' });
    expect(await within(list()).findByText('light only')).toBeInTheDocument();

    jest.mocked(deleteProposedAddition).mockResolvedValue(undefined);
    await user.click(screen.getByRole('button', { name: 'Remove Upright Row from proposed additions' }));
    expect(deleteProposedAddition).toHaveBeenCalledWith('e-other');
    await waitFor(() => expect(within(list()).queryByText('Upright Row')).not.toBeInTheDocument());
    expect(updateCustomProgram).not.toHaveBeenCalled();
  });

  it('says in plain words when the list is full or a day is gone', async () => {
    const user = userEvent.setup();
    renderEditor();
    await screen.findByRole('list', { name: 'Proposed additions' });

    jest.mocked(createProposedAddition).mockRejectedValueOnce(
      new ApiClientError('You can keep up to 100 proposed additions', 400),
    );
    await user.selectOptions(screen.getByLabelText('New proposed addition lift'), 'Face Pull');
    await user.click(screen.getByRole('button', { name: 'Add to proposed additions' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You can keep up to 100 proposed additions. Remove one to add another.',
    );
    expect(logClientError).toHaveBeenCalledWith('createProposedAddition', expect.any(ApiClientError), expect.anything());

    jest.mocked(createProposedAddition).mockRejectedValueOnce(new ApiClientError("'LG_Modified' has no day 3", 400));
    await user.click(screen.getByRole('button', { name: 'Add to proposed additions' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That program has no such day.');
  });
});

// spec: requirement-238, requirement-239, use-case-23
describe('ProgramEditor — promote and move (#2854)', () => {
  it('promotes an entry into its day in every week, and removes the entry after Save', async () => {
    const user = userEvent.setup();
    const onSaved = renderEditor();
    await screen.findByRole('list', { name: 'Proposed additions' });

    // The entry names the editor's Day 2, so that's picked first.
    expect(screen.getByLabelText('Day to promote Spider Curl to')).toHaveValue(
      within(screen.getByLabelText('Day to promote Spider Curl to')).getByRole('option', { name: 'Day 2' }).getAttribute('value'),
    );
    await user.click(screen.getByRole('button', { name: 'Promote Spider Curl' }));
    for (const week of [1, 2, 3]) {
      expect(screen.getByLabelText(`Spider Curl #2 Day 2 Week ${week} sets`)).toBeInTheDocument();
    }
    expect(screen.getByText(/Added to Day 2; leaves this list when you save the program/)).toBeInTheDocument();
    expect(deleteProposedAddition).not.toHaveBeenCalled();

    jest.mocked(deleteProposedAddition).mockResolvedValue(undefined);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('p1'));
    const saved = jest.mocked(updateCustomProgram).mock.calls[0]?.[1].specs ?? [];
    expect(saved.filter((r) => r.lift === 'Spider Curl').map((r) => [r.week, r.offset])).toEqual([[1, 2], [2, 2], [3, 2]]);
    expect(deleteProposedAddition).toHaveBeenCalledWith('e-mine');
    expect(within(list()).queryByText('Spider Curl')).not.toBeInTheDocument();
  });

  it('moves a row out of every week and, after Save, adds an entry naming the program and day', async () => {
    const user = userEvent.setup();
    const onSaved = renderEditor();
    await screen.findByRole('list', { name: 'Proposed additions' });

    await user.click(screen.getByRole('button', { name: 'Move Back Squat #1 from Day 2 to proposed additions' }));
    expect(screen.queryByLabelText('Back Squat #1 Day 2 Week 1 sets')).not.toBeInTheDocument();
    // Day 2 has no lifts left, so saving removes it: the staged row and the entry naming Day 2 say so.
    expect(screen.getByText(/moves here when you save the program/)).toHaveTextContent(
      'Back Squat, Day 2 (no lifts left, so saving removes this day)',
    );
    expect(within(list()).getAllByRole('listitem')[0]).toHaveTextContent(
      'LG_Modified, Day 2 (no lifts left, so saving removes this day)',
    );
    expect(createProposedAddition).not.toHaveBeenCalled();

    // Day 2 is left empty, so the save doesn't keep it and the entry names no day; Day 1 keeps one.
    jest.mocked(updateProposedAddition).mockResolvedValue({ ...MINE, day: null });
    await user.click(screen.getByRole('button', { name: 'Move Bench Press #1 from Day 1 to proposed additions' }));
    await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), 'Deadlift');
    jest
      .mocked(createProposedAddition)
      .mockResolvedValueOnce(entry({ id: 'n1', lift: 'Back Squat', liftName: 'Back Squat', programId: 'p1' }))
      .mockResolvedValueOnce(entry({ id: 'n2', lift: 'Bench Press', liftName: 'Bench Press', programId: 'p1', day: 1 }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('p1'));
    const saved = jest.mocked(updateCustomProgram).mock.calls[0]?.[1].specs ?? [];
    expect(saved.map((r) => r.lift)).toEqual(['Deadlift', 'Deadlift', 'Deadlift']);
    expect(createProposedAddition).toHaveBeenCalledWith({ lift: 'Back Squat', programId: 'p1', day: null });
    expect(createProposedAddition).toHaveBeenCalledWith({ lift: 'Bench Press', programId: 'p1', day: 1 });
    // The entry that named the removed day keeps its program and loses the day.
    expect(updateProposedAddition).toHaveBeenCalledTimes(1);
    expect(updateProposedAddition).toHaveBeenCalledWith('e-mine', { day: null });
    const spiderCurl = within(list()).getByText('Spider Curl').closest('li') as HTMLElement;
    expect(await within(spiderCurl).findByText('LG_Modified', { exact: true })).toBeInTheDocument();
  });

  it('edits an entry whose day is gone as having no day, and says why other programs have no Day field', async () => {
    const user = userEvent.setup();
    jest.mocked(fetchProposedAdditions).mockResolvedValue([
      OTHER,
      { ...MINE, day: 2 },
      entry({ id: 'e-x', lift: 'Face Pull', liftName: 'Face Pull', programId: 'p2', day: 1 }),
    ]);
    render(
      <ProgramEditor
        mode="edit"
        existing={program}
        activeProgram={null}
        defaultWeightIncrement={null}
        customPrograms={[
          { id: 'p1', name: 'LG_Modified', description: null, baseTemplate: null, createdAt: '' },
          { id: 'p2', name: 'Other Plan', description: null, baseTemplate: null, createdAt: '' },
        ]}
        onSaved={jest.fn()}
        onCancel={() => {}}
      />,
    );
    // Stored day 2 is offset 1, which this program doesn't have.
    expect(await within(await screen.findByRole('list', { name: 'Proposed additions' })).findByText('LG_Modified, a removed day')).toBeInTheDocument();
    jest.mocked(updateProposedAddition).mockResolvedValue({ ...MINE, day: null });
    await user.click(screen.getByRole('button', { name: 'Edit Spider Curl' }));
    expect(screen.getByLabelText('Spider Curl day')).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Save change' }));
    expect(updateProposedAddition).toHaveBeenCalledWith('e-mine', { programId: 'p1', day: null, note: 'once the elbow settles' });

    await user.click(screen.getByRole('button', { name: 'Edit Face Pull' }));
    expect(screen.queryByLabelText('Face Pull day')).not.toBeInTheDocument();
    expect(screen.getByText('A day can be picked only for the program open here.')).toBeInTheDocument();
  });

  it("still picks an entry's day for a promote after that day's lifts were moved out", async () => {
    const user = userEvent.setup();
    renderEditor();
    await screen.findByRole('list', { name: 'Proposed additions' });
    await user.click(screen.getByRole('button', { name: 'Move Back Squat #1 from Day 2 to proposed additions' }));
    await user.click(screen.getByRole('button', { name: 'Promote Spider Curl' }));
    expect(screen.getByLabelText('Spider Curl #1 Day 2 Week 1 sets')).toBeInTheDocument();
    expect(within(list()).getAllByRole('listitem')[0]).toHaveTextContent('LG_Modified, Day 2');
  });

  it('puts a moved row back on Undo, and nothing reaches the list', async () => {
    const user = userEvent.setup();
    renderEditor();
    await screen.findByRole('list', { name: 'Proposed additions' });
    await user.click(screen.getByRole('button', { name: 'Move Back Squat #1 from Day 2 to proposed additions' }));
    await user.click(screen.getByRole('button', { name: 'Undo moving Back Squat to proposed additions' }));
    expect(screen.getByLabelText('Back Squat #1 Day 2 Week 1 sets')).toBeInTheDocument();
  });

  it('keeps the save when the list update fails, says so, logs it and retries', async () => {
    const user = userEvent.setup();
    const onSaved = renderEditor();
    await screen.findByRole('list', { name: 'Proposed additions' });
    await user.click(screen.getByRole('button', { name: 'Move Back Squat #1 from Day 2 to proposed additions' }));

    const failure = new Error('network down');
    jest.mocked(createProposedAddition).mockRejectedValueOnce(failure);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const alert = await screen.findByText(/The program is saved, but your proposed additions weren’t updated/);
    expect(alert).toHaveTextContent('Check your connection and try again.');
    expect(logClientError).toHaveBeenCalledWith('createProposedAddition', failure, { program: 'p1' });
    expect(onSaved).not.toHaveBeenCalled();
    // The save buttons are gone, so the program can't be saved twice.
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();

    jest.mocked(createProposedAddition).mockResolvedValueOnce(entry({ id: 'n1', lift: 'Back Squat', liftName: 'Back Squat', programId: 'p1' }));
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('p1'));
    expect(createProposedAddition).toHaveBeenCalledTimes(2);
    expect(updateCustomProgram).toHaveBeenCalledTimes(1);
  });
});
