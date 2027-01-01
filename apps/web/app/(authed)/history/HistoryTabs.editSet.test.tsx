import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@lifting-logbook/api-client';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import type { LiftRecordResponse, MacrocycleSummaryResponse } from '@lifting-logbook/types';
import { deleteLiftRecord, updateLiftRecord } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import HistoryTabs from './HistoryTabs';
import type { EnrichedRecord } from './page';

// Correcting a logged set from Lift History (#1995).

const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
jest.mock('@/lib/client-api', () => ({
  updateLiftRecord: jest.fn(),
  deleteLiftRecord: jest.fn(),
  fetchBodyWeights: jest.fn(async () => []),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
jest.mock('../settings/units/actions', () => ({ saveLengthUnit: jest.fn() }));
const mockUpdate = updateLiftRecord as jest.MockedFunction<typeof updateLiftRecord>;
const mockDelete = deleteLiftRecord as jest.MockedFunction<typeof deleteLiftRecord>;
const mockLog = logClientError as jest.MockedFunction<typeof logClientError>;

beforeEach(() => {
  refresh.mockReset();
  mockUpdate.mockReset();
  mockDelete.mockReset();
  mockLog.mockReset();
});

afterEach(() => {
  jest.restoreAllMocks();
});

const macrocycle = (
  macrocycleNum: number,
  origin: MacrocycleSummaryResponse['origin'],
): MacrocycleSummaryResponse => ({
  id: `mc-${macrocycleNum}`,
  macrocycleNum,
  startDate: '2026-01-05',
  endDate: null,
  status: 'completed',
  origin,
  current: false,
  unmatched: false,
});

const MACROCYCLES = [macrocycle(1, 'imported'), macrocycle(2, 'legacy'), macrocycle(3, 'live')];

const record = (overrides: Partial<EnrichedRecord>): EnrichedRecord => ({
  id: 'rec-1',
  program: '5-3-1',
  macrocycleNum: 2,
  workoutNum: 1,
  date: '2026-03-02',
  lift: 'Back Squat',
  setNum: 1,
  weight: 225,
  reps: 5,
  notes: '',
  tmAtTime: null,
  tmUnit: null,
  tmPercent: null,
  isPR: false,
  ...overrides,
});

function renderHistory(records: EnrichedRecord[], unit: 'lbs' | 'kg' = 'lbs') {
  render(<HistoryTabs records={records} tmEntries={[]} macrocycles={MACROCYCLES} unit={unit} />);
}

describe('Lift History set edit (#1995)', () => {
  it('offers Edit on sets in live and legacy macrocycles only', () => {
    renderHistory([
      record({ id: 'imported', macrocycleNum: 1, date: '2026-01-05' }),
      record({ id: 'legacy', macrocycleNum: 2, date: '2026-03-02' }),
      record({ id: 'live', macrocycleNum: 3, date: '2026-06-01' }),
      record({ id: 'non-cycle', program: NON_CYCLE_PROGRAM, macrocycleNum: 2, date: '2026-04-01' }),
      record({ id: 'unknown', macrocycleNum: 9, date: '2026-07-01' }),
    ]);

    expect(screen.queryByRole('button', { name: 'Edit Back Squat set of 2026-01-05' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-06-01' })).toBeInTheDocument();
    // A non-cycle set is edited on its own page; a macrocycle the list doesn't have has no id to send.
    expect(screen.queryByRole('button', { name: 'Edit Back Squat set of 2026-04-01' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Back Squat set of 2026-07-01' })).not.toBeInTheDocument();
  });

  it('saves weight, reps and notes with the macrocycle id, then refreshes', async () => {
    const user = userEvent.setup();
    mockUpdate.mockResolvedValue({} as LiftRecordResponse);
    renderHistory([record({})]);

    await user.click(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' }));
    const form = screen.getByRole('form', { name: 'Edit Back Squat set of 2026-03-02' });
    await user.clear(within(form).getByLabelText('Weight (lbs)'));
    await user.type(within(form).getByLabelText('Weight (lbs)'), '235');
    await user.clear(within(form).getByLabelText('Reps'));
    await user.type(within(form).getByLabelText('Reps'), '4');
    await user.type(within(form).getByLabelText('Notes'), 'belt');
    await user.click(within(form).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(mockUpdate).toHaveBeenCalledWith('5-3-1', 'rec-1', { weight: 235, reps: 4, notes: 'belt' }, 'mc-2');
    expect(screen.queryByRole('form', { name: 'Edit Back Squat set of 2026-03-02' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' })).toHaveFocus();
  });

  it('takes the weight in kg and stores it in lbs, and leaves an unchanged weight out', async () => {
    const user = userEvent.setup();
    mockUpdate.mockResolvedValue({} as LiftRecordResponse);
    renderHistory([record({ weight: 225 })], 'kg');

    await user.click(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' }));
    const form = screen.getByRole('form', { name: 'Edit Back Squat set of 2026-03-02' });
    expect(within(form).getByLabelText('Weight (kg)')).toHaveValue(102.06);
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate.mock.calls[0][2]).toEqual({ reps: 5, notes: '' });

    await user.click(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' }));
    const again = screen.getByRole('form', { name: 'Edit Back Squat set of 2026-03-02' });
    await user.clear(within(again).getByLabelText('Weight (kg)'));
    await user.type(within(again).getByLabelText('Weight (kg)'), '100');
    await user.click(within(again).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(2));
    expect(mockUpdate.mock.calls[1][2].weight).toBeCloseTo(220.462, 2);
  });

  it('shows the API reason for a refused write and keeps the row as it was', async () => {
    const user = userEvent.setup();
    const message = "Macrocycle 2 of '5-3-1' is imported history and can't be changed. Undo its import to correct it.";
    mockUpdate.mockRejectedValue(new ApiClientError(message, 409, 'macrocycle-read-only'));
    renderHistory([record({})]);

    await user.click(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' }));
    const form = screen.getByRole('form', { name: 'Edit Back Squat set of 2026-03-02' });
    await user.clear(within(form).getByLabelText('Reps'));
    await user.type(within(form).getByLabelText('Reps'), '3');
    await user.click(within(form).getByRole('button', { name: 'Save' }));

    expect(await within(form).findByRole('alert')).toHaveTextContent(message);
    expect(refresh).not.toHaveBeenCalled();
    expect(mockLog).toHaveBeenCalledWith('updateLiftRecord', expect.any(ApiClientError), {
      program: '5-3-1',
      id: 'rec-1',
      from: 'history',
    });
    expect(screen.getByText('225 lbs × 5')).toBeInTheDocument();
  });

  it('falls back to a generic message for an unexpected failure', async () => {
    const user = userEvent.setup();
    mockUpdate.mockRejectedValue(new Error('network down'));
    renderHistory([record({})]);

    await user.click(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Saving the set failed. Try again in a moment.');
  });

  it('refuses reps that are not a whole number without sending anything', async () => {
    const user = userEvent.setup();
    renderHistory([record({})]);

    await user.click(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' }));
    const form = screen.getByRole('form', { name: 'Edit Back Squat set of 2026-03-02' });
    await user.clear(within(form).getByLabelText('Reps'));
    await user.type(within(form).getByLabelText('Reps'), '2.5');
    await user.click(within(form).getByRole('button', { name: 'Save' }));

    expect(await within(form).findByRole('alert')).toHaveTextContent('Enter reps as a whole number of 1 or more.');
    expect(mockUpdate).not.toHaveBeenCalled();
    const repsField = within(form).getByLabelText('Reps');
    expect(repsField).toHaveAttribute('aria-invalid', 'true');
    expect(repsField).toHaveFocus();
    expect(within(form).getByLabelText('Weight (lbs)')).not.toHaveAttribute('aria-invalid');
  });

  it('Escape closes the form like Cancel', async () => {
    const user = userEvent.setup();
    renderHistory([record({})]);

    await user.click(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' }));
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' })).toHaveFocus();
  });

  it('Cancel closes the form, sends nothing and returns focus to Edit', async () => {
    const user = userEvent.setup();
    renderHistory([record({})]);

    await user.click(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' }));
    expect(screen.getByLabelText('Weight (lbs)')).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' })).toHaveFocus();
  });

  it.each<[string, Partial<EnrichedRecord>, string]>([
    ['a complex round', { complex: 'Bear complex' }, 'A complex round has one weight for every lift'],
    [
      'a rest-pause set',
      { setStyle: 'rest_pause', stages: [{ weight: 225, reps: 3, restSeconds: 15 }] },
      'This set’s stages are weighed against its weight',
    ],
  ])('keeps the weight of %s fixed and sends only reps and notes', async (_name, overrides, hint) => {
    const user = userEvent.setup();
    mockUpdate.mockResolvedValue({} as LiftRecordResponse);
    renderHistory([record(overrides)]);

    await user.click(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' }));
    const form = screen.getByRole('form', { name: 'Edit Back Squat set of 2026-03-02' });
    const weight = within(form).getByLabelText('Weight (lbs)');
    expect(weight).toHaveAttribute('readonly');
    expect(weight).toHaveAccessibleDescription(expect.stringContaining(hint));
    expect(within(form).getByLabelText('Reps')).toHaveFocus();
    await user.type(weight, '0');
    await user.click(within(form).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate.mock.calls[0][2]).toEqual({ reps: 5, notes: '' });
  });

  it('shows what a 400 says is wrong with the set', async () => {
    const user = userEvent.setup();
    mockUpdate.mockRejectedValue(new ApiClientError('weight must not be greater than 10000', 400));
    renderHistory([record({})]);

    await user.click(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('weight must not be greater than 10000');
  });

  it('holds other rows’ Edit while a save is in flight, and says when it lands', async () => {
    const user = userEvent.setup();
    let land: (value: LiftRecordResponse) => void = () => {};
    mockUpdate.mockReturnValue(new Promise((resolve) => (land = resolve)));
    renderHistory([record({ id: 'a', date: '2026-03-02' }), record({ id: 'b', date: '2026-03-04' })]);

    await user.click(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-04' })).toBeDisabled();

    // Where focus is the moment "Set saved." shows (#3557): focus comes back in that same update,
    // so no later task, which a loaded run can delay, has to move it first.
    const status = screen.getByRole('status');
    let focusWhenSaved: Element | null | undefined;
    const observer = new MutationObserver(() => {
      if (focusWhenSaved === undefined && status.textContent === 'Set saved.') {
        focusWhenSaved = document.activeElement;
      }
    });
    observer.observe(status, { childList: true, characterData: true, subtree: true });

    land({} as LiftRecordResponse);
    await waitFor(() => expect(status).toHaveTextContent('Set saved.'));
    observer.disconnect();
    expect(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-04' })).toBeEnabled();
    expect(focusWhenSaved).toBe(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' }));
    expect(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' })).toHaveFocus();
  });

  it('moves focus to the search box when the refreshed rows no longer match it', async () => {
    const user = userEvent.setup();
    mockUpdate.mockResolvedValue({} as LiftRecordResponse);
    const props = { tmEntries: [], macrocycles: MACROCYCLES, unit: 'lbs' as const };
    const { rerender } = render(<HistoryTabs records={[record({ notes: 'belt' })]} {...props} />);

    await user.type(screen.getByRole('textbox', { name: 'Search records' }), 'belt');
    await user.click(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-02' }));
    await user.clear(screen.getByLabelText('Notes'));
    await user.type(screen.getByLabelText('Notes'), 'strap');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());

    // The refresh brings the saved note, which the search no longer matches.
    (document.activeElement as HTMLElement).blur();
    rerender(<HistoryTabs records={[record({ notes: 'strap' })]} {...props} />);

    expect(screen.getByRole('textbox', { name: 'Search records' })).toHaveFocus();
  });
});

describe('Lift History set delete (#2158)', () => {
  const openForm = async (user: ReturnType<typeof userEvent.setup>, date = '2026-03-02') => {
    await user.click(screen.getByRole('button', { name: `Edit Back Squat set of ${date}` }));
    return screen.getByRole('form', { name: `Edit Back Squat set of ${date}` });
  };

  it('asks to confirm, deletes the set with its macrocycle id, and drops it from the list', async () => {
    const user = userEvent.setup();
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    mockDelete.mockResolvedValue(undefined);
    renderHistory([record({ id: 'a', date: '2026-03-02' }), record({ id: 'b', date: '2026-03-04', reps: 3 })]);

    const form = await openForm(user);
    await user.click(within(form).getByRole('button', { name: 'Delete Back Squat set of 2026-03-02' }));

    expect(confirm).toHaveBeenCalledWith('Delete Back Squat set of 2026-03-02 (225 lbs × 5)? This can’t be undone.');
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(mockDelete).toHaveBeenCalledWith('5-3-1', 'a', 'mc-2');
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(screen.queryByText('225 lbs × 5')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Back Squat set of 2026-03-02' })).not.toBeInTheDocument();
    expect(screen.getByText('225 lbs × 3')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Set deleted.');
    // The set's row went with its Edit button, so focus goes to the next set's.
    expect(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-04' })).toHaveFocus();
  });

  it('lists the same set again once it is logged again after the refresh', async () => {
    const user = userEvent.setup();
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    mockDelete.mockResolvedValue(undefined);
    const props = { tmEntries: [], macrocycles: MACROCYCLES, unit: 'lbs' as const };
    const other = record({ id: 'b', date: '2026-03-04', reps: 3 });
    const { rerender } = render(<HistoryTabs records={[record({}), other]} {...props} />);

    await user.click(within(await openForm(user)).getByRole('button', { name: 'Delete Back Squat set of 2026-03-02' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    // The refresh no longer has the set; a later one has it again, under the same id.
    rerender(<HistoryTabs records={[other]} {...props} />);
    rerender(<HistoryTabs records={[record({}), other]} {...props} />);

    expect(screen.getByText('225 lbs × 5')).toBeInTheDocument();
  });

  it('sends focus to the search box when no other set has an Edit', async () => {
    const user = userEvent.setup();
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    mockDelete.mockResolvedValue(undefined);
    renderHistory([record({}), record({ id: 'imported', macrocycleNum: 1, date: '2026-01-05' })]);

    await user.click(within(await openForm(user)).getByRole('button', { name: 'Delete Back Squat set of 2026-03-02' }));

    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Search records' })).toHaveFocus());
  });

  it('sends nothing when the confirm is cancelled, and keeps the form open', async () => {
    const user = userEvent.setup();
    jest.spyOn(window, 'confirm').mockReturnValue(false);
    renderHistory([record({})]);

    const form = await openForm(user);
    await user.click(within(form).getByRole('button', { name: 'Delete Back Squat set of 2026-03-02' }));

    expect(mockDelete).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(form).toBeInTheDocument();
    expect(screen.getByText('225 lbs × 5')).toBeInTheDocument();
  });

  it('shows the API reason for a refused delete and keeps the set', async () => {
    const user = userEvent.setup();
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    const message = "Macrocycle 2 of '5-3-1' is imported history and can't be changed. Undo its import to correct it.";
    mockDelete.mockRejectedValue(new ApiClientError(message, 409, 'macrocycle-read-only'));
    renderHistory([record({})]);

    const form = await openForm(user);
    await user.click(within(form).getByRole('button', { name: 'Delete Back Squat set of 2026-03-02' }));

    expect(await within(form).findByRole('alert')).toHaveTextContent(message);
    expect(refresh).not.toHaveBeenCalled();
    expect(mockLog).toHaveBeenCalledWith('deleteLiftRecord', expect.any(ApiClientError), {
      program: '5-3-1',
      id: 'rec-1',
      from: 'history',
    });
    expect(screen.getByText('225 lbs × 5')).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Delete Back Squat set of 2026-03-02' })).toBeEnabled();
  });

  it('falls back to a generic message for an unexpected delete failure', async () => {
    const user = userEvent.setup();
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    mockDelete.mockRejectedValue(new Error('network down'));
    renderHistory([record({})]);

    const form = await openForm(user);
    await user.click(within(form).getByRole('button', { name: 'Delete Back Squat set of 2026-03-02' }));

    expect(await within(form).findByRole('alert')).toHaveTextContent('Deleting the set failed. Try again in a moment.');
  });

  it('holds the form’s buttons and other rows’ Edit while a delete is in flight', async () => {
    const user = userEvent.setup();
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    let land: () => void = () => {};
    mockDelete.mockReturnValue(new Promise<void>((resolve) => (land = resolve)));
    renderHistory([record({ id: 'a', date: '2026-03-02' }), record({ id: 'b', date: '2026-03-04' })]);

    const form = await openForm(user);
    await user.click(within(form).getByRole('button', { name: 'Delete Back Squat set of 2026-03-02' }));
    expect(within(form).getByRole('button', { name: 'Delete Back Squat set of 2026-03-02' })).toHaveTextContent('Deleting…');
    expect(within(form).getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(within(form).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-04' })).toBeDisabled();

    land();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Set deleted.'));
    expect(screen.getByRole('button', { name: 'Edit Back Squat set of 2026-03-04' })).toBeEnabled();
  });
});

// #2976: a bodyweight set the logger stored as added load is edited as its total.
describe('Lift History set edit, bodyweight lifts (#2976)', () => {
  const chinUp = record({ lift: 'Chin-up', weight: 25, loggedBodyWeight: 180 });

  it('pre-fills the total, says the body weight is in it, and saves the added load', async () => {
    const user = userEvent.setup();
    mockUpdate.mockResolvedValue({} as LiftRecordResponse);
    renderHistory([chinUp]);

    await user.click(screen.getByRole('button', { name: 'Edit Chin-up set of 2026-03-02' }));
    const form = screen.getByRole('form', { name: 'Edit Chin-up set of 2026-03-02' });
    const weight = within(form).getByLabelText('Total weight (lbs)');
    expect(weight).toHaveValue(205);
    expect(weight).toHaveAccessibleDescription('Includes the 180 lbs body weight this set was logged with.');
    await user.clear(weight);
    await user.type(weight, '210');
    await user.click(within(form).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    expect(mockUpdate).toHaveBeenCalledWith('5-3-1', 'rec-1', { weight: 30, reps: 5, notes: '' }, 'mc-2');
  });

  it('in kg, saves a reps change to a set with nothing added, leaving its weight out', async () => {
    const user = userEvent.setup();
    mockUpdate.mockResolvedValue({} as LiftRecordResponse);
    renderHistory([{ ...chinUp, weight: 0 }], 'kg');

    await user.click(screen.getByRole('button', { name: 'Edit Chin-up set of 2026-03-02' }));
    const form = screen.getByRole('form', { name: 'Edit Chin-up set of 2026-03-02' });
    await user.clear(within(form).getByLabelText('Reps'));
    await user.type(within(form).getByLabelText('Reps'), '6');
    await user.click(within(form).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    expect(mockUpdate).toHaveBeenCalledWith('5-3-1', 'rec-1', { reps: 6, notes: '' }, 'mc-2');
  });

  it('in kg, takes a typed total at the body weight as about nothing added, not as under it', async () => {
    const user = userEvent.setup();
    mockUpdate.mockResolvedValue({} as LiftRecordResponse);
    renderHistory([chinUp], 'kg');

    await user.click(screen.getByRole('button', { name: 'Edit Chin-up set of 2026-03-02' }));
    const form = screen.getByRole('form', { name: 'Edit Chin-up set of 2026-03-02' });
    const weight = within(form).getByLabelText('Total weight (kg)');
    await user.clear(weight);
    // 180 lbs, as History shows it in kg.
    await user.type(weight, '81.65');
    await user.click(within(form).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    // 81.65 kg is 180.006 lbs: what's stored is the hundredth of a pound over, never a refusal.
    expect(mockUpdate.mock.calls[0]?.[2].weight).toBeCloseTo(0, 1);
  });

  it('refuses a total under the set’s body weight', async () => {
    const user = userEvent.setup();
    renderHistory([chinUp]);

    await user.click(screen.getByRole('button', { name: 'Edit Chin-up set of 2026-03-02' }));
    const form = screen.getByRole('form', { name: 'Edit Chin-up set of 2026-03-02' });
    const weight = within(form).getByLabelText('Total weight (lbs)');
    await user.clear(weight);
    await user.type(weight, '25');
    await user.click(within(form).getByRole('button', { name: 'Save' }));

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Enter the total weight, at least the 180 lbs body weight this set was logged with.',
    );
    expect(weight).toHaveFocus();
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});
