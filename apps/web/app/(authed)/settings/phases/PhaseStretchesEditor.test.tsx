import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@lifting-logbook/api-client';
import type { PhaseStretchResponse } from '@lifting-logbook/types';
import { createPhaseStretch, deletePhaseStretch, fetchPhaseStretches, updatePhaseStretch } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import PhaseStretchesEditor from './PhaseStretchesEditor';

jest.mock('@/lib/client-api', () => ({
  fetchPhaseStretches: jest.fn(),
  createPhaseStretch: jest.fn(),
  updatePhaseStretch: jest.fn(),
  deletePhaseStretch: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockedFetch = fetchPhaseStretches as jest.Mock;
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
    // As stored after the add: the API ended the open cut the day before. A training stretch in
    // the same read stays out of this section.
    const strength: PhaseStretchResponse = { ...CUT, id: 'str-1', setting: 'training', phase: 'strength' };
    mockedFetch.mockResolvedValue([{ ...CUT, endDate: '2026-03-31' }, bulk, strength]);
    render(<PhaseStretchesEditor setting="diet" initialStretches={[CUT]} />);

    // Add: the list is read back, showing the cut as the API ended it.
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
    // Focus moves in an effect after the save and the read back.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add diet phase' })).toHaveFocus());

    // Edit the new stretch's end date.
    const ended = { ...bulk, endDate: '2026-06-30' };
    mockedUpdate.mockResolvedValue({ ok: true, data: ended });
    await user.click(screen.getByRole('button', { name: 'Edit Bulk, Apr 1, 2026 onward' }));
    const endField = screen.getByLabelText(/End date/);
    await user.type(endField, '2026-06-30');
    await user.click(screen.getByRole('button', { name: 'Save diet phase' }));

    expect(mockedUpdate).toHaveBeenCalledWith('bulk-1', { phase: 'bulk', startDate: '2026-04-01', endDate: '2026-06-30' });
    expect(list.getByText('Apr 1, 2026 to Jun 30, 2026')).toBeInTheDocument();
    // Until the save has moved focus back, it would take it from the delete's confirm button.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add diet phase' })).toHaveFocus());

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
    // The list can't be read back, so the page can't name the stretch itself.
    const message = 'This overlaps the bulk stretch from 2025-09-01 to 2025-12-31';
    mockedCreate.mockResolvedValue({ ok: false, conflictMessage: message });
    const readErr = new Error('API down');
    mockedFetch.mockRejectedValue(readErr);
    render(<PhaseStretchesEditor setting="diet" initialStretches={[OLD_BULK]} />);

    await user.click(screen.getByRole('button', { name: 'Add diet phase' }));
    await fill(user, 'cut', '2025-12-01', '2026-01-31');
    await user.click(screen.getByRole('button', { name: 'Save diet phase' }));

    // The API's message ends without a full stop; one is added before the advice.
    expect(screen.getByRole('alert')).toHaveTextContent(
      `${message}. Change the dates, or edit that one first.`,
    );
    expect(logClientError).toHaveBeenCalledWith('fetchPhaseStretches', readErr, { setting: 'diet' });
  });

  it('names the stretch in the way from the list as stored now, not the page’s out-of-date copy', async () => {
    const user = userEvent.setup();
    mockedCreate.mockResolvedValue({ ok: false, conflictMessage: 'from the API' });
    // In another tab, the bulk was shortened to October and a cut added in December.
    const shortBulk = { ...OLD_BULK, endDate: '2025-10-31' };
    const decCut: PhaseStretchResponse = { ...CUT, id: 'cut-dec', startDate: '2025-11-15', endDate: '2025-12-31' };
    mockedFetch.mockResolvedValue([shortBulk, decCut]);
    render(<PhaseStretchesEditor setting="diet" initialStretches={[OLD_BULK]} />);

    await user.click(screen.getByRole('button', { name: 'Add diet phase' }));
    await fill(user, 'recomp', '2025-12-01', '2025-12-20');
    await user.click(screen.getByRole('button', { name: 'Save diet phase' }));

    expect(screen.getByRole('alert')).toHaveTextContent('This overlaps Cut, Nov 15, 2025 to Dec 31, 2025.');
    // And the list now shows what is stored.
    expect(screen.getByText('Sep 1, 2025 to Oct 31, 2025')).toBeInTheDocument();
  });

  it('reports the stretch the API ended, not one the page’s out-of-date copy would pick', async () => {
    const user = userEvent.setup();
    // This page still lists only the open cut; another tab added a bulk from March, which ended it.
    const recomp: PhaseStretchResponse = { ...CUT, id: 'recomp-1', phase: 'recomp', startDate: '2026-04-01' };
    const bulk: PhaseStretchResponse = { ...CUT, id: 'bulk-1', phase: 'bulk', startDate: '2026-03-01', endDate: '2026-03-31' };
    mockedCreate.mockResolvedValue({ ok: true, data: recomp });
    mockedFetch.mockResolvedValue([{ ...CUT, endDate: '2026-02-28' }, bulk, recomp]);
    render(<PhaseStretchesEditor setting="diet" initialStretches={[CUT]} />);

    await user.click(screen.getByRole('button', { name: 'Add diet phase' }));
    await fill(user, 'recomp', '2026-04-01');
    await user.click(screen.getByRole('button', { name: 'Save diet phase' }));

    // The cut's end changed too, but in the other tab; the page can't tell which change was this
    // add's, so it reports one the read shows. The list itself is exactly what is stored.
    const list = within(screen.getByRole('list', { name: 'Your diet phases' }));
    expect(list.getAllByRole('listitem').map((i) => i.textContent)).toEqual([
      expect.stringContaining('Recomp Apr 1, 2026 onward'),
      expect.stringContaining('Bulk Mar 1, 2026 to Mar 31, 2026'),
      expect.stringContaining('Cut Jan 5, 2026 to Feb 28, 2026'),
    ]);
    expect(list.queryByText('Jan 5, 2026 to Mar 31, 2026')).not.toBeInTheDocument();
  });

  it('keeps the new stretch and says to reload when the list can’t be read back after an add', async () => {
    const user = userEvent.setup();
    const bulk: PhaseStretchResponse = { ...CUT, id: 'bulk-1', phase: 'bulk', startDate: '2026-04-01' };
    mockedCreate.mockResolvedValue({ ok: true, data: bulk });
    mockedFetch.mockRejectedValue(new Error('API down'));
    render(<PhaseStretchesEditor setting="diet" initialStretches={[CUT]} />);

    await user.click(screen.getByRole('button', { name: 'Add diet phase' }));
    await fill(user, 'bulk', '2026-04-01');
    await user.click(screen.getByRole('button', { name: 'Save diet phase' }));

    expect(screen.getByRole('status')).toHaveTextContent(
      'Saved Bulk, Apr 1, 2026 onward. Reload to see any phase it ended.',
    );
    // No guess at the cut's new end.
    expect(screen.getByText('Jan 5, 2026 onward')).toBeInTheDocument();
  });

  it('names the stretch in the way, as the list does, on an overlapping add, and keeps the form open', async () => {
    const user = userEvent.setup();
    const message = 'This overlaps the bulk stretch from 2025-09-01 to 2025-12-31';
    mockedCreate.mockResolvedValue({ ok: false, conflictMessage: message });
    mockedFetch.mockResolvedValue([OLD_BULK]);
    render(<PhaseStretchesEditor setting="diet" initialStretches={[OLD_BULK]} />);

    await user.click(screen.getByRole('button', { name: 'Add diet phase' }));
    await fill(user, 'cut', '2025-12-01', '2026-01-31');
    await user.click(screen.getByRole('button', { name: 'Save diet phase' }));

    // In the form, beside the Save button, and saying what to do.
    expect(within(screen.getByRole('form', { name: 'New diet phase' })).getByRole('alert')).toHaveTextContent(
      'This overlaps Bulk, Sep 1, 2025 to Dec 31, 2025. Change the dates, or edit that one first.',
    );
    expect(screen.getByLabelText('Start date')).toHaveAttribute('aria-invalid', 'true');
    await waitFor(() => expect(screen.getByLabelText('Start date')).toHaveFocus());
    expect(screen.getByRole('form', { name: 'New diet phase' })).toBeInTheDocument();
    expect(logClientError).not.toHaveBeenCalled();
  });

  it('names the earlier of two stretches in the way', async () => {
    const user = userEvent.setup();
    const cut = { ...CUT, endDate: '2026-03-31' };
    const bulk = { ...CUT, id: 'bulk-1', phase: 'bulk' as const, startDate: '2026-04-01' };
    mockedCreate.mockResolvedValue({ ok: false, conflictMessage: 'from the API' });
    mockedFetch.mockResolvedValue([cut, bulk]);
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
