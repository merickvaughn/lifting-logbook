import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@lifting-logbook/api-client';
import { newFocusBlock } from '@lifting-logbook/view-models';
import type { FocusBlockResponse, PhaseStretchResponse } from '@lifting-logbook/types';
import {
  createFocusBlock,
  createPhaseStretch,
  deletePhaseStretch,
  fetchFocusBlocks,
  fetchPhaseStretches,
  updatePhaseStretch,
} from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import PhaseStretchesEditor from './PhaseStretchesEditor';

jest.mock('@/lib/client-api', () => ({
  fetchPhaseStretches: jest.fn(),
  createPhaseStretch: jest.fn(),
  updatePhaseStretch: jest.fn(),
  deletePhaseStretch: jest.fn(),
  fetchFocusBlocks: jest.fn(),
  createFocusBlock: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
// The real race, with a limit short enough to reach in a test.
jest.mock('@/lib/with-timeout', () => {
  const { withTimeout } = jest.requireActual('@/lib/with-timeout');
  return {
    withTimeout: (promise: Promise<unknown>, ms: number, ...rest: unknown[]) =>
      withTimeout(promise, Math.min(ms, 50), ...rest),
  };
});
jest.mock('@/lib/calendarDay', () => ({
  ...jest.requireActual('@/lib/calendarDay'),
  localToday: () => '2026-12-16',
}));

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
  focusSuggestionDismissed: false,
  createdAt: '2026-12-09T00:00:00.000Z',
};

const OLD_BULK: PhaseStretchResponse = {
  id: 'bulk-0',
  setting: 'diet',
  phase: 'bulk',
  startDate: '2025-09-01',
  endDate: '2025-12-31',
  focusSuggestionDismissed: false,
  createdAt: '2026-12-09T00:00:00.000Z',
};

/** Fills the open form's fields. Dates are typed whole, as a date picker sets them. */
async function fill(user: ReturnType<typeof userEvent.setup>, phase: string, start: string, end?: string) {
  const form = within(screen.getByRole('form'));
  await user.selectOptions(form.getByLabelText(/^(Diet|Training) phase$/), phase);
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
    // The list shows the read-back after the save resolves, which can lag under load (#2819).
    await waitFor(() =>
      expect(list.getAllByRole('listitem').map((i) => i.textContent)).toEqual([
        expect.stringContaining('Bulk Apr 1, 2026 onward'),
        expect.stringContaining('Cut Jan 5, 2026 to Mar 31, 2026'),
      ]),
    );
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
    expect(await list.findByText('Apr 1, 2026 to Jun 30, 2026')).toBeInTheDocument();

    // Delete it, after confirming.
    mockedDelete.mockResolvedValue(undefined);
    await user.click(screen.getByRole('button', { name: 'Delete Bulk, Apr 1, 2026 to Jun 30, 2026' }));
    expect(screen.getByRole('button', { name: 'Yes, delete Bulk, Apr 1, 2026 to Jun 30, 2026' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Yes, delete Bulk, Apr 1, 2026 to Jun 30, 2026' }));

    expect(mockedDelete).toHaveBeenCalledWith('bulk-1');
    await waitFor(() => expect(list.getAllByRole('listitem')).toHaveLength(1));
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
    expect(screen.getByLabelText('Start date')).toHaveFocus();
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

describe('PhaseStretchesEditor — the focus block a training phase suggests (#2478)', () => {
  const mockedBlocks = fetchFocusBlocks as jest.Mock;
  const mockedAddBlock = createFocusBlock as jest.Mock;
  const POWER: PhaseStretchResponse = {
    id: 'power-1',
    setting: 'training',
    phase: 'power',
    startDate: '2027-01-04',
    endDate: null,
    focusSuggestionDismissed: false,
    createdAt: '2026-12-16T00:00:00.000Z',
  };
  const powerBlock = (start: string): FocusBlockResponse => ({
    ...newFocusBlock('Power', start),
    id: 'block-1',
    series: 's',
    align: 'custom',
    start,
    period: 'quarterly',
    priority: 1,
    deload: 'none',
    version: 1,
    status: 'queued',
    rangeStart: start,
    rangeEnd: start,
  });

  /** Adds the stretch through the form, with the API storing it as given. */
  async function addPhase(saved: PhaseStretchResponse) {
    const user = userEvent.setup();
    mockedCreate.mockResolvedValue({ ok: true, data: saved });
    mockedFetch.mockResolvedValue([saved]);
    render(<PhaseStretchesEditor setting={saved.setting} initialStretches={[]} />);
    await user.click(screen.getByRole('button', { name: /^Add (diet|training) phase$/ }));
    await fill(user, saved.phase, saved.startDate, saved.endDate ?? undefined);
    await user.click(screen.getByRole('button', { name: /^Save (diet|training) phase$/ }));
    await screen.findByText(/^Saved /);
    return user;
  }
  const offer = () => screen.queryByRole('region', { name: 'Power focus block' });

  beforeEach(() => mockedBlocks.mockResolvedValue([]));

  it.each([
    ['an open phase', null, 'quarterly', 'Jan 4 – Apr 3'],
    ['ten weeks', '2027-03-14', 'quarterly', 'Jan 4 – Apr 3'],
    ['a day under ten weeks', '2027-03-13', 'monthly', 'Jan 4 – Feb 3'],
  ])('offers a Power block from the start of %s, and adds it only when confirmed', async (_name, endDate, period, runs) => {
    const user = await addPhase({ ...POWER, endDate });
    const question = screen.getByText('Also start a Power focus block from this phase’s start?');
    expect(question).toHaveFocus();
    expect(offer()).toHaveTextContent(`It runs for a ${period === 'quarterly' ? 'quarter' : 'month'}, ${runs}, and adds one lift to each workout, in turn: Power Clean, Clean and Press, Push Press.`);
    expect(mockedAddBlock).not.toHaveBeenCalled();

    mockedAddBlock.mockResolvedValue({ ...powerBlock('2027-01-04'), period });
    await user.click(screen.getByRole('button', { name: 'Start focus block' }));
    expect(mockedAddBlock).toHaveBeenCalledTimes(1);
    expect(mockedAddBlock).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'Power', align: 'custom', start: '2027-01-04', period }),
      '2026-12-16',
    );
    expect(await screen.findByText(`Added the Power focus block, ${runs}.`)).toBeInTheDocument();
    expect(offer()).toBeNull();
    expect(screen.getByRole('link', { name: 'See it on Focus work' })).toHaveAttribute('href', '/programs/focus?block=block-1');
    expect(screen.getByRole('button', { name: 'Add training phase' })).toHaveFocus();
  });

  it('saves only the phase when the offer is declined', async () => {
    const user = await addPhase(POWER);
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    expect(offer()).toBeNull();
    expect(screen.getByRole('button', { name: 'Add training phase' })).toHaveFocus();
    expect(screen.getByText('Jan 4, 2027 onward')).toBeInTheDocument();
    expect(mockedAddBlock).not.toHaveBeenCalled();
    expect(mockedUpdate).not.toHaveBeenCalled();
  });

  it('offers to start today when a block from the phase’s start would be over', async () => {
    await addPhase({ ...POWER, startDate: '2026-03-02' });
    expect(screen.getByText('Also start a Power focus block today?')).toBeInTheDocument();
    expect(offer()).toHaveTextContent('It runs for a quarter, Dec 16 – Mar 15,');
  });

  it.each([
    ['Hypertrophy', { setting: 'training', phase: 'hypertrophy' }],
    ['a diet phase', { setting: 'diet', phase: 'cut' }],
  ] as const)('offers nothing for %s, and reads no focus blocks for it', async (_name, phase) => {
    await addPhase({ ...POWER, ...phase });
    expect(screen.queryByRole('button', { name: 'Start focus block' })).toBeNull();
    expect(mockedBlocks).not.toHaveBeenCalled();
  });

  it('offers nothing when the lifter has a Power block over the phase already', async () => {
    mockedBlocks.mockResolvedValue([powerBlock('2027-01-10')]);
    await addPhase(POWER);
    expect(mockedBlocks).toHaveBeenCalledWith('2026-12-16');
    expect(offer()).toBeNull();
  });

  it('saves the phase and offers nothing when the focus blocks can’t be read', async () => {
    const down = new Error('API down');
    mockedBlocks.mockRejectedValue(down);
    await addPhase(POWER);
    expect(screen.getByRole('status')).toHaveTextContent('Saved Power (plyometric), Jan 4, 2027 onward.');
    expect(offer()).toBeNull();
    expect(logClientError).toHaveBeenCalledWith('fetchFocusBlocks', down, { stretchId: 'power-1' });
  });

  it('keeps the offer open when the block can’t be confirmed, and sends the same block again', async () => {
    const user = await addPhase(POWER);
    mockedAddBlock.mockRejectedValueOnce(new Error('network'));
    await user.click(screen.getByRole('button', { name: 'Start focus block' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t confirm the focus block was added.');

    mockedAddBlock.mockResolvedValue(powerBlock('2027-01-04'));
    await user.click(screen.getByRole('button', { name: 'Start focus block' }));
    expect(await screen.findByText(/^Added the Power focus block/)).toBeInTheDocument();
    expect(mockedAddBlock.mock.calls[1]).toEqual(mockedAddBlock.mock.calls[0]);
  });

  it('gives up on focus blocks that don’t answer, and shows the phase saved', async () => {
    mockedBlocks.mockReturnValue(new Promise(() => {}));
    await addPhase(POWER);
    expect(screen.getByRole('status')).toHaveTextContent('Saved Power (plyometric), Jan 4, 2027 onward.');
    expect(screen.getByRole('button', { name: 'Add training phase' })).toBeEnabled();
    expect(offer()).toBeNull();
    expect(logClientError).toHaveBeenCalledWith('fetchFocusBlocks', new Error('No answer in 3000 ms'), { stretchId: 'power-1' });
  });

  it('holds the phases while the block is being created, so its answer can’t close a form', async () => {
    const user = await addPhase(POWER);
    let answer: (created: FocusBlockResponse) => void = () => {};
    mockedAddBlock.mockReturnValue(new Promise<FocusBlockResponse>((resolve) => (answer = resolve)));
    await user.click(screen.getByRole('button', { name: 'Start focus block' }));
    const held = [/^Add training phase/, /^Edit Power/, /^Delete Power/, /^Starting…/, /^Not now/];
    for (const name of held) expect(screen.getByRole('button', { name })).toBeDisabled();

    await act(async () => answer(powerBlock('2027-01-04')));
    expect(await screen.findByText(/^Added the Power focus block/)).toBeInTheDocument();
    for (const name of held.slice(0, 3)) expect(screen.getByRole('button', { name })).toBeEnabled();
  });

  it('clears the offer when the lifter goes on to another phase', async () => {
    const user = await addPhase(POWER);
    await user.click(screen.getByRole('button', { name: 'Add training phase' }));
    expect(offer()).toBeNull();
  });

  describe('a phase whose block is already planned', () => {
    const left = 'Your Power focus block, Jan 4 – Apr 3, is still planned.';
    const focusLink = () => screen.queryByRole('link', { name: 'See it on Focus work' });

    /** Saves the Power phase as `saved` through its Edit form. */
    async function change(saved: PhaseStretchResponse) {
      const user = userEvent.setup();
      mockedUpdate.mockResolvedValue({ ok: true, data: saved });
      render(<PhaseStretchesEditor setting="training" initialStretches={[POWER]} />);
      await user.click(screen.getByRole('button', { name: /^Edit Power/ }));
      await fill(user, saved.phase, saved.startDate);
      await user.click(screen.getByRole('button', { name: 'Save training phase' }));
      await screen.findByText(/^Saved /);
      return user;
    }
    beforeEach(() => mockedBlocks.mockResolvedValue([powerBlock('2027-01-04')]));

    it('says the block stays when the phase changes, beside the new phase’s offer', async () => {
      await change({ ...POWER, phase: 'peaking' });
      expect(screen.getByRole('status')).toHaveTextContent(`Saved Peaking, Jan 4, 2027 onward. ${left}`);
      expect(focusLink()).toHaveAttribute('href', '/programs/focus?block=block-1');
      expect(screen.getByRole('region', { name: 'Maximal strength focus block' })).toBeInTheDocument();
    });

    it('says so when the phase changes to one that suggests nothing', async () => {
      await change({ ...POWER, phase: 'hypertrophy' });
      expect(screen.getByRole('status')).toHaveTextContent(left);
      expect(screen.queryByRole('button', { name: 'Start focus block' })).toBeNull();
    });

    it('says nothing of it when the block still goes with the phase', async () => {
      await change({ ...POWER, startDate: '2027-01-11' });
      expect(screen.getByRole('status')).toHaveTextContent(/^Saved Power \(plyometric\), Jan 11, 2027 onward\.$/);
      expect(focusLink()).toBeNull();
    });

    it('names every block the phase leaves', async () => {
      const next = { ...powerBlock('2027-04-04'), id: 'block-2' };
      mockedBlocks.mockResolvedValue([powerBlock('2027-01-04'), next]);
      await change({ ...POWER, phase: 'hypertrophy' });
      expect(screen.getByRole('status')).toHaveTextContent(
        'Your Power focus blocks, Jan 4 – Apr 3 and Apr 4 – Jul 3, are still planned.',
      );
      expect(screen.getByRole('link', { name: 'See them on Focus work' })).toHaveAttribute(
        'href',
        '/programs/focus?block=block-1',
      );
    });

    it('says so when adding another phase ends it before the block starts', async () => {
      const user = userEvent.setup();
      const added: PhaseStretchResponse = { ...POWER, id: 'hyper-1', phase: 'hypertrophy', startDate: '2027-04-04' } as PhaseStretchResponse;
      mockedBlocks.mockResolvedValue([powerBlock('2027-01-04'), { ...powerBlock('2027-04-04'), id: 'block-2' }]);
      mockedCreate.mockResolvedValue({ ok: true, data: added });
      mockedFetch.mockResolvedValue([{ ...POWER, endDate: '2027-04-03' }, added]);
      render(<PhaseStretchesEditor setting="training" initialStretches={[POWER]} />);
      await user.click(screen.getByRole('button', { name: 'Add training phase' }));
      await fill(user, 'hypertrophy', '2027-04-04');
      await user.click(screen.getByRole('button', { name: 'Save training phase' }));
      await screen.findByText(/^Saved /);
      // The first block still runs in the Power phase; only the next one is left over.
      expect(screen.getByRole('status')).toHaveTextContent(
        'Power (plyometric) now ends Apr 3, 2027. Your Power focus block, Apr 4 – Jul 3, is still planned.',
      );
      expect(focusLink()).toHaveAttribute('href', '/programs/focus?block=block-2');
    });

    it('says so when the phase is deleted, and still deletes it when the blocks can’t be read', async () => {
      const user = userEvent.setup();
      mockedDelete.mockResolvedValue(undefined);
      const { unmount } = render(<PhaseStretchesEditor setting="training" initialStretches={[POWER]} />);
      await user.click(screen.getByRole('button', { name: /^Delete Power/ }));
      await user.click(screen.getByRole('button', { name: /^Yes, delete Power/ }));
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(`Deleted Power (plyometric), Jan 4, 2027 onward. ${left}`),
      );
      expect(focusLink()).toBeInTheDocument();
      unmount();

      mockedBlocks.mockRejectedValue(new Error('API down'));
      render(<PhaseStretchesEditor setting="training" initialStretches={[POWER]} />);
      await user.click(screen.getByRole('button', { name: /^Delete Power/ }));
      await user.click(screen.getByRole('button', { name: /^Yes, delete Power/ }));
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(/^Deleted Power \(plyometric\), Jan 4, 2027 onward\.$/),
      );
      expect(screen.getByText('No training phases yet.')).toBeInTheDocument();
    });
  });

  it('clears the offer when its phase is deleted', async () => {
    const user = await addPhase(POWER);
    mockedDelete.mockResolvedValue(undefined);
    await user.click(screen.getByRole('button', { name: /^Delete Power/ }));
    await user.click(screen.getByRole('button', { name: /^Yes, delete Power/ }));
    expect(await screen.findByText(/^Deleted Power/)).toBeInTheDocument();
    expect(offer()).toBeNull();
  });
});
