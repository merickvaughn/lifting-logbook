import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CustomProgramResponse } from '@lifting-logbook/types';
import { fetchLiftModificationsByLift } from '@/lib/client-api';
import ProgramEditor from './ProgramEditor';
import { logClientError } from '@/lib/log-client-error';
import { createCustomProgram, redateMacrocycle, updateCustomProgram } from './actions';

jest.mock('@/lib/client-api', () => ({
  fetchLiftModificationsByLift: jest.fn(),
  fetchProposedAdditions: jest.fn().mockResolvedValue([]),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
jest.mock('./actions', () => ({
  createCustomProgram: jest.fn(),
  updateCustomProgram: jest.fn(),
  switchProgram: jest.fn(),
  redateMacrocycle: jest.fn(),
}));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }));

const mockCreate = jest.mocked(createCustomProgram);
const mockUpdate = jest.mocked(updateCustomProgram);
const mockRedate = jest.mocked(redateMacrocycle);

const row = (week: number) => ({
  week, offset: 0, order: 1, lift: 'Squat', increment: 5, sets: 3, reps: 5, amrap: false,
  warmUpPct: '0.5', wtDecrementPct: 0.1, activation: '',
});
const existing = (lengthWeeks: number | null): CustomProgramResponse => ({
  id: 'p1', name: 'Mine', description: null, baseTemplate: null, lengthWeeks, createdAt: '',
  specs: [1, 2, 3].map(row),
});

const lengthField = () => screen.getByLabelText('Macrocycle length in weeks (optional)');

function renderEditor(program?: CustomProgramResponse, onSaved: (id: string) => void = () => {}) {
  render(
    <ProgramEditor
      mode={program ? 'edit' : 'new'}
      existing={program}
      activeProgram={null}
      defaultWeightIncrement={5}
      onSaved={onSaved}
      onCancel={() => {}}
    />,
  );
}

describe('ProgramEditor — macrocycle length (#1552)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({});
    mockUpdate.mockResolvedValue(existing(null));
    mockCreate.mockResolvedValue(existing(null));
  });

  it('loads the stored length and sends it back on save', async () => {
    const user = userEvent.setup();
    renderEditor(existing(12));

    expect(lengthField()).toHaveValue(12);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    expect(mockUpdate.mock.calls[0]?.[1]).toMatchObject({ lengthWeeks: 12 });
  });

  it('sends null when the length is cleared, so the stored one is removed', async () => {
    const user = userEvent.setup();
    renderEditor(existing(12));

    await user.clear(lengthField());
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    expect(mockUpdate.mock.calls[0]?.[1]).toMatchObject({ lengthWeeks: null });
  });

  it('creates a program with the length typed, and without one when the field is blank', async () => {
    const user = userEvent.setup();
    renderEditor();
    await user.selectOptions(screen.getByLabelText('Add lift to Day 1'), 'Back Squat');
    await user.type(screen.getByLabelText('Program Name'), 'RPT');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    expect(mockCreate.mock.calls[0]?.[0]).not.toHaveProperty('lengthWeeks');

    await user.type(lengthField(), '12');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(2));
    expect(mockCreate.mock.calls[1]?.[0]).toMatchObject({ lengthWeeks: 12 });
  });

  it.each(['0', '53', '2.5'])('refuses a length of %s without saving', async (typed) => {
    const user = userEvent.setup();
    renderEditor(existing(null));

    await user.type(lengthField(), typed);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText('Macrocycle length must be a whole number of weeks from 1 to 52.'),
    ).toBeInTheDocument();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('refuses a length shorter than the weeks below without saving', async () => {
    const user = userEvent.setup();
    renderEditor(existing(null));

    await user.type(lengthField(), '2');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText("Macrocycle length can't be shorter than the 3 weeks below.")).toBeInTheDocument();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('refuses text the number field could not read, rather than clearing the length', async () => {
    const user = userEvent.setup();
    renderEditor(existing(12));

    // A browser reports unreadable number input as a blank value with validity.badInput set;
    // jsdom never sets it, so the test does.
    await user.clear(lengthField());
    Object.defineProperty(lengthField(), 'validity', { value: { badInput: true } });
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText('Macrocycle length must be a whole number of weeks from 1 to 52.'),
    ).toBeInTheDocument();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('re-dates the current macrocycle after the length changes', async () => {
    const user = userEvent.setup();
    const onSaved = jest.fn();
    mockUpdate.mockResolvedValue(existing(null));
    renderEditor(existing(12), onSaved);

    await user.clear(lengthField());
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('p1'));
    expect(mockRedate).toHaveBeenCalledWith('p1', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
  });

  it('re-dates when a spec edit changes the workout count with the length unchanged', async () => {
    const user = userEvent.setup();
    const onSaved = jest.fn();
    // The block shrinks from three weeks to one with no length set: 3 workouts become 1.
    mockUpdate.mockResolvedValue({ ...existing(null), specs: [row(1)] });
    renderEditor(existing(null), onSaved);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('p1'));
    expect(mockRedate).toHaveBeenCalledWith('p1', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
  });

  it('does not re-date when the workout count is unchanged', async () => {
    const user = userEvent.setup();
    const onSaved = jest.fn();
    mockUpdate.mockResolvedValue(existing(12));
    renderEditor(existing(12), onSaved);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('p1'));
    expect(mockRedate).not.toHaveBeenCalled();
  });

  it('keeps the save and logs the error when the re-date fails', async () => {
    const user = userEvent.setup();
    const onSaved = jest.fn();
    const failure = new Error('redate failed');
    mockUpdate.mockResolvedValue(existing(null));
    mockRedate.mockRejectedValue(failure);
    renderEditor(existing(12), onSaved);

    await user.clear(lengthField());
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('p1'));
    expect(logClientError).toHaveBeenCalledWith('redateMacrocycle', failure, { program: 'p1' });
  });
});
