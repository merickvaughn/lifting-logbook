import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@lifting-logbook/api-client';
import type { PhaseStretchResponse } from '@lifting-logbook/types';
import { createPhaseStretch, deletePhaseStretch, updatePhaseStretch } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import PhaseStretchesEditor from './PhaseStretchesEditor';

jest.mock('@/lib/client-api', () => ({
  createPhaseStretch: jest.fn(),
  updatePhaseStretch: jest.fn(),
  deletePhaseStretch: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockedCreate = createPhaseStretch as jest.Mock;
const mockedUpdate = updatePhaseStretch as jest.Mock;
const mockedDelete = deletePhaseStretch as jest.Mock;

const CUT: PhaseStretchResponse = {
  id: 'cut-1',
  setting: 'diet',
  phase: 'cut',
  startDate: '2026-01-05',
  endDate: null,
  createdAt: '2026-12-09T00:00:00.000Z',
};

const OLD_BULK: PhaseStretchResponse = {
  id: 'bulk-0',
  setting: 'diet',
  phase: 'bulk',
  startDate: '2025-09-01',
  endDate: '2025-12-31',
  createdAt: '2026-12-09T00:00:00.000Z',
};

/** Fills the open form's fields. Dates are typed whole, as a date picker sets them. */
async function fill(user: ReturnType<typeof userEvent.setup>, phase: string, start: string, end?: string) {
  const form = within(screen.getByRole('form'));
  await user.selectOptions(form.getByLabelText('Diet phase'), phase);
  const startField = form.getByLabelText('Start date');
  await user.clear(startField);
  await user.type(startField, start);
  const endField = form.getByLabelText(/End date/);
  await user.clear(endField);
  if (end !== undefined) await user.type(endField, end);
}

beforeEach(() => jest.clearAllMocks());

describe('PhaseStretchesEditor (#1563)', () => {
  it('lists stretches newest first, with an open one shown as running onward', () => {
    render(<PhaseStretchesEditor setting="diet" initialStretches={[OLD_BULK, CUT]} />);

    const items = within(screen.getByRole('list', { name: 'Your diet phases' })).getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringContaining('Cut Jan 5, 2026 onward'),
      expect.stringContaining('Bulk Sep 1, 2025 to Dec 31, 2025'),
    ]);
  });

  it('labels the training phases, Power as plyometric', async () => {
    const user = userEvent.setup();
    render(<PhaseStretchesEditor setting="training" initialStretches={[]} />);

    expect(screen.getByText('No training phases yet.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add training phase' }));
    const options = within(screen.getByLabelText('Training phase')).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Choose…', 'Hypertrophy', 'Strength', 'Power (plyometric)', 'Peaking', 'Maintenance']);
  });

  it('adds a stretch, edits its end date and deletes it', async () => {
    const user = userEvent.setup();
    const bulk: PhaseStretchResponse = { ...CUT, id: 'bulk-1', phase: 'bulk', startDate: '2026-04-01' };
    mockedCreate.mockResolvedValue({ ok: true, data: bulk });
    render(<PhaseStretchesEditor setting="diet" initialStretches={[CUT]} />);

    // Add: the open cut ends the day before, as the API ended it.
    await user.click(screen.getByRole('button', { name: 'Add diet phase' }));
    expect(screen.getByLabelText('Diet phase')).toHaveFocus();
    await fill(user, 'bulk', '2026-04-01');
    await user.click(screen.getByRole('button', { name: 'Save diet phase' }));

    expect(mockedCreate).toHaveBeenCalledWith({ setting: 'diet', phase: 'bulk', startDate: '2026-04-01', endDate: null });
    const list = within(screen.getByRole('list', { name: 'Your diet phases' }));
    expect(list.getAllByRole('listitem').map((i) => i.textContent)).toEqual([
      expect.stringContaining('Bulk Apr 1, 2026 onward'),
      expect.stringContaining('Cut Jan 5, 2026 to Mar 31, 2026'),
    ]);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Saved Bulk, Apr 1, 2026 onward. Cut now ends Mar 31, 2026.',
    );
    expect(screen.getByRole('button', { name: 'Add diet phase' })).toHaveFocus();

    // Edit the new stretch's end date.
    const ended = { ...bulk, endDate: '2026-06-30' };
    mockedUpdate.mockResolvedValue({ ok: true, data: ended });
    await user.click(screen.getByRole('button', { name: 'Edit Bulk, Apr 1, 2026 onward' }));
    const endField = screen.getByLabelText(/End date/);
    await user.type(endField, '2026-06-30');
    await user.click(screen.getByRole('button', { name: 'Save diet phase' }));

    expect(mockedUpdate).toHaveBeenCalledWith('bulk-1', { phase: 'bulk', startDate: '2026-04-01', endDate: '2026-06-30' });
    expect(list.getByText('Apr 1, 2026 to Jun 30, 2026')).toBeInTheDocument();

    // Delete it, after confirming.
    mockedDelete.mockResolvedValue(undefined);
    await user.click(screen.getByRole('button', { name: 'Delete Bulk, Apr 1, 2026 to Jun 30, 2026' }));
    expect(screen.getByRole('button', { name: 'Yes, delete Bulk, Apr 1, 2026 to Jun 30, 2026' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Yes, delete Bulk, Apr 1, 2026 to Jun 30, 2026' }));

    expect(mockedDelete).toHaveBeenCalledWith('bulk-1');
    expect(list.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('Deleted Bulk, Apr 1, 2026 to Jun 30, 2026.');
  });

  it('shows the API’s message on an overlap this page’s list can’t explain', async () => {
    const user = userEvent.setup();
    // Added in another tab, so this page doesn't list it.
    const message = 'This overlaps the bulk stretch from 2025-09-01 to 2025-12-31';
    mockedCreate.mockResolvedValue({ ok: false, conflictMessage: message });
    render(<PhaseStretchesEditor setting="diet" initialStretches={[]} />);

    await user.click(screen.getByRole('button', { name: 'Add diet phase' }));
    await fill(user, 'cut', '2025-12-01', '2026-01-31');
    await user.click(screen.getByRole('button', { name: 'Save diet phase' }));

    expect(screen.getByRole('alert')).toHaveTextContent(message);
  });

  it('names the stretch in the way, as the list does, on an overlapping add, and keeps the form open', async () => {
    const user = userEvent.setup();
    const message = 'This overlaps the bulk stretch from 2025-09-01 to 2025-12-31';
    mockedCreate.mockResolvedValue({ ok: false, conflictMessage: message });
    render(<PhaseStretchesEditor setting="diet" initialStretches={[OLD_BULK]} />);

    await user.click(screen.getByRole('button', { name: 'Add diet phase' }));
    await fill(user, 'cut', '2025-12-01', '2026-01-31');
    await user.click(screen.getByRole('button', { name: 'Save diet phase' }));

    // In the form, beside the Save button, and saying what to do.
    expect(within(screen.getByRole('form', { name: 'New diet phase' })).getByRole('alert')).toHaveTextContent(
      'This overlaps Bulk, Sep 1, 2025 to Dec 31, 2025. Change the dates, or edit that one first.',
    );
    expect(screen.getByLabelText('Start date')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Start date')).toHaveFocus();
    expect(screen.getByRole('form', { name: 'New diet phase' })).toBeInTheDocument();
    expect(logClientError).not.toHaveBeenCalled();
  });

  it('names the earlier of two stretches in the way', async () => {
    const user = userEvent.setup();
    const cut = { ...CUT, endDate: '2026-03-31' };
    const bulk = { ...CUT, id: 'bulk-1', phase: 'bulk' as const, startDate: '2026-04-01' };
    mockedCreate.mockResolvedValue({ ok: false, conflictMessage: 'from the API' });
    render(<PhaseStretchesEditor setting="diet" initialStretches={[cut, bulk]} />);

    await user.click(screen.getByRole('button', { name: 'Add diet phase' }));
    await fill(user, 'recomp', '2026-02-01');
    await user.click(screen.getByRole('button', { name: 'Save diet phase' }));

    expect(screen.getByRole('alert')).toHaveTextContent('This overlaps Cut, Jan 5, 2026 to Mar 31, 2026.');
  });

  it('refuses an end date before the start date without asking the API', async () => {
    const user = userEvent.setup();
    render(<PhaseStretchesEditor setting="diet" initialStretches={[]} />);

    await user.click(screen.getByRole('button', { name: 'Add diet phase' }));
    await fill(user, 'cut', '2026-03-01', '2026-02-01');
    await user.click(screen.getByRole('button', { name: 'Save diet phase' }));

    expect(screen.getByRole('alert')).toHaveTextContent('The end date can’t be before the start date.');
    expect(screen.getByLabelText(/End date/)).toHaveFocus();
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('asks for a phase and a start date before saving', async () => {
    const user = userEvent.setup();
    render(<PhaseStretchesEditor setting="diet" initialStretches={[]} />);

    await user.click(screen.getByRole('button', { name: 'Add diet phase' }));
    await user.click(screen.getByRole('button', { name: 'Save diet phase' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a diet phase.');

    await user.selectOptions(screen.getByLabelText('Diet phase'), 'cut');
    await user.click(screen.getByRole('button', { name: 'Save diet phase' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the date it started.');
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('reports a failed add through logClientError and says to try again', async () => {
    const user = userEvent.setup();
    const err = new Error('network down');
    mockedCreate.mockRejectedValue(err);
    render(<PhaseStretchesEditor setting="diet" initialStretches={[]} />);

    await user.click(screen.getByRole('button', { name: 'Add diet phase' }));
    await fill(user, 'cut', '2026-01-05');
    await user.click(screen.getByRole('button', { name: 'Save diet phase' }));

    await waitFor(() => expect(logClientError).toHaveBeenCalledWith('createPhaseStretch', err, { setting: 'diet' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t save the diet phase. Try again.');
  });

  it('drops a stretch deleted elsewhere when its edit gets a 404', async () => {
    const user = userEvent.setup();
    mockedUpdate.mockRejectedValue(new ApiClientError('Not found', 404));
    render(<PhaseStretchesEditor setting="diet" initialStretches={[CUT]} />);

    await user.click(screen.getByRole('button', { name: 'Edit Cut, Jan 5, 2026 onward' }));
    await user.click(screen.getByRole('button', { name: 'Save diet phase' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That diet phase was deleted elsewhere, so it wasn’t saved.');
    expect(screen.getByText('No diet phases yet.')).toBeInTheDocument();
    expect(logClientError).toHaveBeenCalledWith('updatePhaseStretch', expect.any(ApiClientError), {
      setting: 'diet',
      stretchId: 'cut-1',
    });
  });

  it('reports a failed delete and keeps the stretch', async () => {
    const user = userEvent.setup();
    const err = new Error('boom');
    mockedDelete.mockRejectedValue(err);
    render(<PhaseStretchesEditor setting="diet" initialStretches={[CUT]} />);

    await user.click(screen.getByRole('button', { name: 'Delete Cut, Jan 5, 2026 onward' }));
    await user.click(screen.getByRole('button', { name: 'Yes, delete Cut, Jan 5, 2026 onward' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t delete the diet phase. Try again.');
    expect(logClientError).toHaveBeenCalledWith('deletePhaseStretch', err, { setting: 'diet', stretchId: 'cut-1' });
    expect(screen.getByText('Jan 5, 2026 onward')).toBeInTheDocument();
  });
});
