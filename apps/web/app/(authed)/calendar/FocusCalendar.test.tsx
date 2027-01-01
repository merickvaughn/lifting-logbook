import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { defaultFocusPool } from '@lifting-logbook/core';
import type { PhaseStretchResponse } from '@lifting-logbook/types';
import FocusCalendar from './FocusCalendar';
import {
  createFocusBlock,
  deleteFocusBlock,
  fetchEquipment,
  fetchFocusBlocks,
  fetchFocusBlockSummary,
} from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import { makeBlock } from '@lifting-logbook/view-models/test-support/focusBlockFixture';

jest.mock('@/lib/client-api', () => ({
  createFocusBlock: jest.fn(),
  deleteFocusBlock: jest.fn(),
  fetchEquipment: jest.fn(),
  fetchFocusBlocks: jest.fn(),
  fetchFocusBlockSummary: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
jest.mock('@/lib/calendarDay', () => ({ ...jest.requireActual('@/lib/calendarDay'), localToday: jest.fn() }));
const mockToday = localToday as jest.MockedFunction<typeof localToday>;

const mockFetchBlocks = fetchFocusBlocks as jest.MockedFunction<typeof fetchFocusBlocks>;
const mockSummary = fetchFocusBlockSummary as jest.MockedFunction<typeof fetchFocusBlockSummary>;
const mockDelete = deleteFocusBlock as jest.MockedFunction<typeof deleteFocusBlock>;
const mockCreate = createFocusBlock as jest.MockedFunction<typeof createFocusBlock>;
const mockLog = logClientError as jest.MockedFunction<typeof logClientError>;
const mockEquipment = fetchEquipment as jest.MockedFunction<typeof fetchEquipment>;

const pct = (days: number) => (days / 212) * 100;

const SHOULDERS = makeBlock({
  id: 'sh',
  series: 's1',
  period: 'quarterly',
  onEnd: 'autoroll',
  nextArea: 'Back',
  rangeEnd: '2026-12-31',
  pool: [{ ...poolEntry('Lateral Raise') }, { ...poolEntry('Face Pull') }],
});
const BACK_ROLL = makeBlock({
  id: 'back',
  series: 's1',
  area: 'Back',
  period: 'quarterly',
  status: 'queued',
  priority: 3,
  start: '2027-01-01',
  rangeStart: '2027-01-01',
  rangeEnd: '2027-03-31',
});
const BICEPS = makeBlock({ id: 'bi', series: 's2', area: 'Biceps', priority: 2, selection: 'rotate', overlap: 'anyway' });
const BICEPS_SEP = makeBlock({
  id: 'bi-sep',
  series: 's2',
  area: 'Biceps',
  priority: 9,
  status: 'ended',
  start: '2026-09-01',
  rangeStart: '2026-09-01',
  rangeEnd: '2026-09-30',
});

const BICEPS_NOV = makeBlock({
  id: 'bi-nov',
  series: 's2',
  area: 'Biceps',
  priority: 2,
  status: 'queued',
  start: '2026-11-01',
  rangeStart: '2026-11-01',
  rangeEnd: '2026-11-30',
});

function poolEntry(lift: string) {
  return {
    lift,
    include: 'auto' as const,
    ruleLift: '',
    swapTo: '',
    sets: 3,
    repsLow: 10,
    repsHigh: 12,
    weight: 25,
    trainingMax: 40,
    percent: 65,
    rpe: 8,
  };
}

const PHASES = [
  { name: 'Mesocycle 1', type: 'training' as const, start: '2026-09-07', end: '2026-09-21', weeks: 3 },
  { name: 'Mesocycle 2', type: 'training' as const, start: '2026-09-28', end: '2026-10-12', weeks: 3 },
];

function renderCalendar() {
  return render(<FocusCalendar phases={PHASES} unit="lbs" />);
}

/** Presses the selected Back block's remove button, then confirms. */
async function removeBack(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Remove this focus block: Back (Q1 2027)' }));
  await user.click(screen.getByRole('button', { name: 'Confirm remove: Back (Q1 2027)' }));
}

function leftWidth(el: HTMLElement): [number, number] {
  return [parseFloat(el.style.left), parseFloat(el.style.width)];
}

describe('FocusCalendar', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // The prototype's "today", so the window is Sep 1 2026 – Mar 31 2027 (212 days).
    mockToday.mockReturnValue('2026-10-23');
    mockFetchBlocks.mockResolvedValue([SHOULDERS, BACK_ROLL, BICEPS, BICEPS_SEP]);
    mockEquipment.mockResolvedValue({ equipment: null });
  });

  it('fetches focus blocks for the browser’s calendar day', async () => {
    renderCalendar();
    await screen.findByRole('button', { name: /Shoulders focus block/ });
    expect(mockFetchBlocks).toHaveBeenCalledWith('2026-10-23');
  });

  it('places each bar from its first day to the end of its last day', async () => {
    renderCalendar();
    const shoulders = await screen.findByRole('button', { name: 'Shoulders focus block, Q4 2026, active' });
    const [left, width] = leftWidth(shoulders);
    expect(left).toBeCloseTo(pct(30)); // Oct 1
    expect(width).toBeCloseTo(pct(92)); // Oct 1 – Dec 31

    const phase = screen.getByRole('button', { name: 'Mesocycle 2, Sep 28 – Oct 12, 2026' });
    expect(leftWidth(phase)[0]).toBeCloseTo(pct(27));
    expect(leftWidth(phase)[1]).toBeCloseTo(pct(15));
  });

  it('styles bars by status', async () => {
    renderCalendar();
    const active = await screen.findByRole('button', { name: 'Shoulders focus block, Q4 2026, active' });
    expect(active).toHaveClass('bar');
    expect(active).not.toHaveClass('ended');
    expect(active).not.toHaveClass('queued');
    expect(screen.getByRole('button', { name: 'Biceps focus block, September 2026, ended' })).toHaveClass('bar', 'ended');
    expect(screen.getByRole('button', { name: 'Back focus block, Q1 2027, queued' })).toHaveClass('bar', 'queued');
    expect(screen.getByRole('button', { name: /Mesocycle 1/ })).toHaveClass('bar', 'program');
  });

  it('puts one lane per series in priority order', async () => {
    renderCalendar();
    await screen.findByRole('button', { name: /Shoulders focus block/ });
    const areas = screen
      .getAllByRole('button', { name: /focus block/ })
      .map((b) => b.textContent);
    // Lane 1 (priority 1): Shoulders then Back; lane 2: Biceps Sep then Oct.
    expect(areas).toEqual(['Shoulders', 'Back', 'Biceps', 'Biceps']);
  });

  it('shows a phase’s dates and length', async () => {
    const user = userEvent.setup();
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: /Mesocycle 1/ }));
    const card = screen.getByRole('region', { name: 'Selected program span' });
    expect(within(card).getByText('Sep 7 – Sep 21, 2026 · 3 weeks')).toBeInTheDocument();
  });

  it('shows an active focus block’s progress and settings, with an edit link', async () => {
    const user = userEvent.setup();
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: /Shoulders focus block/ }));
    const card = screen.getByRole('region', { name: 'Selected focus block' });
    expect(within(card).getByText('Week 4 of 14')).toBeInTheDocument();
    expect(within(card).getByText('Lateral Raise, Face Pull')).toBeInTheDocument();
    expect(within(card).getByText('Auto-roll to Back')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Edit in Programs' })).toHaveAttribute(
      'href',
      '/programs/focus?block=sh',
    );
    // Auto-rolling, so no renew prompt.
    expect(within(card).queryByText(/ends in/)).not.toBeInTheDocument();
  });

  it('prompts to renew a focus block ending within ten days, and queues the renewal at its priority', async () => {
    const user = userEvent.setup();
    mockCreate.mockResolvedValue(BICEPS_NOV);
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: 'Biceps focus block, October 2026, active' }));
    expect(screen.getByText('Biceps (October 2026) ends in 8 days')).toBeInTheDocument();

    mockFetchBlocks.mockResolvedValue([SHOULDERS, BACK_ROLL, BICEPS, BICEPS_SEP, BICEPS_NOV]);
    await user.click(screen.getByRole('button', { name: 'Renew for November' }));
    // Priority 2, like an auto-roll successor, not the bottom of the order.
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ series: 's2', area: 'Biceps', start: '2026-11-01', priority: 2 }),
      '2026-10-23',
    );
    expect(await screen.findByRole('button', { name: 'Biceps focus block, November 2026, queued' })).toBeInTheDocument();
    expect(screen.queryByText(/ends in 8 days/)).not.toBeInTheDocument();
    expect(mockFetchBlocks).toHaveBeenCalledTimes(2);
  });

  it('shows a saved renewal even when the refetch after it fails', async () => {
    const user = userEvent.setup();
    mockCreate.mockResolvedValue(BICEPS_NOV);
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: 'Biceps focus block, October 2026, active' }));

    mockFetchBlocks.mockRejectedValue(new Error('network'));
    await user.click(screen.getByRole('button', { name: 'Renew for November' }));
    expect(await screen.findByRole('button', { name: 'Biceps focus block, November 2026, queued' })).toBeInTheDocument();
    // The answered prompt goes away rather than sitting there disabled.
    expect(screen.queryByRole('button', { name: 'Renew for November' })).not.toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t refresh the calendar.');
  });

  it('shows a cancelled auto-roll as declined even when the refetch after it fails', async () => {
    const user = userEvent.setup();
    mockDelete.mockResolvedValue(undefined);
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: /Back focus block/ }));

    mockFetchBlocks.mockRejectedValue(new Error('network'));
    await removeBack(user);
    await waitFor(() => expect(screen.queryByRole('button', { name: /Back focus block/ })).not.toBeInTheDocument());
    // The API sets the predecessor to prompt; the calendar shows that without the refetch.
    await user.click(screen.getByRole('button', { name: /Shoulders focus block/ }));
    expect(screen.getByText('Prompt me')).toBeInTheDocument();
  });

  it('keeps the latest refetch when two land out of order', async () => {
    const later = makeBlock({ id: 'later', series: 's9', area: 'Core', priority: 5 });
    let resolveFirst: (blocks: ReturnType<typeof makeBlock>[]) => void = () => undefined;
    mockFetchBlocks.mockReturnValueOnce(new Promise((resolve) => (resolveFirst = resolve)));
    mockFetchBlocks.mockResolvedValueOnce([SHOULDERS, later]);
    renderCalendar();

    // A day change starts a second fetch while the first is still pending.
    mockToday.mockReturnValue('2026-10-24');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await screen.findByRole('button', { name: /Core focus block/ })).toBeInTheDocument();

    // The first, older response arrives last and must not replace the newer list.
    await act(async () => resolveFirst([BICEPS]));
    expect(screen.getByRole('button', { name: /Core focus block/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Biceps focus block/ })).not.toBeInTheDocument();
  });

  it('says a macrocycle block just ends, with no renewal prompt (#2672)', async () => {
    const user = userEvent.setup();
    const macro = { period: 'macrocycle', align: 'custom', macrocycleStart: BICEPS.start, end: '2026-10-31' } as const;
    mockFetchBlocks.mockResolvedValue([{ ...BICEPS, ...macro }]);
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: /Biceps focus block/ }));
    expect(screen.getByText('Let it end')).toBeInTheDocument();
    expect(screen.queryByText('Prompt me')).not.toBeInTheDocument();
    expect(screen.queryByText(/ends in \d+ days/)).not.toBeInTheDocument();
  });

  it('prompts for an auto-roll with no next area, which would otherwise just end', async () => {
    const user = userEvent.setup();
    mockFetchBlocks.mockResolvedValue([{ ...BICEPS, onEnd: 'autoroll', nextArea: null }]);
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: /Biceps focus block, October 2026/ }));
    expect(screen.getByText('Prompt me')).toBeInTheDocument();
    expect(screen.getByText('Biceps (October 2026) ends in 8 days')).toBeInTheDocument();
  });

  it('reads the day again when the tab comes back after midnight', async () => {
    renderCalendar();
    await screen.findByRole('button', { name: /Shoulders focus block/ });
    mockToday.mockReturnValue('2026-10-24');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(mockFetchBlocks).toHaveBeenLastCalledWith('2026-10-24'));
  });

  it('says so when there is no current macrocycle', async () => {
    render(<FocusCalendar phases={[]} unit="lbs" />);
    expect(await screen.findByText(/No current macrocycle/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Choose a program' })).toHaveAttribute('href', '/programs');
  });

  it('offers "Tap a bar" only when there is a bar to tap', async () => {
    mockFetchBlocks.mockResolvedValue([]);
    const { unmount } = render(<FocusCalendar phases={[]} unit="lbs" />);
    await screen.findByText(/No focus blocks yet/);
    expect(screen.queryByText(/Tap a bar/)).not.toBeInTheDocument();
    unmount();

    renderCalendar();
    expect(await screen.findByText(/Tap a bar/)).toBeInTheDocument();
  });

  it('queues a different area with that area’s default pool', async () => {
    const user = userEvent.setup();
    mockCreate.mockResolvedValue(makeBlock());
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: 'Biceps focus block, October 2026, active' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Next focus area or quality' }), 'Triceps');
    await user.click(screen.getByRole('button', { name: 'Queue' }));
    const [body] = mockCreate.mock.calls[0] ?? [];
    expect(body?.area).toBe('Triceps');
    expect(body?.pool.length).toBeGreaterThan(0);
  });

  // #2289: the new area's lifts come from the saved equipment, which the prompt reads (#2552).
  it('queues a different area with lifts the saved equipment can do', async () => {
    const owned = ['barbell', 'rack', 'pull-up-bar'] as const;
    const user = userEvent.setup();
    mockEquipment.mockResolvedValue({ equipment: [...owned] });
    mockCreate.mockResolvedValue(makeBlock());
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: 'Biceps focus block, October 2026, active' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Next focus area or quality' }), 'Chest');
    await user.click(screen.getByRole('button', { name: 'Queue' }));
    await waitFor(() => expect(mockCreate).toHaveBeenCalled());
    const [body] = mockCreate.mock.calls[0] ?? [];
    expect(body?.pool).toEqual(defaultFocusPool('Chest', owned));
    expect(body?.pool).not.toEqual(defaultFocusPool('Chest'));
  });

  // #2552: only a visit that shows the renewal prompt reads the equipment.
  it('reads the equipment when the renewal prompt shows, not before', async () => {
    const user = userEvent.setup();
    renderCalendar();
    const biceps = await screen.findByRole('button', { name: 'Biceps focus block, October 2026, active' });
    expect(mockEquipment).not.toHaveBeenCalled();
    await user.click(biceps);
    await waitFor(() => expect(mockEquipment).toHaveBeenCalledTimes(1));
  });

  it('queues a new area with every lift when the equipment read fails, and reports it', async () => {
    const user = userEvent.setup();
    const err = new Error('down');
    mockEquipment.mockRejectedValue(err);
    mockCreate.mockResolvedValue(makeBlock());
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: 'Biceps focus block, October 2026, active' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Next focus area or quality' }), 'Chest');
    await user.click(screen.getByRole('button', { name: 'Queue' }));
    await waitFor(() => expect(mockCreate).toHaveBeenCalled());
    expect(mockCreate.mock.calls[0]?.[0]?.pool).toEqual(defaultFocusPool('Chest'));
    expect(mockLog).toHaveBeenCalledWith('fetchEquipment', err, { series: BICEPS.series });
  });

  it('queues a new area with every lift when the equipment read is slow', async () => {
    jest.useFakeTimers();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      mockEquipment.mockReturnValue(new Promise(() => {}));
      mockCreate.mockResolvedValue(makeBlock());
      renderCalendar();
      await user.click(await screen.findByRole('button', { name: 'Biceps focus block, October 2026, active' }));
      await user.selectOptions(screen.getByRole('combobox', { name: 'Next focus area or quality' }), 'Chest');
      await user.click(screen.getByRole('button', { name: 'Queue' }));
      expect(mockCreate).not.toHaveBeenCalled();
      await act(async () => {
        jest.advanceTimersByTime(3000);
      });
      await waitFor(() => expect(mockCreate).toHaveBeenCalled());
      expect(mockCreate.mock.calls[0]?.[0]?.pool).toEqual(defaultFocusPool('Chest'));
      expect(warn).toHaveBeenCalledWith('[RenewPrompt] equipment read slow, using every lift');
    } finally {
      warn.mockRestore();
      jest.useRealTimers();
    }
  });

  it('hides the renew prompt when the user lets the focus block end', async () => {
    const user = userEvent.setup();
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: 'Biceps focus block, October 2026, active' }));
    await user.click(screen.getByRole('button', { name: 'Let it end' }));
    expect(screen.queryByText(/ends in 8 days/)).not.toBeInTheDocument();
  });

  it('shows an ended focus block’s summary', async () => {
    const user = userEvent.setup();
    mockSummary.mockResolvedValue({
      blockId: 'bi-sep',
      rangeStart: '2026-09-01',
      rangeEnd: '2026-09-30',
      sessions: 12,
      sets: 68,
      volume: 18340,
      prs: [
        { lift: 'Hammer Curl', weight: 40, reps: 12, previousWeight: 35, previousReps: 12 },
        { lift: 'Incline DB Curl', weight: 25, reps: 12, previousWeight: 25, previousReps: 10 },
        // Decimal weights are legal; 12.3 − 10.1 is 2.2000000000000006 in floating point.
        { lift: 'Cable Curl', weight: 12.3, reps: 10, previousWeight: 10.1, previousReps: 10 },
      ],
    });
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: /Biceps focus block, September 2026/ }));
    expect(mockSummary).toHaveBeenCalledWith('bi-sep');
    expect(await screen.findByText('18,340 lbs')).toBeInTheDocument();
    expect(screen.getByText('Hammer Curl: 40 lbs × 12 (+5 lbs)')).toBeInTheDocument();
    expect(screen.getByText('Incline DB Curl: 25 lbs × 12 (+2 reps)')).toBeInTheDocument();
    expect(screen.getByText('Cable Curl: 12.3 lbs × 10 (+2.2 lbs)')).toBeInTheDocument();
  });

  it('logs and reports a summary that fails to load', async () => {
    const user = userEvent.setup();
    const err = new Error('API 500');
    mockSummary.mockRejectedValue(err);
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: /Biceps focus block, September 2026/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load this focus block’s summary.');
    expect(mockLog).toHaveBeenCalledWith('fetchFocusBlockSummary', err, { blockId: 'bi-sep' });
  });

  it('says a queued focus block auto-rolls, and removes it once confirmed', async () => {
    const user = userEvent.setup();
    mockDelete.mockResolvedValue(undefined);
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: /Back focus block/ }));
    expect(
      screen.getByText('Auto-rolls from Shoulders when it ends. Removing it turns that off.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Back · Q1 2027 Queued' })).toBeInTheDocument();

    mockFetchBlocks.mockResolvedValue([{ ...SHOULDERS, onEnd: 'prompt' }, BICEPS, BICEPS_SEP]);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    await removeBack(user);
    expect(mockDelete).toHaveBeenCalledWith('back');
    await waitFor(() => expect(screen.queryByRole('button', { name: /Back focus block/ })).not.toBeInTheDocument());
    expect(screen.queryByRole('region', { name: 'Selected focus block' })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Removed the Back (Q1 2027) focus block.');
    expect(screen.getByRole('heading', { name: 'Focus' })).toHaveFocus();

    // It was about the last change, so it goes once the lifter moves on.
    await user.click(screen.getByRole('button', { name: /Shoulders focus block/ }));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('keeps a queued focus block when the lifter declines (#2452)', async () => {
    const user = userEvent.setup();
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: /Back focus block/ }));
    const remove = { name: 'Remove this focus block: Back (Q1 2027)' };
    await user.click(screen.getByRole('button', remove));
    expect(mockDelete).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Keep Back (Q1 2027)' }));

    expect(screen.getByRole('button', remove)).toHaveFocus();
    expect(mockDelete).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Back focus block/ })).toBeInTheDocument();
  });

  it('deletes once when Confirm remove is pressed again while it saves (#2452)', async () => {
    const user = userEvent.setup();
    let finish: () => void = () => undefined;
    mockDelete.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: /Back focus block/ }));
    await removeBack(user);

    const confirm = screen.getByRole('button', { name: 'Confirm remove: Back (Q1 2027)' });
    expect(confirm).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Keep Back (Q1 2027)' })).toBeDisabled();
    await user.click(confirm);
    await user.keyboard('{Escape}');
    expect(confirm).toHaveFocus();

    await act(async () => finish());
    expect(mockDelete).toHaveBeenCalledTimes(1);
  });

  it('logs and reports a removal that fails, keeping the focus block', async () => {
    const user = userEvent.setup();
    const err = new Error('API 503');
    mockDelete.mockRejectedValue(err);
    renderCalendar();
    await user.click(await screen.findByRole('button', { name: /Back focus block/ }));
    await removeBack(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t remove this focus block.');
    // Focus stays on the button, so pressing it again retries.
    expect(screen.getByRole('button', { name: 'Confirm remove: Back (Q1 2027)' })).toHaveFocus();
    expect(mockLog).toHaveBeenCalledWith('deleteFocusBlock', err, { blockId: 'back' });
    expect(screen.getByRole('button', { name: /Back focus block/ })).toBeInTheDocument();
  });

  it('logs and reports focus blocks that fail to load, still showing the program', async () => {
    const err = new Error('network');
    mockFetchBlocks.mockRejectedValue(err);
    renderCalendar();
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your focus blocks.');
    expect(mockLog).toHaveBeenCalledWith('fetchFocusBlocks', err, { today: '2026-10-23' });
    expect(screen.getByRole('button', { name: /Mesocycle 1/ })).toBeInTheDocument();
  });

  it('points to Programs when there are no focus blocks', async () => {
    mockFetchBlocks.mockResolvedValue([]);
    renderCalendar();
    expect(await screen.findByRole('link', { name: 'Add one in Programs' })).toHaveAttribute('href', '/programs/focus');
  });
});

describe('FocusCalendar — Body weight line (#1631)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Window Sep 1 2026 – Mar 31 2027.
    mockToday.mockReturnValue('2026-10-23');
    mockFetchBlocks.mockResolvedValue([]);
  });

  // Titled "Tue, Sep 1: 180 lbs", as the bars are dated.
  const points = () => screen.queryAllByTitle(/^\w{3}, \w{3} \d{1,2}: /);

  it('draws a line with one point per weigh-in in view, on the date axis', async () => {
    render(
      <FocusCalendar
        phases={PHASES}
        unit="lbs"
        bodyWeights={[
          { date: '2026-10-01', weight: 182, unit: 'lbs' },
          { date: '2026-08-31', weight: 190, unit: 'lbs' }, // before the window
          { date: '2026-09-01', weight: 180, unit: 'lbs' },
          { date: '2026-10-31', weight: 81, unit: 'kg' },
          { date: '2027-04-01', weight: 170, unit: 'lbs' }, // after it
        ]}
      />,
    );

    const line = await screen.findByRole('img', {
      name: 'Body weight, 3 weigh-ins, Sep 1 – Oct 31, 2026, between 178.57 lbs and 182 lbs',
    });
    expect(line.querySelectorAll('polyline')).toHaveLength(1);
    expect(points().map((p) => p.getAttribute('title'))).toEqual([
      'Tue, Sep 1: 180 lbs',
      'Thu, Oct 1: 182 lbs',
      'Sat, Oct 31: 178.57 lbs',
    ]);
    // Oct 1 is day 30 of the window; the point sits in the middle of the day, like the Today line.
    expect(parseFloat(points()[1].style.left)).toBeCloseTo(pct(30.5));
    // The heaviest is at the top, the lightest at the bottom: 180 is (182 − 180) / (182 − 178.57) down.
    expect(points().map((p) => parseFloat(p.style.top))).toEqual([expect.closeTo(58.4, 1), 0, 100]);
  });

  it('names a single weigh-in by its day, not as a range', async () => {
    render(<FocusCalendar phases={PHASES} unit="kg" bodyWeights={[{ date: '2026-10-01', weight: 180, unit: 'lbs' }]} />);
    expect(
      await screen.findByRole('img', { name: 'Body weight, 1 weigh-in on Thu, Oct 1, 81.65 kg' }),
    ).toBeInTheDocument();
    // One weight sits in the middle of the row.
    expect(points().map((p) => parseFloat(p.style.top))).toEqual([50]);
  });

  it('draws none when there are no weigh-ins in view, and says why', async () => {
    const { unmount } = render(<FocusCalendar phases={PHASES} unit="lbs" />);
    expect(await screen.findByText('No weigh-ins in this window.')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /^Body weight/ })).not.toBeInTheDocument();
    expect(points()).toHaveLength(0);
    unmount();

    render(
      <FocusCalendar
        phases={PHASES}
        unit="lbs"
        bodyWeights={[{ date: '2026-08-31', weight: 190, unit: 'lbs' }]}
      />,
    );
    expect(await screen.findByText('No weigh-ins in this window.')).toBeInTheDocument();
    expect(points()).toHaveLength(0);
  });

  it('says the weigh-ins couldn’t be loaded rather than that there are none', async () => {
    render(<FocusCalendar phases={PHASES} unit="lbs" bodyWeightsFailed />);
    expect(await screen.findByText('Couldn’t load your weigh-ins.')).toBeInTheDocument();
    expect(screen.queryByText('No weigh-ins in this window.')).not.toBeInTheDocument();
  });
});

describe('FocusCalendar — Diet phase and Training phase rows (#1564)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Window Sep 1 2026 – Mar 31 2027.
    mockToday.mockReturnValue('2026-10-23');
    mockFetchBlocks.mockResolvedValue([]);
  });

  const stretch = (
    id: string,
    setting: 'diet' | 'training',
    phase: string,
    startDate: string,
    endDate: string | null,
  ): PhaseStretchResponse =>
    ({ id, setting, phase, startDate, endDate, createdAt: '2026-01-01T00:00:00.000Z' }) as PhaseStretchResponse;

  /** The track of the row whose label reads `label`. */
  const track = (label: string) => {
    // The label is a heading in the row's label cell (#1884); the row is that cell's parent.
    const row = screen.getByRole('heading', { level: 2, name: label }).parentElement?.parentElement as HTMLElement;
    return within(row);
  };

  it('draws a band per stretch, labelled with its value and named with its dates', async () => {
    render(
      <FocusCalendar
        phases={PHASES}
        unit="lbs"
        phaseStretches={[
          stretch('cut', 'diet', 'cut', '2026-10-01', '2026-12-31'),
          stretch('old', 'diet', 'bulk', '2026-01-01', '2026-03-31'), // before the window
          stretch('power', 'training', 'power', '2026-09-01', '2026-10-31'),
        ]}
      />,
    );

    const cut = await screen.findByRole('button', { name: 'Cut, Oct 1 – Dec 31, 2026' });
    expect(cut).toHaveTextContent('Cut');
    expect(cut).toHaveAttribute('title', 'Cut, Oct 1 – Dec 31, 2026');
    expect(leftWidth(cut)[0]).toBeCloseTo(pct(30));
    expect(leftWidth(cut)[1]).toBeCloseTo(pct(92));
    // The bands are in their own rows, with the Settings labels.
    expect(track('Diet phase').getByRole('button')).toBe(cut);
    expect(
      track('Training phase').getByRole('button', { name: 'Power (plyometric), Sep 1 – Oct 31, 2026' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Bulk/ })).not.toBeInTheDocument();
  });

  it('shows a tapped band’s dates and where to change it, which a phone can’t hover for', async () => {
    const user = userEvent.setup();
    render(
      <FocusCalendar
        phases={PHASES}
        unit="lbs"
        phaseStretches={[stretch('str', 'training', 'strength', '2026-11-01', null)]}
      />,
    );

    const band = await screen.findByRole('button', { name: 'Strength, Nov 1, 2026 onward' });
    expect(band).toHaveAttribute('aria-pressed', 'false');
    await user.click(band);

    expect(band).toHaveAttribute('aria-pressed', 'true');
    const card = within(screen.getByRole('region', { name: 'Selected training phase' }));
    expect(card.getByRole('heading', { name: 'Strength · training phase' })).toBeInTheDocument();
    expect(card.getByText('Nov 1, 2026 onward, with no end date yet')).toBeInTheDocument();
    expect(card.getByRole('link', { name: 'Change it in Settings → Phases' })).toHaveAttribute('href', '/settings/phases');
  });

  it('runs an open stretch to the edge of the view, and says "onward"', async () => {
    render(
      <FocusCalendar
        phases={PHASES}
        unit="lbs"
        phaseStretches={[stretch('str', 'training', 'strength', '2026-11-01', null)]}
      />,
    );

    const band = await screen.findByRole('button', { name: 'Strength, Nov 1, 2026 onward' });
    const [left, width] = leftWidth(band);
    expect(left).toBeCloseTo(pct(61)); // Nov 1
    expect(left + width).toBeCloseTo(100);
  });

  it('says a row has none in view, and links to Settings', async () => {
    render(
      <FocusCalendar
        phases={PHASES}
        unit="lbs"
        phaseStretches={[stretch('old', 'diet', 'cut', '2026-01-01', '2026-03-31')]}
      />,
    );

    expect(await screen.findAllByText('None in view.', { exact: false })).toHaveLength(2);
    expect(track('Diet phase').getByRole('link', { name: 'Add in Settings' })).toHaveAttribute('href', '/settings/phases');
    expect(track('Training phase').getByRole('link', { name: 'Add in Settings' })).toHaveAttribute('href', '/settings/phases');
  });

  it('says the phases couldn’t be loaded rather than that there are none', async () => {
    render(<FocusCalendar phases={PHASES} unit="lbs" phaseStretches={null} />);

    expect(await screen.findAllByText('Couldn’t load your phases.')).toHaveLength(2);
    expect(screen.queryByText('None in view.', { exact: false })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Add in Settings' })).not.toBeInTheDocument();
  });
});
