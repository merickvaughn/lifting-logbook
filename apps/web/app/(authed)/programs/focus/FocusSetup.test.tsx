import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@lifting-logbook/api-client';
import { LIFT_CATALOG, defaultFocusPool, defaultPoolEntry, focusSettingsFor } from '@lifting-logbook/core';
import type {
  EquipmentItem,
  FocusBlock,
  FocusBlockResponse,
  FocusDayPlanResponse,
  PhaseStretchResponse,
} from '@lifting-logbook/types';
import {
  DEFAULT_FOCUS_TIMER,
  FOCUS_AREAS,
  FOCUS_AREA_MUSCLES,
  FOCUS_BLOCK_STALE_CODE,
  STRENGTH_QUALITIES,
  emptyFocusDayState,
} from '@lifting-logbook/types/values';
import {
  createFocusBlock,
  deleteFocusBlock,
  fetchFocusBlocks,
  fetchFocusPlan,
  fetchFocusSettings,
  fetchPhaseStretches,
  reorderFocusBlocks,
  updateFocusBlock,
  updateFocusSettings,
  updatePhaseStretch,
} from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { followOnBlock, newFocusBlock, prefilledFocusBlock, type FocusWeekWorkout } from '@lifting-logbook/view-models';
import FocusSetup from './FocusSetup';

jest.mock('@/lib/client-api', () => ({
  createFocusBlock: jest.fn(),
  deleteFocusBlock: jest.fn(),
  fetchFocusBlocks: jest.fn(),
  fetchFocusPlan: jest.fn(),
  fetchFocusSettings: jest.fn(),
  reorderFocusBlocks: jest.fn(),
  updateFocusBlock: jest.fn(),
  updateFocusSettings: jest.fn(),
  fetchPhaseStretches: jest.fn(),
  updatePhaseStretch: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
// The page's today; the #2814 cases move it to the 20th of a month.
let mockToday = '2026-10-26';
jest.mock('@/lib/calendarDay', () => ({
  ...jest.requireActual('@/lib/calendarDay'),
  localToday: () => mockToday,
}));

const TODAY = '2026-10-26';

const mocks = {
  create: createFocusBlock as jest.MockedFunction<typeof createFocusBlock>,
  remove: deleteFocusBlock as jest.MockedFunction<typeof deleteFocusBlock>,
  list: fetchFocusBlocks as jest.MockedFunction<typeof fetchFocusBlocks>,
  plan: fetchFocusPlan as jest.MockedFunction<typeof fetchFocusPlan>,
  settings: fetchFocusSettings as jest.MockedFunction<typeof fetchFocusSettings>,
  reorder: reorderFocusBlocks as jest.MockedFunction<typeof reorderFocusBlocks>,
  update: updateFocusBlock as jest.MockedFunction<typeof updateFocusBlock>,
  saveSettings: updateFocusSettings as jest.MockedFunction<typeof updateFocusSettings>,
  phases: fetchPhaseStretches as jest.MockedFunction<typeof fetchPhaseStretches>,
  updatePhase: updatePhaseStretch as jest.MockedFunction<typeof updatePhaseStretch>,
  logError: logClientError as jest.MockedFunction<typeof logClientError>,
};

function block(overrides: Partial<FocusBlock> & Pick<FocusBlock, 'id'>): FocusBlockResponse {
  return {
    series: overrides.id,
    area: 'Shoulders',
    period: 'monthly',
    align: 'calendar',
    start: '2026-10-01',
    selection: 'rules',
    overlap: 'reduce',
    deload: 'none',
    progression: 'double',
    priority: 1,
    timer: { ...DEFAULT_FOCUS_TIMER },
    onEnd: 'prompt',
    nextArea: null,
    pool: [defaultPoolEntry('Lateral Raise')],
    version: 1,
    // Status and range are what the API derives; the page derives its own from the dates.
    status: 'active',
    rangeStart: '2026-10-01',
    rangeEnd: '2026-10-31',
    ...overrides,
  };
}

// Shoulders: Q4, auto-rolls into Back (whose successor the API already created).
// Biceps: October, prompts, so it asks what follows (5 days left).
const SHOULDERS = block({ id: 'sh', series: 's1', period: 'quarterly', onEnd: 'autoroll', nextArea: 'Back' });
const BICEPS = block({ id: 'bi', series: 's2', area: 'Biceps', priority: 2 });
const BACK = block({ id: 'roll', series: 's1', area: 'Back', period: 'quarterly', start: '2027-01-01', priority: 3 });
const BLOCKS = [SHOULDERS, BICEPS, BACK];

const WORKOUTS: FocusWeekWorkout[] = [
  { workoutNum: 4, week: 2, date: '2026-10-26', done: false },
  { workoutNum: 5, week: 2, date: '2026-10-28', done: false },
];

function plan(workoutNum: number, overrides: Partial<FocusDayPlanResponse> = {}): FocusDayPlanResponse {
  const entry = defaultPoolEntry('Lateral Raise');
  return {
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum,
    today: TODAY,
    plannedLifts: ['Overhead Press'],
    budget: { sets: 9, minutes: 20 },
    dayState: emptyFocusDayState(),
    groups: [
      {
        block: SHOULDERS,
        mode: 'rules',
        items: [
          {
            lift: 'Lateral Raise',
            sets: 2,
            reducedFrom: 3,
            entry,
            prescription: { progression: 'double', sets: 2, repsLow: 10, repsHigh: 12, weight: 25, lastReps: null, progressed: false },
          },
        ],
        skipped: [],
        suggestions: [],
        overlap: { lifts: ['Overhead Press'], mode: 'reduce' },
        trimmed: [],
        deload: null,
      },
    ],
    sets: 2,
    seconds: 300,
    over: false,
    suggestion: null,
    ...overrides,
  };
}

function renderPage(
  requestedBlock?: string,
  prefill?: { area: 'Quads' | 'Calves'; workouts?: FocusWeekWorkout[] },
  owned?: readonly EquipmentItem[],
  phaseSuggestionDays?: number,
  customLifts?: readonly { name: string; archivedAt?: string }[],
  macrocycle?: { start?: string; workouts: FocusWeekWorkout[] },
) {
  return render(
    <FocusSetup
      program="5-3-1"
      macrocycleNum={1}
      programLifts={['Squat', 'Overhead Press']}
      workouts={macrocycle?.workouts ?? prefill?.workouts ?? WORKOUTS}
      macrocycleStart={macrocycle?.start}
      unit="lbs"
      waveIncrements={{ plate: 5, plateVaries: false }}
      phaseSuggestionDays={phaseSuggestionDays}
      requestedBlock={requestedBlock}
      prefillArea={prefill?.area}
      owned={owned}
      customLifts={customLifts}
    />,
  );
}

// A stored copy the mocked writes change and the reads return, as the API would: the page
// re-reads after its saves, so a mock that ignored writes would undo every edit.
let stored: FocusBlockResponse[];
let storedGuide: { sets: number; minutes: number };

beforeEach(() => {
  jest.clearAllMocks();
  window.localStorage.clear();
  mockToday = TODAY;
  stored = BLOCKS.map((b) => ({ ...b }));
  storedGuide = { sets: 9, minutes: 20 };
  mocks.list.mockImplementation(async () => stored.map((b) => ({ ...b })));
  mocks.settings.mockImplementation(async () => ({ ...storedGuide }));
  mocks.phases.mockResolvedValue([]);
  mocks.plan.mockImplementation(async (_program, workoutNum) => plan(workoutNum));
  mocks.update.mockImplementation(async (id, body) => {
    const { version, ...patch } = body;
    const current = stored.find((b) => b.id === id) ?? SHOULDERS;
    // As the API does: a version that isn't the stored one is refused, and a write raises it.
    if (version !== undefined && version !== current.version) {
      throw new ApiClientError('Focus block changed since it was read', 409, FOCUS_BLOCK_STALE_CODE);
    }
    stored = stored.map((b) => (b.id === id ? { ...b, ...patch, version: b.version + 1 } : b));
    return stored.find((b) => b.id === id) ?? SHOULDERS;
  });
  mocks.create.mockImplementation(async (request) => {
    const created = block({ ...request, id: 'new', priority: 4 });
    stored = [...stored, created];
    return created;
  });
  mocks.remove.mockImplementation(async (id) => {
    stored = stored.filter((b) => b.id !== id);
  });
  mocks.reorder.mockImplementation(async (ids) => {
    stored = stored.map((b) => ({ ...b, priority: ids.indexOf(b.id) + 1 }));
    return stored;
  });
  mocks.saveSettings.mockImplementation(async (guide) => {
    storedGuide = { ...guide };
    return storedGuide;
  });
});

describe('FocusSetup', () => {
  it("loads the focus blocks for the user's calendar day and lists them", async () => {
    renderPage();
    expect(await screen.findByRole('button', { name: /Shoulders.*Quarterly · Q4 2026/ })).toBeInTheDocument();
    expect(mocks.list).toHaveBeenCalledWith(TODAY);

    const toggles = screen.getAllByRole('button', { expanded: false });
    // The queued Back block opens too, under Up next (#2705).
    expect(toggles.map((t) => t.textContent)).toEqual([
      expect.stringContaining('Shoulders'),
      expect.stringContaining('Biceps'),
      expect.stringContaining('Back'),
    ]);
    expect(screen.getByRole('button', { name: 'Raise priority of Shoulders' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Lower priority of Biceps' })).toBeDisabled();
  });

  describe('?block= (#1078)', () => {
    // jsdom has no layout, so it implements no scrolling.
    const scrollIntoView = jest.fn();
    beforeEach(() => {
      scrollIntoView.mockReset();
      Element.prototype.scrollIntoView = scrollIntoView;
    });
    afterEach(() => {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    });

    it('opens the named focus block, scrolls its card into view and focuses it', async () => {
      renderPage('bi');
      const toggle = await screen.findByRole('button', { name: /^Biceps.*Monthly/ });
      await waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'true'));
      expect(toggle).toHaveFocus();
      expect(screen.getByRole('button', { name: /^Shoulders.*Quarterly/ })).toHaveAttribute('aria-expanded', 'false');
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.contexts[0]).toBe(toggle.closest('li'));
    });

    it('leaves the page as it is for an unknown id', async () => {
      renderPage('nope');
      await screen.findByRole('button', { name: /^Biceps.*Monthly/ });
      expect(screen.queryAllByRole('button', { expanded: true })).toEqual([]);
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('brings a block that has not started into view under Up next, as a physique finding links it (#2276)', async () => {
      renderPage('roll');
      await screen.findByRole('button', { name: /^Biceps.*Monthly/ });
      // Its card under Up next comes into view, closed, with focus on its toggle (#2705).
      const toggle = screen.getByRole('button', { name: /^›?\s*Back.*Q1 2027 · auto-roll from Shoulders/ });
      await waitFor(() => expect(toggle).toHaveFocus());
      expect(scrollIntoView.mock.contexts[0]).toBe(toggle.closest('li'));
      expect(screen.queryAllByRole('button', { expanded: true })).toEqual([]);
    });
  });

  describe('?area= (#2276)', () => {
    // Made before each test: restoreMocks (jest.config.js) restores every spy before a test (#926).
    let replaceState: jest.SpyInstance;
    beforeEach(() => {
      replaceState = jest.spyOn(window.history, 'replaceState');
    });
    const draft = () => screen.findByRole('region', { name: 'New Quads focus block' });

    it('fills in the area, its default pool and today, and creates nothing until Save', async () => {
      const user = userEvent.setup();
      renderPage(undefined, { area: 'Quads' });
      const section = await draft();
      expect(within(section).getByRole('combobox', { name: 'Area or quality' })).toHaveValue('Quads');
      expect(within(section).getByRole('radio', { name: 'Today, Mon, Oct 26' })).toBeChecked();
      for (const entry of prefilledFocusBlock('Quads', TODAY, TODAY).pool) {
        expect(section).toHaveTextContent(entry.lift);
      }
      expect(mocks.create).not.toHaveBeenCalled();

      await user.click(within(section).getByRole('button', { name: 'Save focus block' }));
      await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(prefilledFocusBlock('Quads', TODAY, TODAY), TODAY));
      expect(mocks.create).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('region', { name: 'New Quads focus block' })).not.toBeInTheDocument();
      expect(screen.getByText('Saved the Quads focus block, starting Mon, Oct 26.').closest('[role="status"]')).not.toBeNull();
      expect(replaceState).toHaveBeenCalledWith(null, '', '/programs/focus');
    });

    it('keeps the draft and its choices open with the error when the save fails, without claiming nothing was stored', async () => {
      const user = userEvent.setup();
      mocks.create.mockRejectedValueOnce(new Error('network'));
      renderPage(undefined, { area: 'Quads' });
      const section = await draft();
      await user.click(within(section).getByRole('radio', { name: 'Next macrocycle, Thu, Oct 29' }));
      await user.click(within(section).getByRole('button', { name: 'Save focus block' }));
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
      // A lost response may follow a stored block, so the error can't say nothing was saved (#2385 re-review 20).
      // A block starting later is queued, so the error points at Up next, where it would be listed (re-review 29).
      expect(
        await within(section).findByText(
          'Couldn’t confirm the Quads focus block was saved. If it isn’t listed under Up next below, press Save focus block again.',
        ),
      ).toBeInTheDocument();
      expect(section).not.toHaveTextContent('Nothing was saved');
      expect(screen.getByRole('region', { name: 'New Quads focus block' })).toBe(section);
      expect(within(section).getByRole('radio', { name: 'Next macrocycle, Thu, Oct 29' })).toBeChecked();
      expect(screen.queryByText(/^Saved the Quads focus block/)).not.toBeInTheDocument();
      expect(replaceState).not.toHaveBeenCalled();

      // Trying again stores it, and only then says so and leaves the draft.
      await user.click(within(section).getByRole('button', { name: 'Save focus block' }));
      expect(await screen.findByText('Saved the Quads focus block, starting Thu, Oct 29.')).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'New Quads focus block' })).not.toBeInTheDocument();
      expect(replaceState).toHaveBeenCalledWith(null, '', '/programs/focus');
    });

    it('clears the save error when the draft’s area changes, so it never names an area that was not saved (#2385)', async () => {
      const user = userEvent.setup();
      mocks.create.mockRejectedValueOnce(new Error('network'));
      renderPage(undefined, { area: 'Quads' });
      const section = await draft();
      await user.click(within(section).getByRole('button', { name: 'Save focus block' }));
      expect(await within(section).findByRole('alert')).toHaveTextContent(
        'Couldn’t confirm the Quads focus block was saved. If it isn’t listed under Active focus blocks below',
      );
      await user.selectOptions(within(section).getByRole('combobox', { name: 'Area or quality' }), 'Hamstrings');
      const moved = await screen.findByRole('region', { name: 'New Hamstrings focus block' });
      expect(within(moved).queryByRole('alert')).not.toBeInTheDocument();
    });

    it('says to reload first when the blocks couldn’t be re-read either, since the list is out of date (#2385 review 36)', async () => {
      const user = userEvent.setup();
      renderPage(undefined, { area: 'Quads' });
      const section = await draft();
      mocks.create.mockRejectedValueOnce(new Error('network'));
      mocks.list.mockRejectedValueOnce(new Error('network'));
      await user.click(within(section).getByRole('button', { name: 'Save focus block' }));
      expect(
        await within(section).findByText(
          'Couldn’t confirm the Quads focus block was saved, and your focus blocks couldn’t be reloaded. Press Try again at the top of the page first, to see whether it was.',
        ),
      ).toBeInTheDocument();
      expect(section).not.toHaveTextContent('press Save focus block again');
      expect(within(section).getByRole('button', { name: 'Save focus block' })).toHaveAttribute('aria-disabled', 'true');
      // Another area and back would otherwise drop the failure and turn Save on (#2385 review 39).
      expect(within(section).getByRole('combobox', { name: 'Area or quality' })).toBeDisabled();

      // Once the list is current, what it shows can be relied on.
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(section).toHaveTextContent('If it isn’t listed under Active focus blocks below, press Save focus block again.'));
      expect(within(section).getByRole('button', { name: 'Save focus block' })).not.toHaveAttribute('aria-disabled');
      expect(within(section).getByRole('combobox', { name: 'Area or quality' })).toBeEnabled();
    });

    it('keeps Save off after a failed save until the blocks are re-read, so a stored block isn’t saved twice (#2385 review 38)', async () => {
      const user = userEvent.setup();
      renderPage(undefined, { area: 'Quads' });
      const section = await draft();
      let reread: (blocks: never[]) => void = () => undefined;
      mocks.create.mockRejectedValueOnce(new Error('network'));
      mocks.list.mockImplementationOnce(() => new Promise((resolve) => (reread = resolve)));
      const saveButton = within(section).getByRole('button', { name: 'Save focus block' });
      await user.click(saveButton);
      expect(await within(section).findByText('Checking whether the Quads focus block was saved…')).toBeInTheDocument();
      expect(saveButton).toHaveAttribute('aria-disabled', 'true');
      // The message names the draft's area, so the area can't change under it (#2385 review 39).
      expect(within(section).getByRole('combobox', { name: 'Area or quality' })).toBeDisabled();
      expect(within(section).queryByRole('alert')).not.toBeInTheDocument();

      reread([]);
      expect(await within(section).findByRole('alert')).toHaveTextContent('press Save focus block again');
      expect(saveButton).not.toHaveAttribute('aria-disabled');
      expect(within(section).getByRole('combobox', { name: 'Area or quality' })).toBeEnabled();
      expect(section).not.toHaveTextContent('Checking whether');
      expect(mocks.create).toHaveBeenCalledTimes(1);
    });

    it('holds Add focus block too while a failed save is unconfirmed, so it can’t store the block twice (#2385 review 40)', async () => {
      const user = userEvent.setup();
      renderPage(undefined, { area: 'Quads' });
      const section = await draft();
      const add = screen.getByRole('button', { name: '+ Add focus block' });
      mocks.create.mockRejectedValueOnce(new Error('network'));
      mocks.list.mockRejectedValueOnce(new Error('network'));
      await user.click(within(section).getByRole('button', { name: 'Save focus block' }));
      const retry = await screen.findByRole('button', { name: 'Try again' });
      expect(add).toHaveAttribute('aria-disabled', 'true');

      await user.click(retry);
      await waitFor(() => expect(add).not.toHaveAttribute('aria-disabled'));
      expect(mocks.create).toHaveBeenCalledTimes(1);
    });

    it('holds the draft’s Save after Add focus block fails, until the blocks are re-read (#2385 review 40)', async () => {
      const user = userEvent.setup();
      renderPage(undefined, { area: 'Quads' });
      const section = await draft();
      const saveButton = within(section).getByRole('button', { name: 'Save focus block' });
      let failReread: (error: Error) => void = () => undefined;
      mocks.create.mockRejectedValueOnce(new Error('network'));
      mocks.list.mockClear();
      mocks.list.mockImplementationOnce(() => new Promise((_resolve, reject) => (failReread = reject)));
      await user.selectOptions(screen.getByRole('combobox', { name: 'Area or quality for a new focus block' }), 'Quads');
      await user.click(screen.getByRole('button', { name: '+ Add focus block' }));
      await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1));
      expect(saveButton).toHaveAttribute('aria-disabled', 'true');

      // Still held once the re-read has failed: the list can't show whether it was stored.
      failReread(new Error('network'));
      const retry = await screen.findByRole('button', { name: 'Try again' });
      expect(saveButton).toHaveAttribute('aria-disabled', 'true');
      // The draft's own save didn't fail, so it shows no error of its own.
      expect(within(section).queryByRole('alert')).not.toBeInTheDocument();

      await user.click(retry);
      await waitFor(() => expect(saveButton).not.toHaveAttribute('aria-disabled'));
      expect(mocks.create).toHaveBeenCalledTimes(1);
    });

    it('brings the saved message into view, since the saved block opens expanded below it (#2276)', async () => {
      const user = userEvent.setup();
      const scrolled = jest.fn();
      const original = HTMLElement.prototype.scrollIntoView;
      HTMLElement.prototype.scrollIntoView = scrolled;
      try {
        renderPage(undefined, { area: 'Quads' });
        const section = await draft();
        await user.click(within(section).getByRole('button', { name: 'Save focus block' }));
        const saved = await screen.findByText(/^Saved the Quads focus block/);
        await waitFor(() => expect(scrolled).toHaveBeenCalled());
        expect(scrolled.mock.contexts.some((el) => el instanceof HTMLElement && el.contains(saved))).toBe(true);
      } finally {
        HTMLElement.prototype.scrollIntoView = original;
      }
    });

    it('starts the day after the current macrocycle’s last scheduled workout when Next macrocycle is chosen', async () => {
      const user = userEvent.setup();
      renderPage(undefined, { area: 'Quads' });
      const section = await draft();
      await user.click(within(section).getByRole('radio', { name: 'Next macrocycle, Thu, Oct 29' }));
      await user.click(within(section).getByRole('button', { name: 'Save focus block' }));
      await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(prefilledFocusBlock('Quads', '2026-10-29', TODAY), TODAY));
    });

    it('takes a date the lifter picks, from today on', async () => {
      const user = userEvent.setup();
      renderPage(undefined, { area: 'Quads' });
      const section = await draft();
      await user.click(within(section).getByRole('radio', { name: 'Another date' }));
      const date = within(section).getByLabelText('Start date');
      fireEvent.change(date, { target: { value: '2026-10-01' } });
      await user.click(within(section).getByRole('button', { name: 'Save focus block' }));
      expect(within(section).getByRole('alert')).toHaveTextContent('Choose a start date from today on.');
      expect(mocks.create).not.toHaveBeenCalled();

      fireEvent.change(date, { target: { value: '2026-12-07' } });
      await user.click(within(section).getByRole('button', { name: 'Save focus block' }));
      await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(prefilledFocusBlock('Quads', '2026-12-07', TODAY), TODAY));
    });

    it('offers no next macrocycle date with no workout scheduled after today', async () => {
      renderPage(undefined, { area: 'Quads', workouts: [] });
      const section = await draft();
      expect(within(section).queryByRole('radio', { name: /Next macrocycle/ })).not.toBeInTheDocument();
      expect(section).toHaveTextContent('There’s no next-macrocycle start to offer: no workouts are scheduled after today.');
    });

    it('fills in another area’s pool when the area changes, and Cancel leaves without saving', async () => {
      const user = userEvent.setup();
      renderPage(undefined, { area: 'Quads' });
      const section = await draft();
      await user.selectOptions(within(section).getByRole('combobox', { name: 'Area or quality' }), 'Calves');
      const calves = await screen.findByRole('region', { name: 'New Calves focus block' });
      for (const entry of prefilledFocusBlock('Calves', TODAY, TODAY).pool) {
        expect(calves).toHaveTextContent(entry.lift);
      }
      await user.click(within(calves).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('region', { name: /focus block$/ })).not.toBeInTheDocument();
      expect(replaceState).toHaveBeenCalledWith(null, '', '/programs/focus');
      expect(mocks.create).not.toHaveBeenCalled();
    });
  });

  it('lists the auto-roll successor under Up next, and Remove deletes it', async () => {
    const user = userEvent.setup();
    renderPage();
    const upNext = (await screen.findByRole('heading', { name: 'Up next' })).nextElementSibling as HTMLElement;
    expect(within(upNext).getByText('Q1 2027 · auto-roll from Shoulders')).toBeInTheDocument();

    await user.click(within(upNext).getByRole('button', { name: 'Remove Back (Q1 2027)' }));
    expect(mocks.remove).not.toHaveBeenCalled();
    await user.click(within(upNext).getByRole('button', { name: 'Confirm remove: Back (Q1 2027)' }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith('roll'));
    // The page re-reads once the save is done, picking up the declined roll.
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  });

  it('saves an edit to an open focus block with the day', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
    const period = screen.getByRole('radiogroup', { name: 'Period' });
    await user.click(within(period).getByRole('radio', { name: 'Quarterly' }));

    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('bi', { period: 'quarterly', version: 1 }, TODAY));
    expect(within(period).getByRole('radio', { name: 'Quarterly' })).toHaveAttribute('aria-checked', 'true');
  });

  it('shows a macrocycle block’s length, offers no renewal for it, and switches it to a quarter (#2672)', async () => {
    const macro = { period: 'macrocycle', align: 'custom', start: '2026-10-05', macrocycleStart: '2026-10-05', end: '2026-10-31' } as const;
    stored = stored.map((b) => (b.id === 'bi' ? { ...b, ...macro, rangeStart: '2026-10-05', rangeEnd: '2026-10-31' } : b));
    const user = userEvent.setup();
    renderPage();
    const toggle = await screen.findByRole('button', { name: /^›?\s*Biceps/ });
    expect(toggle).toHaveTextContent('For the macrocycle · Oct 5 – Oct 31');
    // It ends in 5 days, which would prompt for a month's block.
    expect(screen.queryByRole('region', { name: 'Biceps focus block ending' })).not.toBeInTheDocument();

    await user.click(toggle);
    const period = screen.getByRole('radiogroup', { name: 'Period' });
    expect(within(period).getByRole('radio', { name: 'For the macrocycle' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('Any day up to the macrocycle’s last workout, Sat, Oct 31')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Starts' })).not.toBeInTheDocument();
    // Its start can't pass its end (#2672 review).
    expect(screen.getByLabelText('Start date')).toHaveAttribute('max', '2026-10-31');
    // It gets no renewal prompt, so the choice that leads to one is named for what happens.
    const onEnd = screen.getByRole('radiogroup', { name: 'When it ends' });
    expect(within(onEnd).getByRole('radio', { name: 'Let it end' })).toHaveAttribute('aria-checked', 'true');
    expect(within(onEnd).queryByRole('radio', { name: 'Prompt me' })).not.toBeInTheDocument();
    expect(screen.getByText(/^Let it end: the next macrocycle’s setup is where you add what follows\./)).toBeInTheDocument();

    // A start past its end isn't saved, and says why rather than silently snapping back (#2672 usability).
    const startDate = screen.getByLabelText('Start date');
    fireEvent.change(startDate, { target: { value: '2026-11-01' } });
    fireEvent.blur(startDate);
    const refused = screen.getByRole('alert');
    expect(refused).toHaveTextContent('Not saved: Sun, Nov 1 is after the macrocycle’s last workout, Sat, Oct 31. Choose a day up to then.');
    expect(startDate).toHaveAttribute('aria-invalid', 'true');
    expect(startDate).toHaveAccessibleDescription(refused.textContent ?? '');
    expect(startDate).toHaveValue('2026-10-05');
    expect(mocks.update).not.toHaveBeenCalled();
    fireEvent.change(startDate, { target: { value: '2026-10-06' } });
    expect(screen.queryByText(/^Not saved: /)).not.toBeInTheDocument();
    fireEvent.change(startDate, { target: { value: '2026-10-05' } });

    // A block switched away from the macrocycle no longer has that end, so the notice goes with it.
    fireEvent.change(startDate, { target: { value: '2026-11-01' } });
    fireEvent.blur(startDate);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await user.click(within(period).getByRole('radio', { name: 'Quarterly' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('bi', { period: 'quarterly', version: 1 }, TODAY));
    await waitFor(() => expect(screen.queryByText(/^Not saved: /)).not.toBeInTheDocument());
  });

  it('saves a deload choice, and suggests one from the last session with its reason (#2234)', async () => {
    const user = userEvent.setup();
    const missed = { ...defaultPoolEntry('Lateral Raise'), repsLow: 10, lastReps: [10, 9, 8] };
    stored = stored.map((b) => (b.id === 'bi' ? { ...b, pool: [missed] } : b));
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
    const deload = screen.getByRole('radiogroup', { name: 'In a deload week' });
    expect(within(deload).getByRole('radio', { name: 'No change' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('group', { name: 'In a deload week' })).toHaveAccessibleDescription(
      'A deload week plans the full focus work. Suggested: Skip. Last session, Lateral Raise fell short of 10 reps (10, 9, 8). A week without focus work gives it time to recover.',
    );

    await user.click(within(deload).getByRole('radio', { name: 'Reduce' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('bi', { deload: 'reduce', version: 1 }, TODAY));
    expect(within(deload).getByRole('radio', { name: 'Reduce' })).toHaveAttribute('aria-checked', 'true');
  });

  it('shows No change for a block from an API that sends no deload choice (#2234)', async () => {
    const user = userEvent.setup();
    // As an API from before #2234 sends it while a deploy rolls out: parsed JSON with no field.
    stored = stored.map((b) => {
      if (b.id !== 'bi') return b;
      const { deload: _absent, ...rest } = b;
      return JSON.parse(JSON.stringify(rest));
    });
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
    const deload = screen.getByRole('radiogroup', { name: 'In a deload week' });
    expect(within(deload).getByRole('radio', { name: 'No change' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('group', { name: 'In a deload week' })).toHaveAccessibleDescription(
      /^A deload week plans the full focus work\. Suggested: Reduce\./,
    );
  });

  it("shows this week's planned lifts that train the area in the overlap hint", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Shoulders/ }));
    expect(
      await screen.findByRole('group', { name: 'When planned work trains shoulders' }),
    ).toHaveAccessibleDescription(/This week, Overhead Press train shoulders\./);
  });

  it('numbers the running blocks from 1, whatever numbers queued and ended blocks hold (#2454)', async () => {
    stored = [
      block({ id: 'old', series: 's8', area: 'Calves', start: '2026-09-01', priority: 1 }),
      { ...SHOULDERS, priority: 2 },
      { ...BACK, priority: 3 },
      { ...BICEPS, priority: 4 },
    ];
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: 'Raise priority of Biceps' });
    const shown = () => screen.getAllByText(/^P\d+$/).map((label) => label.textContent);
    expect(shown()).toEqual(['P1', 'P2']);

    await user.click(screen.getByRole('button', { name: 'Lower priority of Shoulders' }));
    expect(await screen.findByText('Moved Shoulders to priority 2.')).toBeInTheDocument();
    expect(shown()).toEqual(['P1', 'P2']);
  });

  it('saves pool edits as the whole pool', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
    await user.click(screen.getByRole('button', { name: 'Increase Sets (Lateral Raise)' }));
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith('bi', { pool: [{ ...defaultPoolEntry('Lateral Raise'), sets: 4 }], version: 1 }, TODAY),
    );
  });

  describe('the + Add lift… order with saved equipment (#2550)', () => {
    /** The add list's groups (#2724): each heading with its options' labels. */
    async function addGroups(owned?: readonly EquipmentItem[]) {
      const user = userEvent.setup();
      renderPage(undefined, undefined, owned);
      await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
      const add = screen.getByRole('combobox', { name: 'Add a lift to the Biceps pool' });
      return [...add.querySelectorAll('optgroup')].map((group) => ({
        heading: group.label,
        labels: [...group.querySelectorAll('option')].map((option) => option.textContent ?? ''),
      }));
    }
    const needs = (label: string) => label.includes(' · needs ');
    /**
     * The area's lifts come first, under their heading, then the rest, and in each group every lift
     * the equipment allows comes before every lift that says what it needs.
     */
    function areaFirstThenDoableFirst(groups: readonly { heading: string; labels: string[] }[]) {
      expect(groups.map((group) => group.heading)).toEqual(['Trains Biceps', 'Other lifts']);
      const [area = [], rest = []] = groups.map((group) => group.labels);
      for (const group of [area, rest]) {
        const firstNeeds = group.findIndex(needs);
        if (firstNeeds >= 0) expect(group.slice(firstNeeds).every(needs)).toBe(true);
      }
      return { area, rest };
    }

    it('lists what the saved list can do first in each group, and says what each other lift needs', async () => {
      const { area, rest } = areaFirstThenDoableFirst(await addGroups(['dumbbells']));
      expect(area[0]).toBe('Hammer Curl');
      expect(area).toContain('Cable Curl · needs a cable stack');
      expect(rest[0]).toBe('Goblet Squat');
      expect(rest).toContain('Back Squat · needs a barbell and a squat rack');
    });

    it('is unchanged with no saved list', async () => {
      // As before equipment: the Biceps lifts, then the rest, each in catalog order, none marked.
      const available = LIFT_CATALOG.filter((lift) => lift.name !== 'Lateral Raise');
      const groups: readonly string[] = FOCUS_AREA_MUSCLES.Biceps;
      const trainsBiceps = (lift: (typeof LIFT_CATALOG)[number]) => lift.muscles.primary.some((muscle) => groups.includes(muscle));
      expect(await addGroups()).toEqual([
        { heading: 'Trains Biceps', labels: available.filter(trainsBiceps).map((lift) => lift.name) },
        { heading: 'Other lifts', labels: available.filter((lift) => !trainsBiceps(lift)).map((lift) => lift.name) },
      ]);
    });

    it('lists bodyweight lifts first among the other lifts for a saved empty list', async () => {
      const { area, rest } = areaFirstThenDoableFirst(await addGroups([]));
      expect(area.every(needs)).toBe(true);
      expect(rest[0]).toBe('Reverse Lunge');
      expect(rest.indexOf('Push-up')).toBeLessThan(rest.findIndex(needs));
    });
  });

  // #2702: any lift can join a pool, the lifter's own after the catalog's.
  it('offers the lifter’s own lifts after the catalog’s, not an archived one, and adds one', async () => {
    const user = userEvent.setup();
    renderPage(undefined, undefined, undefined, undefined, [{ name: 'Band Curl' }, { name: 'Old Curl', archivedAt: '2026-01-01T00:00:00Z' }]);
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
    const add = screen.getByRole('combobox', { name: 'Add a lift to the Biceps pool' });
    const options = within(add).getAllByRole('option');
    expect(options.at(-1)?.textContent).toBe('Band Curl');
    expect(options.at(-1)?.closest('optgroup')?.label).toBe('Your lifts');
    expect(options).toHaveLength(LIFT_CATALOG.length + 1);
    await user.selectOptions(add, 'Band Curl');
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith(
        'bi',
        { pool: [defaultPoolEntry('Lateral Raise'), defaultPoolEntry('Band Curl')], version: 1 },
        TODAY,
      ),
    );
    // #2725: the new row says its prescription is a starting point; the lift already there doesn't.
    expect(
      await screen.findByText('These are starting values, the same for every lift added to this block: change them below to suit Band Curl.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/to suit Lateral Raise/)).not.toBeInTheDocument();
  });

  // #2559: a pool lift's settings save with no Save button, so the block says when one is stored.
  it('confirms in the block, as a status, once a pool lift’s change is saved', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
    await user.click(screen.getByRole('button', { name: 'Increase Sets (Lateral Raise)' }));
    expect(
      await screen.findByText('Saved Lateral Raise’s settings.', { selector: '[role="status"]' }),
    ).toBeInTheDocument();
  });

  it('says a pool lift’s change didn’t save, and shows no confirmation', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
    mocks.update.mockRejectedValueOnce(new Error('down'));
    await user.click(screen.getByRole('button', { name: 'Increase Sets (Lateral Raise)' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('Saved Lateral Raise’s settings.')).not.toBeInTheDocument();
  });

  it('drops an earlier change’s confirmation when a later queued change fails', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const update = mocks.update.getMockImplementation();
    if (!update) throw new Error('beforeEach stores updates through mocks.update');
    // The first save waits until the second is queued; the second fails.
    mocks.update.mockImplementationOnce(async (...args) => {
      await held;
      return update(...args);
    });
    mocks.update.mockRejectedValueOnce(new Error('down'));
    await user.click(screen.getByRole('button', { name: 'Increase Sets (Lateral Raise)' }));
    await user.click(screen.getByRole('button', { name: 'Increase Sets (Lateral Raise)' }));
    release();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('Saved Lateral Raise’s settings.')).not.toBeInTheDocument();
  });

  it('offers only lifts not already in the pool to add, so a pool never lists a lift twice (#1076)', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
    const offered = () =>
      within(screen.getByRole('combobox', { name: 'Add a lift to the Biceps pool' }))
        .getAllByRole('option')
        .map((option) => option.getAttribute('value'));
    expect(offered()).not.toContain('Lateral Raise');
    expect(offered()).toContain('Hammer Curl');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Add a lift to the Biceps pool' }), 'Hammer Curl');
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith(
        'bi',
        { pool: [defaultPoolEntry('Lateral Raise'), defaultPoolEntry('Hammer Curl')], version: 1 },
        TODAY,
      ),
    );
    expect(offered()).not.toContain('Hammer Curl');
  });

  it('adds a focus block for the first area without one, and opens it', async () => {
    const user = userEvent.setup();
    renderPage();
    const area = await screen.findByRole('combobox', { name: 'Area or quality for a new focus block' });
    expect(area).toHaveValue('Triceps');
    await user.click(screen.getByRole('button', { name: '+ Add focus block' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(newFocusBlock('Triceps', TODAY), TODAY));
  });

  it('moves focus to a new block’s header, says its changes save, and Done closes it (#2629, #2526)', async () => {
    const user = userEvent.setup();
    renderPage();
    const area = await screen.findByRole('combobox', { name: 'Area or quality for a new focus block' });
    await user.click(screen.getByRole('button', { name: '+ Add focus block' }));
    const toggle = await screen.findByRole('button', { name: /^Triceps Monthly/, expanded: true });
    await waitFor(() => expect(toggle).toHaveFocus());
    // The picker moves on, so a second press doesn't add Triceps again.
    expect(area).not.toHaveValue('Triceps');
    const card = toggle.closest('li') as HTMLElement;
    expect(within(card).getByText(/^Changes save as you make them\./)).toBeVisible();
    // The card's last control, so it ends the card's Tab walk.
    const controls = within(card).getAllByRole('button');
    const done = within(card).getByRole('button', { name: /^Done with Triceps \(/ });
    expect(controls[controls.length - 1]).toBe(done);
    await user.click(done);
    expect(screen.getByRole('button', { name: /^Triceps Monthly/, expanded: false })).toHaveFocus();
    expect(within(card).queryByText(/^Changes save as you make them\./)).not.toBeInTheDocument();
  });

  it('offers the thigh and forearm areas for a new focus block, and adds one (#2273)', async () => {
    const user = userEvent.setup();
    renderPage();
    const area = await screen.findByRole('combobox', { name: 'Area or quality for a new focus block' });
    for (const name of ['Quads', 'Hamstrings', 'Forearms']) {
      expect(within(area).getByRole('option', { name })).toBeInTheDocument();
    }
    await user.selectOptions(area, 'Forearms');
    await user.click(screen.getByRole('button', { name: '+ Add focus block' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(newFocusBlock('Forearms', TODAY), TODAY));
  });

  it('moves a focus block up by reordering every block that has not ended', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Raise priority of Biceps' }));
    await waitFor(() => expect(mocks.reorder).toHaveBeenCalledWith(['bi', 'sh', 'roll'], TODAY));
  });

  describe('removing a focus block (#2337)', () => {
    async function askToRemove(user: ReturnType<typeof userEvent.setup>) {
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
      await user.click(screen.getByRole('button', { name: 'Remove this focus block' }));
      return screen.getByRole('button', { name: 'Confirm remove: Biceps (October 2026)' });
    }

    it('asks first, then removes it and moves focus to the list', async () => {
      const user = userEvent.setup();
      const confirm = await askToRemove(user);
      expect(confirm).toHaveFocus();
      expect(mocks.remove).not.toHaveBeenCalled();

      await user.click(confirm);
      await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith('bi'));
      expect(screen.queryByRole('button', { name: /^›?\s*Biceps/ })).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: /^Active focus blocks/ })).toHaveFocus();
    });

    it.each([
      ['Keep', (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Keep Biceps (October 2026)' }))],
      ['Escape', (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
    ])('keeps it on %s, with focus back on the button', async (_how, decline) => {
      const user = userEvent.setup();
      await askToRemove(user);
      await decline(user);
      expect(screen.getByRole('button', { name: 'Remove this focus block' })).toHaveFocus();
      expect(mocks.remove).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: /^›?\s*Biceps/ })).toBeInTheDocument();
    });
  });

  // Owner decision on #2337: a second running block for an area is allowed, and both say so.
  it('says on each card when an area has two focus blocks running, until one goes', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Area or quality for a new focus block' }), 'Biceps');
    expect(screen.queryByText(/focus blocks are running/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '+ Add focus block' }));

    await waitFor(() => expect(screen.getAllByText(/^2 Biceps focus blocks are running\./)).toHaveLength(2));
    for (const card of screen.getAllByRole('button', { name: /^›?\s*Biceps/ })) {
      expect(card).toHaveAccessibleDescription(/^2 Biceps focus blocks are running\./);
    }
    // Their headers match, so each note names its own lifts.
    expect(screen.getByText(/This one’s lifts: Lateral Raise\./)).toBeInTheDocument();
    expect(screen.getByText('Added the Biceps focus block. Biceps now has more than one running.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove this focus block' }));
    await user.click(screen.getByRole('button', { name: /^Confirm remove/ }));
    await waitFor(() => expect(screen.queryByText(/focus blocks are running/)).not.toBeInTheDocument());
  });

  describe('strength qualities (#2306)', () => {
    const groups = (select: HTMLElement) =>
      within(select).getAllByRole('group').map((group) => [group.getAttribute('label'), within(group).getAllByRole('option').length]);

    it('lists areas and qualities under two headings in every picker', async () => {
      const user = userEvent.setup();
      renderPage();
      const both = [['Muscle areas', FOCUS_AREAS.length], ['Strength qualities', STRENGTH_QUALITIES.length]];
      expect(groups(await screen.findByRole('combobox', { name: 'Area or quality for a new focus block' }))).toEqual(both);
      // What follows a block leaves out its own area.
      expect(groups(screen.getByRole('combobox', { name: 'Area or quality to follow Biceps' }))).toEqual([
        ['Muscle areas', FOCUS_AREAS.length - 1],
        ['Strength qualities', STRENGTH_QUALITIES.length],
      ]);
      await user.click(screen.getByRole('button', { name: /^›?\s*Shoulders/ }));
      expect(groups(screen.getByRole('combobox', { name: 'Area or quality' }))).toEqual(both);
      expect(groups(screen.getByRole('combobox', { name: 'Next area or quality' }))).toEqual(both);
    });

    it('adds a Grip block that rotates its lifts and progresses by hand', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.selectOptions(await screen.findByRole('combobox', { name: 'Area or quality for a new focus block' }), 'Grip');
      await user.click(screen.getByRole('button', { name: '+ Add focus block' }));
      await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(newFocusBlock('Grip', TODAY), TODAY));
      expect(mocks.create.mock.calls[0]?.[0]).toMatchObject({ selection: 'rotate', progression: 'manual' });
    });

    it('says what one rep of a hold means under Fixed progression only', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
      const progression = () => screen.getByRole('group', { name: 'Progression' });
      expect(progression()).not.toHaveAccessibleDescription();
      await user.click(within(progression()).getByRole('radio', { name: 'Fixed' }));
      expect(progression()).toHaveAccessibleDescription(/For a hold or a carry, 1 rep is one timed effort/);
    });

    it('changes a block to a quality with its lifts, selection and progression, and words its overlap', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
      await user.selectOptions(screen.getByRole('combobox', { name: 'Area or quality' }), 'Grip');
      await waitFor(() =>
        expect(mocks.update).toHaveBeenCalledWith('bi', { area: 'Grip', ...focusSettingsFor('Grip'), version: 1 }, TODAY),
      );
      expect(screen.getByRole('radiogroup', { name: 'When planned work trains the same muscles' })).toBeInTheDocument();
      // Lifts tagged with the quality come first in "+ Add lift…", under the quality's heading (#2724).
      // The substitute lists offer it too (#2702), so the "+ Add lift…" list is found by its label.
      const add = screen.getByRole('combobox', { name: 'Add a lift to the Grip pool' }) as HTMLSelectElement;
      expect(add.options[0]?.text).toBe('+ Add lift…');
      expect(within(add).getByRole('option', { name: 'Barbell Hold' })).toBe(add.options[1]);
      expect(add.options[1]?.closest('optgroup')?.label).toBe('Grip lifts');
    });

    // #2702: a lift added to a quality's pool starts at the quality's reps, as its own lifts do.
    it('adds a lift to a quality’s pool at the quality’s reps', async () => {
      const endurance = focusSettingsFor('Strength endurance');
      stored = stored.map((b) => (b.id === 'bi' ? { ...b, area: 'Strength endurance', ...endurance } : b));
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^›?\s*Strength endurance/ }));
      await user.selectOptions(screen.getByRole('combobox', { name: 'Add a lift to the Strength endurance pool' }), 'Cable Curl');
      await waitFor(() =>
        expect(mocks.update).toHaveBeenCalledWith(
          'bi',
          { pool: [...endurance.pool, { ...defaultPoolEntry('Cable Curl'), repsLow: 15, repsHigh: 20 }], version: 1 },
          TODAY,
        ),
      );
    });

    it('points the queued successor at a quality, on its own settings', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^›?\s*Shoulders/ }));
      await user.selectOptions(screen.getByRole('combobox', { name: 'Next area or quality' }), 'Power');
      await waitFor(() =>
        expect(mocks.update).toHaveBeenCalledWith('roll', { area: 'Power', ...focusSettingsFor('Power') }, TODAY),
      );
    });
  });

  // WCAG 2.2 SC 4.1.3 (#2337).
  describe('what a change did, in the status region', () => {
    // A stepper's value is a status too, so this looks through them all.
    const said = () => screen.getAllByRole('status').map((region) => region.textContent);
    const status = (text: string) => waitFor(() => expect(said()).toContain(text));
    const nothing = () => expect(said().join()).not.toMatch(/focus block|priority/);

    it('says a focus block was added, and then removed', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.selectOptions(await screen.findByRole('combobox', { name: 'Area or quality for a new focus block' }), 'Forearms');
      nothing();
      await user.click(screen.getByRole('button', { name: '+ Add focus block' }));
      await status('Added the Forearms focus block.');

      await user.click(screen.getByRole('button', { name: 'Remove this focus block' }));
      await user.click(screen.getByRole('button', { name: /^Confirm remove/ }));
      await status('Removed the Forearms focus block.');
    });

    it('says a focus block was queued', async () => {
      const user = userEvent.setup();
      renderPage();
      const prompt = await screen.findByRole('region', { name: 'Biceps focus block ending' });
      await user.click(within(prompt).getByRole('button', { name: 'Renew for November' }));
      await status('Queued a focus block: Biceps, November 2026.');
    });

    it('says where a focus block moved', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: 'Raise priority of Biceps' }));
      await status('Moved Biceps to priority 1.');
    });

    it('says a lift was added to a pool (#2454)', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
      await user.selectOptions(screen.getByRole('combobox', { name: 'Add a lift to the Biceps pool' }), 'Hammer Curl');
      await status('Added Hammer Curl to the Biceps pool.');
    });

    it('says a lift was removed from a pool, and keeps keyboard focus by the list (#2454)', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
      await user.click(screen.getByRole('button', { name: 'Remove Lateral Raise from the pool' }));
      await status('Removed Lateral Raise from the Biceps pool.');
      expect(screen.getByRole('heading', { name: 'Lift pool' })).toHaveFocus();
    });

    it('sends a rule lift that did the removed lift instead back to skipping (#2539)', async () => {
      const rule = { ...defaultPoolEntry('Hammer Curl'), include: 'rule' as const, ruleLift: 'Squat', ruleInstead: 'Lateral Raise' };
      stored = stored.map((b) => (b.id === 'bi' ? { ...b, pool: [defaultPoolEntry('Lateral Raise'), rule] } : b));
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
      await user.click(screen.getByRole('button', { name: 'Remove Lateral Raise from the pool' }));
      const { ruleInstead: _gone, ...skipping } = rule;
      await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('bi', { pool: [skipping], version: 1 }, TODAY));
      expect(mocks.update.mock.calls[0]?.[1].pool?.[0]).not.toHaveProperty('ruleInstead');
    });

    // #2606: a collapsed card names its rules, and the rule lift's row sets its substitute's Include.
    it('lists a collapsed block’s rules, and makes the substitute stand in only from the rule lift’s row', async () => {
      const rule = { ...defaultPoolEntry('Hammer Curl'), include: 'rule' as const, ruleLift: 'Squat', ruleInstead: 'Lateral Raise' };
      stored = stored.map((b) => (b.id === 'bi' ? { ...b, pool: [defaultPoolEntry('Lateral Raise'), rule] } : b));
      const user = userEvent.setup();
      renderPage();
      expect(await screen.findByRole('list', { name: 'Biceps sit-out rules' })).toHaveTextContent(
        'Hammer Curl sits out on Squat days (Lateral Raise instead)',
      );
      await user.click(screen.getByRole('button', { name: /^›?\s*Biceps/ }));
      expect(screen.queryByRole('list', { name: 'Biceps sit-out rules' })).not.toBeInTheDocument();
      await user.click(screen.getByRole('checkbox', { name: 'Do Lateral Raise only in Hammer Curl’s place' }));
      await waitFor(() =>
        expect(mocks.update).toHaveBeenCalledWith('bi', { pool: [{ ...defaultPoolEntry('Lateral Raise'), include: 'swap' }, rule], version: 1 }, TODAY),
      );
    });

    // #2702: a substitute from outside the pool joins it, only in the rule lift's place, in one save.
    it('adds a substitute chosen from outside the pool, and makes it the rule lift’s substitute', async () => {
      const rule = { ...defaultPoolEntry('Hammer Curl'), include: 'rule' as const, ruleLift: 'Squat' };
      stored = stored.map((b) => (b.id === 'bi' ? { ...b, pool: [defaultPoolEntry('Lateral Raise'), rule] } : b));
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
      await user.selectOptions(screen.getByRole('combobox', { name: /^Instead, do \(in place of Hammer Curl/ }), 'Cable Curl');
      await waitFor(() =>
        expect(mocks.update).toHaveBeenCalledWith(
          'bi',
          {
            pool: [defaultPoolEntry('Lateral Raise'), { ...rule, ruleInstead: 'Cable Curl' }, { ...defaultPoolEntry('Cable Curl'), include: 'swap' }],
            version: 1,
          },
          TODAY,
        ),
      );
      expect(mocks.update).toHaveBeenCalledTimes(1);
    });

    it('drops the stand-in it added once the substitute moves to another lift', async () => {
      const rule = { ...defaultPoolEntry('Hammer Curl'), include: 'rule' as const, ruleLift: 'Squat' };
      const standIn = { ...defaultPoolEntry('Cable Curl'), include: 'swap' as const };
      stored = stored.map((b) => (b.id === 'bi' ? { ...b, pool: [defaultPoolEntry('Lateral Raise'), { ...rule, ruleInstead: 'Cable Curl' }, standIn] } : b));
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
      await user.selectOptions(screen.getByRole('combobox', { name: /^Instead, do \(in place of Hammer Curl/ }), 'Lateral Raise');
      await waitFor(() =>
        expect(mocks.update).toHaveBeenCalledWith(
          'bi',
          { pool: [defaultPoolEntry('Lateral Raise'), { ...rule, ruleInstead: 'Lateral Raise' }], version: 1 },
          TODAY,
        ),
      );
    });

    it('says nothing about lifts when a lift’s sets change, or a new area brings its own', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
      await user.click(screen.getByRole('button', { name: 'Increase Sets (Lateral Raise)' }));
      await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
      await user.selectOptions(screen.getByRole('combobox', { name: 'Area or quality' }), 'Calves');
      await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(2));
      expect(said().join()).not.toMatch(/pool/);
    });

    it('says nothing when the change did not save', async () => {
      const user = userEvent.setup();
      mocks.remove.mockRejectedValueOnce(new Error('API 503'));
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
      await user.click(screen.getByRole('button', { name: 'Remove this focus block' }));
      await user.click(screen.getByRole('button', { name: /^Confirm remove/ }));
      expect(await screen.findByText(/A change didn’t save/)).toBeInTheDocument();
      nothing();
    });
  });

  describe('renewal prompt', () => {
    it('asks what follows a block ending within 10 days', async () => {
      renderPage();
      const prompt = await screen.findByRole('region', { name: 'Biceps focus block ending' });
      expect(within(prompt).getByText(/Biceps \(October 2026\) ends in 5 days/)).toBeInTheDocument();
    });

    it('renews into the next month in the same series', async () => {
      const user = userEvent.setup();
      renderPage();
      const prompt = await screen.findByRole('region', { name: 'Biceps focus block ending' });
      await user.click(within(prompt).getByRole('button', { name: 'Renew for November' }));
      await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(followOnBlock(BICEPS, 'Biceps'), TODAY));
    });

    it('queues a different area', async () => {
      const user = userEvent.setup();
      renderPage();
      const prompt = await screen.findByRole('region', { name: 'Biceps focus block ending' });
      await user.selectOptions(within(prompt).getByRole('combobox', { name: 'Area or quality to follow Biceps' }), 'Core');
      await user.click(within(prompt).getByRole('button', { name: 'Queue' }));
      await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(followOnBlock(BICEPS, 'Core'), TODAY));
    });

    it('goes away on "Let it end" and stays away', async () => {
      const user = userEvent.setup();
      const { unmount } = renderPage();
      const prompt = await screen.findByRole('region', { name: 'Biceps focus block ending' });
      await user.click(within(prompt).getByRole('button', { name: 'Let it end' }));
      expect(screen.queryByRole('region', { name: 'Biceps focus block ending' })).not.toBeInTheDocument();
      unmount();

      renderPage();
      await screen.findByRole('button', { name: /^›?\s*Biceps/ });
      expect(screen.queryByRole('region', { name: 'Biceps focus block ending' })).not.toBeInTheDocument();
    });
  });

  it('saves the daily focus guide', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Increase Extra sets per day' }));
    await waitFor(() => expect(mocks.saveSettings).toHaveBeenCalledWith({ sets: 10, minutes: 20 }));
    expect(screen.getByRole('status', { name: 'Extra sets per day' })).toHaveTextContent('10');
  });

  describe('This week', () => {
    it("lists each workout's focus lifts and totals against the guide", async () => {
      mocks.plan.mockImplementation(async (_program, workoutNum) =>
        plan(workoutNum, workoutNum === 5 ? { over: true, sets: 12, seconds: 1500 } : {}),
      );
      renderPage();
      expect(await screen.findByText('1 of 2 workouts over the guide')).toBeInTheDocument();
      expect(mocks.plan).toHaveBeenCalledWith('5-3-1', 4, TODAY);
      expect(mocks.plan).toHaveBeenCalledWith('5-3-1', 5, TODAY);
      expect(screen.getByText('Mon, Oct 26')).toBeInTheDocument();
      expect(screen.getAllByText('Lateral Raise')).toHaveLength(2);
      expect(screen.getByText('12 sets · 25 min')).toHaveClass('warnText');
      expect(screen.getByText('2 sets · 5 min')).not.toHaveClass('warnText');
    });

    it('says so when the plans fail to load, rather than showing an empty week', async () => {
      mocks.plan.mockRejectedValue(new Error('API 500'));
      renderPage();
      expect(await screen.findByText('Couldn’t load this week’s focus work.')).toBeInTheDocument();
      expect(screen.queryByText('Every workout fits the guide')).not.toBeInTheDocument();
      expect(mocks.logError).toHaveBeenCalledWith('fetchFocusPlan', expect.any(Error), {
        program: '5-3-1',
        workoutNums: [4, 5],
      });
    });
  });

  it('reports a failed save and re-reads the stored focus blocks', async () => {
    const user = userEvent.setup();
    const error = new Error('API 400');
    mocks.update.mockRejectedValue(error);
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
    await user.click(within(screen.getByRole('radiogroup', { name: 'Progression' })).getByRole('radio', { name: 'RPE' }));

    expect(await screen.findByText(/A change didn’t save/)).toBeInTheDocument();
    expect(mocks.logError).toHaveBeenCalledWith('updateFocusBlock', error, { blockId: 'bi', fields: ['progression'] });
    // The re-read puts back what the API stored.
    await waitFor(() =>
      expect(within(screen.getByRole('radiogroup', { name: 'Progression' })).getByRole('radio', { name: 'Double progression' })).toHaveAttribute(
        'aria-checked',
        'true',
      ),
    );
  });

  // #1287 (ADR-039, Amendment 7): a block written since the page read it, here by a training
  // max carried into it, refuses the page's save rather than taking back the older pool.
  it('reloads a block that changed since the page read it, and says the change didn’t save', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
    stored = stored.map((b) =>
      b.id === 'bi' ? { ...b, version: 2, pool: [{ ...defaultPoolEntry('Lateral Raise'), sets: 5 }] } : b,
    );
    await user.click(screen.getByRole('button', { name: 'Increase Sets (Lateral Raise)' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A focus block changed after this page loaded it, so your change to it didn’t save. The page now shows the block as saved, so you can make the change again.',
    );
    expect(mocks.update).toHaveBeenCalledWith('bi', { pool: [{ ...defaultPoolEntry('Lateral Raise'), sets: 4 }], version: 1 }, TODAY);
    expect(mocks.logError).toHaveBeenCalledWith('updateFocusBlock', expect.any(ApiClientError), { blockId: 'bi', fields: ['pool'] });
    // The re-read shows what was stored, and the next edit is made against it.
    expect(screen.getByRole('status', { name: 'Sets (Lateral Raise)' })).toHaveTextContent('5');
    await user.click(screen.getByRole('button', { name: 'Increase Sets (Lateral Raise)' }));
    await waitFor(() =>
      expect(mocks.update).toHaveBeenLastCalledWith('bi', { pool: [{ ...defaultPoolEntry('Lateral Raise'), sets: 6 }], version: 2 }, TODAY),
    );
    expect(stored.find((b) => b.id === 'bi')?.pool[0]?.sets).toBe(6);
  });

  it('does not claim the stored state is shown when the re-read after a failed save fails too', async () => {
    const user = userEvent.setup();
    mocks.update.mockRejectedValue(new Error('API 400'));
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
    mocks.list.mockRejectedValue(new Error('API 503'));
    await user.click(within(screen.getByRole('radiogroup', { name: 'Progression' })).getByRole('radio', { name: 'RPE' }));

    expect(await screen.findByText(/Couldn’t reload your focus blocks/)).toBeInTheDocument();
    expect(screen.queryByText(/the page now shows what was saved/)).not.toBeInTheDocument();
  });

  it('leaves the auto-roll successor alone when the block’s own save is refused as stale', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Shoulders/ }));
    const successor = stored.find((b) => b.id === 'roll');
    stored = stored.map((b) => (b.id === 'sh' ? { ...b, version: 2 } : b));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Next area or quality' }), 'Biceps');

    expect(await screen.findByRole('alert')).toHaveTextContent('A focus block changed after this page loaded it');
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledWith('sh', { nextArea: 'Biceps', version: 1 }, TODAY);
    expect(stored.find((b) => b.id === 'roll')).toEqual(successor);
  });

  it('sends no version for blocks the API returned without one', async () => {
    mocks.list.mockImplementation(async () =>
      stored.map(({ version: _version, ...b }) => b as FocusBlockResponse),
    );
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
    await user.click(within(screen.getByRole('radiogroup', { name: 'Period' })).getByRole('radio', { name: 'Quarterly' }));

    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('bi', { period: 'quarterly' }, TODAY));
  });

  it('keeps an edit made while the re-read is in flight', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));

    // Hold the re-read that follows the first save, answering with what was stored then.
    let release: () => void = () => undefined;
    mocks.list.mockImplementationOnce(() => {
      const then = stored.map((b) => ({ ...b }));
      return new Promise((resolve) => {
        release = () => resolve(then);
      });
    });
    await user.click(screen.getByRole('button', { name: 'Increase Sets (Lateral Raise)' }));
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));

    // Hold the second save too, so the screen can be read between the stale answer and it.
    let saveSecond: () => void = () => undefined;
    mocks.update.mockImplementationOnce(
      (id, patch) =>
        new Promise((resolve) => {
          saveSecond = () => {
            stored = stored.map((b) => (b.id === id ? { ...b, ...patch } : b));
            resolve(stored.find((b) => b.id === id) ?? SHOULDERS);
          };
        }),
    );
    await user.click(screen.getByRole('button', { name: 'Increase Sets (Lateral Raise)' }));
    release();
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(2));
    // The stale answer (4 sets) must not replace the newer edit.
    expect(screen.getByRole('status', { name: 'Sets (Lateral Raise)' })).toHaveTextContent('5');

    saveSecond();
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(3));
    // The first save's answer gave the block version 2, so the second save sends that.
    expect(mocks.update).toHaveBeenLastCalledWith('bi', { pool: [{ ...defaultPoolEntry('Lateral Raise'), sets: 5 }], version: 2 }, TODAY);
    expect(screen.getByRole('status', { name: 'Sets (Lateral Raise)' })).toHaveTextContent('5');
  });

  it('creates once however often "+ Add focus block" is clicked while the create is in flight', async () => {
    const user = userEvent.setup();
    let finish: () => void = () => undefined;
    mocks.create.mockImplementationOnce(
      (request) =>
        new Promise((resolve) => {
          finish = () => resolve(block({ ...request, id: 'new', priority: 4 }));
        }),
    );
    renderPage();
    const add = await screen.findByRole('button', { name: '+ Add focus block' });
    await user.click(add);
    expect(add).toHaveAttribute('aria-disabled', 'true');
    await user.click(add);
    expect(add).toHaveFocus();
    finish();
    await waitFor(() => expect(add).not.toHaveAttribute('aria-disabled'));
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  describe('keyboard focus after a button that goes away or waits (#2518)', () => {
    const listHeading = () => screen.getByRole('heading', { name: /^Active focus blocks/ });

    it.each(['Renew for November', 'Queue', 'Let it end'])('goes to the heading below the prompt after "%s"', async (name) => {
      const user = userEvent.setup();
      renderPage();
      const prompt = await screen.findByRole('region', { name: 'Biceps focus block ending' });
      await user.click(within(prompt).getByRole('button', { name }));
      expect(prompt).not.toBeInTheDocument();
      expect(listHeading()).toHaveFocus();
    });

    it('stays put when Renew is pressed while a create is unanswered, and queues nothing', async () => {
      const user = userEvent.setup();
      mocks.create.mockImplementationOnce(() => new Promise(() => undefined));
      renderPage();
      await user.click(await screen.findByRole('button', { name: '+ Add focus block' }));
      const renew = screen.getByRole('button', { name: 'Renew for November' });
      await user.click(renew);
      expect(renew).toHaveAttribute('aria-disabled', 'true');
      expect(renew).toHaveFocus();
      expect(mocks.create).toHaveBeenCalledTimes(1);
    });

    it('stays on Add after its save fails, and Add works again', async () => {
      const user = userEvent.setup();
      mocks.create.mockRejectedValueOnce(new Error('network'));
      renderPage();
      const add = await screen.findByRole('button', { name: '+ Add focus block' });
      await user.click(add);
      expect(await screen.findByText(/A change didn’t save/)).toBeInTheDocument();
      expect(add).toHaveFocus();
      await waitFor(() => expect(add).not.toHaveAttribute('aria-disabled'));
      await user.click(add);
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
    });

    it.each(['Save focus block', 'Cancel'])('goes to the list’s heading when "%s" closes a new block’s form', async (name) => {
      const user = userEvent.setup();
      renderPage(undefined, { area: 'Quads' });
      const section = await screen.findByRole('region', { name: 'New Quads focus block' });
      await user.click(within(section).getByRole('button', { name }));
      await waitFor(() => expect(section).not.toBeInTheDocument());
      expect(listHeading()).toHaveFocus();
    });

    it('leaves focus where the lifter has moved on to while the form was saving', async () => {
      const user = userEvent.setup();
      let finish: () => void = () => undefined;
      mocks.create.mockImplementationOnce(
        (request) => new Promise((resolve) => (finish = () => resolve(block({ ...request, id: 'new', priority: 4 })))),
      );
      renderPage(undefined, { area: 'Quads' });
      const section = await screen.findByRole('region', { name: 'New Quads focus block' });
      await user.click(within(section).getByRole('button', { name: 'Save focus block' }));
      const area = screen.getByRole('combobox', { name: 'Area or quality for a new focus block' });
      await user.click(area);
      finish();
      await waitFor(() => expect(section).not.toBeInTheDocument());
      expect(area).toHaveFocus();
    });
  });

  it('hides a renewal prompt as soon as it is answered', async () => {
    const user = userEvent.setup();
    mocks.create.mockImplementationOnce(() => new Promise(() => undefined));
    renderPage();
    const prompt = await screen.findByRole('region', { name: 'Biceps focus block ending' });
    await user.click(within(prompt).getByRole('button', { name: 'Renew for November' }));
    expect(screen.queryByRole('region', { name: 'Biceps focus block ending' })).not.toBeInTheDocument();
  });

  it('builds the reorder from the blocks the API holds when the save runs', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('button', { name: 'Raise priority of Biceps' });
    // A block the page hasn't seen yet, such as one an earlier queued save created.
    stored = [...stored, block({ id: 'late', series: 's9', area: 'Core', start: '2026-11-01', priority: 4 })];
    await user.click(screen.getByRole('button', { name: 'Raise priority of Biceps' }));
    await waitFor(() => expect(mocks.reorder).toHaveBeenCalledWith(['bi', 'sh', 'roll', 'late'], TODAY));
  });

  it("moves a changed next area to the auto-roll successor the API already created", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Shoulders/ }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Next area or quality' }), 'Biceps');
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('sh', { nextArea: 'Biceps', version: 1 }, TODAY));
    await waitFor(() =>
      // No version: the successor's area and lifts are replaced whatever they hold. From one area to
      // another, its own selection and progression aren't sent, so it keeps them.
      expect(mocks.update).toHaveBeenCalledWith('roll', { area: 'Biceps', pool: defaultFocusPool('Biceps') }, TODAY),
    );
  });

  it('removes the auto-roll successor when the block goes back to prompting', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Shoulders/ }));
    await user.click(within(screen.getByRole('radiogroup', { name: 'When it ends' })).getByRole('radio', { name: 'Prompt me' }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith('roll'));
    expect(mocks.update).toHaveBeenCalledWith('sh', { onEnd: 'prompt', nextArea: null, version: 1 }, TODAY);
  });

  it('saves a custom start date on blur, and only a date the block can run from', async () => {
    const user = userEvent.setup();
    stored = stored.map((b) => (b.id === 'bi' ? { ...b, align: 'custom', start: '2026-10-12' } : b));
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
    const date = screen.getByLabelText('Start date');

    // What a date input reports partway through typing a year.
    fireEvent.change(date, { target: { value: '0002-10-26' } });
    fireEvent.blur(date);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(date).toHaveValue('2026-10-12');

    fireEvent.change(date, { target: { value: '2026-10-15' } });
    fireEvent.blur(date);
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('bi', { start: '2026-10-15', version: 1 }, TODAY));
  });

  it('saves a custom start date left in the field, so a reload keeps it (#2337)', async () => {
    const user = userEvent.setup();
    stored = stored.map((b) => (b.id === 'bi' ? { ...b, align: 'custom', start: '2026-10-12' } : b));
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
    const date = screen.getByLabelText('Start date');
    date.focus();
    fireEvent.change(date, { target: { value: '2026-10-13' } });
    fireEvent.change(date, { target: { value: '2026-10-14' } });

    // One save, for the date it came to rest on, with the field never left.
    await waitFor(() => expect(mocks.update).toHaveBeenCalled(), { timeout: 3000 });
    expect(mocks.update.mock.calls).toEqual([['bi', { start: '2026-10-14', version: 1 }, TODAY]]);
    expect(await screen.findByText('Saved. Biceps now starts Wed, Oct 14.')).toBeInTheDocument();
    expect(date).toHaveFocus();
  });

  it('waits for Enter on a start date that moves the block to Up next, and says so (#2337)', async () => {
    const user = userEvent.setup();
    stored = stored.map((b) => (b.id === 'bi' ? { ...b, align: 'custom', start: '2026-10-12' } : b));
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
    const date = screen.getByLabelText('Start date');
    date.focus();
    fireEvent.change(date, { target: { value: '2026-11-12' } });
    expect(screen.getByText(/^Not saved yet\. Press Enter or leave the date to save/)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 1000)); // longer than the rest a date saves after
    expect(mocks.update).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('bi', { start: '2026-11-12', version: 1 }, TODAY));
    // The card moved, so its toggle under Up next is where the lifter lands.
    const upNext = (await screen.findByRole('heading', { name: 'Up next' })).nextElementSibling as HTMLElement;
    const moved = within(upNext).getByRole('button', { name: /^›?\s*Biceps/ });
    expect(moved).toHaveFocus();
    // Still open there: the Enter that saved doesn't also press the toggle focus lands on.
    expect(moved).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByText('Saved. Biceps now starts Thu, Nov 12, and is listed under Up next.')).toBeInTheDocument();
  });

  // #2705: a block under Up next opens like a running one, so a start moved by mistake can be put back.
  it('opens a block under Up next and moves it back to the running list with a start of today (#2705)', async () => {
    const user = userEvent.setup();
    stored = stored.map((b) => (b.id === 'roll' ? { ...b, align: 'custom' } : b));
    renderPage();
    const upNext = (await screen.findByRole('heading', { name: 'Up next' })).nextElementSibling as HTMLElement;
    // A custom quarter is named by its dates.
    const toggle = within(upNext).getByRole('button', { name: /^›?\s*Back.*Jan 1 – Mar 31 · auto-roll from Shoulders/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(upNext).getByRole('button', { name: 'Remove Back (Jan 1 – Mar 31)' })).toBeInTheDocument();
    // No priority until it runs.
    expect(within(upNext).queryByRole('button', { name: /priority of Back/ })).not.toBeInTheDocument();

    await user.click(toggle);
    // This week's plans don't include a block that hasn't started, so they say nothing of its overlap.
    await waitFor(() => expect(mocks.plan).toHaveBeenCalled());
    expect(within(upNext).queryByText(/planned this week|^This week, /)).not.toBeInTheDocument();
    expect(within(upNext).getByText('Per-lift rules below also apply.')).toBeInTheDocument();
    const date = within(upNext).getByLabelText('Start date');
    date.focus();
    fireEvent.change(date, { target: { value: TODAY } });
    expect(
      screen.getByText('Not saved yet. Press Enter or leave the date to save it; the block then moves to Active focus blocks.'),
    ).toBeInTheDocument();
    await user.keyboard('{Enter}');

    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('roll', expect.objectContaining({ start: TODAY }), TODAY));
    expect(await screen.findByText(/^Saved\. Back now starts .*, and is listed under Active focus blocks\.$/)).toBeInTheDocument();
    const active = screen.getByRole('heading', { name: 'Active focus blocks · by priority' }).nextElementSibling as HTMLElement;
    await waitFor(() => expect(within(active).getByRole('button', { name: /^›?\s*Back/ })).toHaveFocus());
    expect(within(active).getByRole('button', { name: /^›?\s*Back/ })).toHaveAttribute('aria-expanded', 'true');
    expect(within(active).getByRole('button', { name: 'Raise priority of Back' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Up next' })).not.toBeInTheDocument();
  });

  it('brings a moved block’s header into view, not its whole open card (#2705)', async () => {
    const user = userEvent.setup();
    const scrolled = jest.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrolled;
    try {
      stored = stored.map((b) => (b.id === 'roll' ? { ...b, align: 'custom' } : b));
      renderPage();
      const upNext = (await screen.findByRole('heading', { name: 'Up next' })).nextElementSibling as HTMLElement;
      await user.click(within(upNext).getByRole('button', { name: /^›?\s*Back/ }));
      const date = within(upNext).getByLabelText('Start date');
      date.focus();
      fireEvent.change(date, { target: { value: TODAY } });
      await user.keyboard('{Enter}');

      const active = screen.getByRole('heading', { name: 'Active focus blocks · by priority' }).nextElementSibling as HTMLElement;
      const moved = await within(active).findByRole('button', { name: /^›?\s*Back/ });
      await waitFor(() => expect(scrolled.mock.contexts).toContain(moved));
      // An open card is taller than a phone's screen; "nearest" on all of it lands on its bottom.
      expect(scrolled.mock.contexts).not.toContain(moved.closest('li'));
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it('still re-reads the focus blocks when a newer save discards the re-read', async () => {
    const user = userEvent.setup();
    mocks.update.mockRejectedValueOnce(new Error('API 400'));
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));

    // Hold the re-read that follows the failed save.
    let release: () => void = () => undefined;
    mocks.list.mockImplementationOnce(() => {
      const then = stored.map((b) => ({ ...b }));
      return new Promise((resolve) => {
        release = () => resolve(then);
      });
    });
    await user.click(within(screen.getByRole('radiogroup', { name: 'Progression' })).getByRole('radio', { name: 'RPE' }));
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));

    // A guide save only needs the week re-read, but the blocks still owe theirs.
    await user.click(screen.getByRole('button', { name: 'Increase Extra sets per day' }));
    release();
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(3));
    expect(await screen.findByText(/A change didn’t save/)).toBeInTheDocument();
    expect(
      within(screen.getByRole('radiogroup', { name: 'Progression' })).getByRole('radio', { name: 'Double progression' }),
    ).toHaveAttribute('aria-checked', 'true');
  });

  // ADR-039, Amendment 6 (#1226): the API moves the follow-on, so the page saves the block only.
  it('saves only the block on a date edit, leaving its follow-on to the API', async () => {
    const user = userEvent.setup();
    // Custom Oct 12 – Nov 11, renewed from Nov 12.
    stored = stored.map((b) => (b.id === 'bi' ? { ...b, align: 'custom', start: '2026-10-12' } : b));
    stored = [...stored, block({ id: 'bi-next', series: 's2', area: 'Biceps', align: 'custom', start: '2026-11-12', priority: 4 })];
    renderPage();
    // The running Biceps card, not its queued follow-on's under Up next (#2705).
    const active = (await screen.findByRole('heading', { name: 'Active focus blocks · by priority' })).nextElementSibling as HTMLElement;
    await user.click(await within(active).findByRole('button', { name: /^›?\s*Biceps/ }));
    const date = screen.getByLabelText('Start date');
    fireEvent.change(date, { target: { value: '2026-10-20' } });
    fireEvent.blur(date);

    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    await waitFor(() => expect(mocks.list.mock.calls.length).toBeGreaterThan(1));
    expect(mocks.update.mock.calls.map(([id, patch]) => [id, patch])).toEqual([['bi', { start: '2026-10-20', version: 1 }]]);
  });

  it('shows the focus blocks when only the daily focus guide fails to load', async () => {
    mocks.settings.mockRejectedValueOnce(new Error('API 503'));
    renderPage();
    expect(await screen.findByRole('button', { name: /^›?\s*Shoulders/ })).toBeInTheDocument();
    expect(await screen.findByText(/Couldn’t load your daily focus guide/)).toBeInTheDocument();
    expect(mocks.logError).toHaveBeenCalledWith('fetchFocusSettings', expect.any(Error));
  });

  // #2289: a new pool is picked from the lifts the saved equipment can do.
  describe('the equipment the lifter has', () => {
    const OWNED: readonly EquipmentItem[] = ['barbell', 'rack', 'pull-up-bar'];

    it('picks a new block’s lifts from it, and says so', async () => {
      const user = userEvent.setup();
      renderPage(undefined, undefined, OWNED);
      await user.selectOptions(await screen.findByRole('combobox', { name: 'Area or quality for a new focus block' }), 'Biceps');
      await user.click(screen.getByRole('button', { name: '+ Add focus block' }));
      await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(newFocusBlock('Biceps', TODAY, OWNED), TODAY));
      expect(newFocusBlock('Biceps', TODAY, OWNED).pool).not.toEqual(newFocusBlock('Biceps', TODAY).pool);
      expect(
        await screen.findByText(/^Added the Biceps focus block\..* Its lifts were picked from the ones your equipment allows\.$/),
      ).toBeInTheDocument();
    });

    it('says an empty pool is down to the equipment, and links to it', async () => {
      expect(defaultFocusPool('Back', [])).toEqual([]);
      const user = userEvent.setup();
      renderPage(undefined, undefined, []);
      await user.selectOptions(await screen.findByRole('combobox', { name: 'Area or quality for a new focus block' }), 'Back');
      await user.click(screen.getByRole('button', { name: '+ Add focus block' }));
      const note = await screen.findByText(/None of the lifts usually picked for Back fit/);
      expect(note).toHaveTextContent('No lifts in the pool yet. None of the lifts usually picked for Back fit your equipment; add one below.');
      expect(within(note).getByRole('link', { name: 'your equipment' })).toHaveAttribute('href', '/settings/equipment');
    });

    it('gives no equipment reason for an empty pool with no saved list', async () => {
      const user = userEvent.setup();
      renderPage();
      await user.selectOptions(await screen.findByRole('combobox', { name: 'Area or quality for a new focus block' }), 'Back');
      await user.click(screen.getByRole('button', { name: '+ Add focus block' }));
      expect(await screen.findByText('Added the Back focus block.')).toBeInTheDocument();
      expect(screen.queryByText(/usually picked for Back/)).not.toBeInTheDocument();
    });

    it('fills in the draft from a physique finding from it, with a note', async () => {
      renderPage(undefined, { area: 'Quads' }, OWNED);
      const section = await screen.findByRole('region', { name: 'New Quads focus block' });
      for (const entry of prefilledFocusBlock('Quads', TODAY, TODAY, OWNED).pool) {
        expect(section).toHaveTextContent(entry.lift);
      }
      expect(section).toHaveTextContent('Picked from the lifts your equipment allows.');
    });

    it('leaves the note out with no saved list', async () => {
      renderPage(undefined, { area: 'Quads' });
      const section = await screen.findByRole('region', { name: 'New Quads focus block' });
      expect(section).not.toHaveTextContent('Picked from the lifts your equipment allows.');
    });

    it('picks the lifts from it when a block changes area', async () => {
      const user = userEvent.setup();
      renderPage(undefined, undefined, OWNED);
      await user.click(await screen.findByRole('button', { name: /^›?\s*Biceps/ }));
      await user.selectOptions(screen.getByRole('combobox', { name: 'Area or quality' }), 'Chest');
      await waitFor(() =>
        expect(mocks.update).toHaveBeenCalledWith('bi', { area: 'Chest', ...focusSettingsFor('Chest', undefined, OWNED), version: 1 }, TODAY),
      );
    });

    it('picks the lifts from it when the queued successor changes area', async () => {
      const user = userEvent.setup();
      renderPage(undefined, undefined, OWNED);
      await user.click(await screen.findByRole('button', { name: /^›?\s*Shoulders/ }));
      await user.selectOptions(screen.getByRole('combobox', { name: 'Next area or quality' }), 'Chest');
      await waitFor(() =>
        expect(mocks.update).toHaveBeenCalledWith('roll', { area: 'Chest', pool: defaultFocusPool('Chest', OWNED) }, TODAY),
      );
    });

    // #2580: back to the block's own area, the successor copies its lifts, as the API's rollover does.
    it("copies the block's lifts when the queued successor changes back to its area", async () => {
      const user = userEvent.setup();
      renderPage(undefined, undefined, OWNED);
      await user.click(await screen.findByRole('button', { name: /^›?\s*Shoulders/ }));
      await user.selectOptions(screen.getByRole('combobox', { name: 'Next area or quality' }), 'Shoulders');
      const { pool, selection, progression } = SHOULDERS;
      await waitFor(() =>
        expect(mocks.update).toHaveBeenCalledWith('roll', { area: 'Shoulders', pool, selection, progression }, TODAY),
      );
    });

    it('queues a different area after an ending block with lifts from it', async () => {
      const user = userEvent.setup();
      renderPage(undefined, undefined, OWNED);
      const prompt = await screen.findByRole('region', { name: 'Biceps focus block ending' });
      await user.selectOptions(within(prompt).getByRole('combobox', { name: 'Area or quality to follow Biceps' }), 'Chest');
      await user.click(within(prompt).getByRole('button', { name: 'Queue' }));
      await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(followOnBlock(BICEPS, 'Chest', OWNED), TODAY));
    });
  });

  it('says so when the focus blocks fail to load', async () => {
    mocks.list.mockRejectedValueOnce(new Error('API 503'));
    renderPage();
    expect(await screen.findByText(/Couldn’t load your focus blocks/)).toBeInTheDocument();
    expect(mocks.logError).toHaveBeenCalledWith('fetchFocusBlocks', expect.any(Error));

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /^›?\s*Shoulders/ })).toBeInTheDocument();
  });
});

describe('FocusSetup — the block a training phase suggests (#2478)', () => {
  const power = (overrides: Partial<PhaseStretchResponse> = {}) =>
    ({
      id: 'p1',
      setting: 'training',
      phase: 'power',
      startDate: '2026-11-02',
      endDate: null,
      focusSuggestionDismissed: false,
      createdAt: '2026-10-01T00:00:00.000Z',
      ...overrides,
    }) as PhaseStretchResponse;
  const card = () => screen.findByRole('region', { name: 'Focus block for your Power (plyometric) phase' });
  const noCard = () => expect(screen.queryByRole('region', { name: /^Focus block for your/ })).toBeNull();

  it('adds the suggested block only when the lifter confirms, and then stops suggesting it', async () => {
    const user = userEvent.setup();
    mocks.phases.mockResolvedValue([power()]);
    renderPage();
    const section = await card();
    expect(section).toHaveTextContent('Your Power (plyometric) phase starts Mon, Nov 2');
    expect(section).toHaveTextContent('It runs for a quarter, Nov 2 – Feb 1, and adds one lift to each workout, in turn: Power Clean, Clean and Press, Push Press.');
    expect(mocks.create).not.toHaveBeenCalled();

    await user.click(within(section).getByRole('button', { name: 'Add Power focus block' }));
    await waitFor(() => noCard());
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.create.mock.calls[0]?.[0]).toMatchObject({ area: 'Power', align: 'custom', start: '2026-11-02', period: 'quarterly' });
    expect(await screen.findByText('Added the Power focus block, Nov 2 – Feb 1.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /^Active focus blocks/ })).toHaveFocus();
    expect(mocks.updatePhase).not.toHaveBeenCalled();
  });

  it('suggests a phase only within the look-ahead the lifter set (Settings → Phases)', async () => {
    // TODAY is Oct 26: a phase starting Nov 15 is 20 days out, past the default 14.
    mocks.phases.mockResolvedValue([power({ startDate: '2026-11-15' })]);
    const { unmount } = renderPage();
    await waitFor(() => expect(mocks.phases).toHaveBeenCalled());
    await screen.findByRole('heading', { name: /^Active focus blocks/ });
    noCard();
    unmount();

    renderPage(undefined, undefined, undefined, 21);
    expect(await card()).toHaveTextContent('Your Power (plyometric) phase starts Sun, Nov 15');
  });

  it('waits for the start when the lifter set no look-ahead', async () => {
    mocks.phases.mockResolvedValue([power()]);
    renderPage(undefined, undefined, undefined, 0);
    await screen.findByRole('heading', { name: /^Active focus blocks/ });
    noCard();
  });

  it('says a running phase started', async () => {
    mocks.phases.mockResolvedValue([power({ startDate: TODAY })]);
    renderPage();
    expect(await card()).toHaveTextContent('phase started Mon, Oct 26');
  });

  it('stores a dismissal with the phase, and takes the card away', async () => {
    const user = userEvent.setup();
    mocks.phases.mockResolvedValue([power()]);
    mocks.updatePhase.mockResolvedValue({ ok: true, data: power({ focusSuggestionDismissed: true }) });
    renderPage();
    await user.click(within(await card()).getByRole('button', { name: 'Don’t suggest for this phase' }));
    noCard();
    expect(mocks.updatePhase).toHaveBeenCalledWith('p1', { ifPhase: 'power', focusSuggestionDismissed: true });
    expect(await screen.findByText('This phase’s focus block won’t be suggested again.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /^Active focus blocks/ })).toHaveFocus();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('brings the card back with an error when the dismissal isn’t stored', async () => {
    const user = userEvent.setup();
    const down = new Error('API down');
    mocks.phases.mockResolvedValue([power()]);
    mocks.updatePhase.mockRejectedValue(down);
    renderPage();
    await user.click(within(await card()).getByRole('button', { name: 'Don’t suggest for this phase' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save that, so the suggestion is still here.');
    expect(await card()).toBeInTheDocument();
    expect(mocks.logError).toHaveBeenCalledWith('updatePhaseStretch', down, { stretchId: 'p1' });

    // Adding the block instead takes the error away with the card it was about.
    await user.click(within(await card()).getByRole('button', { name: 'Add Power focus block' }));
    await waitFor(() => noCard());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('holds the suggestion while another block is being added, and keeps keyboard focus on it (#2527)', async () => {
    const user = userEvent.setup();
    mocks.phases.mockResolvedValue([power()]);
    renderPage();
    const add = within(await card()).getByRole('button', { name: 'Add Power focus block' });
    const real = mocks.create.getMockImplementation()!;
    let go: () => void = () => {};
    const held = new Promise<void>((resolve) => (go = resolve));
    mocks.create.mockImplementationOnce(async (...args) => {
      await held;
      return real(...args);
    });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Area or quality for a new focus block' }), 'Quads');
    await user.click(screen.getByRole('button', { name: '+ Add focus block' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(add).toHaveAttribute('aria-disabled', 'true');
    add.focus();
    await user.keyboard('{Enter}');
    expect(add).toHaveFocus();
    expect(mocks.create).toHaveBeenCalledTimes(1);
    go();
    await waitFor(() => expect(add).not.toHaveAttribute('aria-disabled'));
  });

  it('leaves focus where the lifter went while the block was being added', async () => {
    const user = userEvent.setup();
    mocks.phases.mockResolvedValue([power()]);
    renderPage();
    const add = within(await card()).getByRole('button', { name: 'Add Power focus block' });
    const real = mocks.create.getMockImplementation()!;
    let go: () => void = () => {};
    const held = new Promise<void>((resolve) => (go = resolve));
    mocks.create.mockImplementationOnce(async (...args) => {
      await held;
      return real(...args);
    });
    await user.click(add);
    expect(screen.getByRole('heading', { name: /^Active focus blocks/ })).toHaveFocus();
    const elsewhere = screen.getByRole('button', { name: /^Shoulders.*Quarterly/ });
    elsewhere.focus();
    go();
    expect(await screen.findByText(/^Added the Power focus block/)).toBeInTheDocument();
    expect(elsewhere).toHaveFocus();
  });

  it('shows what the phase suggests now when it was given another phase elsewhere', async () => {
    const user = userEvent.setup();
    mocks.phases.mockResolvedValueOnce([power()]).mockResolvedValue([power({ phase: 'strength' })]);
    mocks.updatePhase.mockResolvedValue({ ok: false, conflictMessage: 'This stretch is now a strength phase' });
    renderPage();
    await user.click(within(await card()).getByRole('button', { name: 'Don’t suggest for this phase' }));
    expect(await screen.findByRole('region', { name: 'Focus block for your Strength phase' })).toBeInTheDocument();
    expect(screen.getByText('That phase has changed since, so nothing was turned down.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('leaves the card away when the phase was deleted elsewhere', async () => {
    const user = userEvent.setup();
    mocks.phases.mockResolvedValue([power()]);
    mocks.updatePhase.mockRejectedValue(new ApiClientError('Phase stretch not found', 404));
    renderPage();
    await user.click(within(await card()).getByRole('button', { name: 'Don’t suggest for this phase' }));
    await waitFor(() => expect(mocks.logError).toHaveBeenCalled());
    noCard();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('works without suggestions when the phases can’t be read', async () => {
    const down = new Error('API down');
    mocks.phases.mockRejectedValue(down);
    renderPage();
    expect(await screen.findByRole('button', { name: /^Shoulders.*Quarterly/ })).toBeInTheDocument();
    await waitFor(() => expect(mocks.logError).toHaveBeenCalledWith('fetchPhaseStretches', down));
    noCard();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

// spec: requirement-245
describe('FocusSetup — the length of a new focus block (#2814)', () => {
  // Friday, November 20: a block added today used to run November 1 to 30, with 10 days left.
  const D20 = '2026-11-20';
  const MACROCYCLE = {
    start: '2026-09-14',
    workouts: [
      { workoutNum: 20, week: 10, date: D20, done: false },
      { workoutNum: 21, week: 12, date: '2026-12-11', done: false },
    ],
  };
  beforeEach(() => {
    mockToday = D20;
  });
  const lengthSelect = () => screen.findByRole('combobox', { name: 'Length of a new focus block' });
  const optionTexts = (select: HTMLElement) => within(select).getAllByRole('option').map((option) => option.textContent);

  it('offers a month from today, the end of the quarter and the end of the macrocycle, each naming its end', async () => {
    renderPage(undefined, undefined, undefined, undefined, undefined, MACROCYCLE);
    const select = await lengthSelect();
    expect(optionTexts(select)).toEqual([
      'A month, to Sat, Dec 19',
      'To the end of the quarter, Thu, Dec 31',
      'To the end of this macrocycle, Fri, Dec 11',
    ]);
    expect(select).toHaveDisplayValue('A month, to Sat, Dec 19');
  });

  it.each([
    ['month', { period: 'monthly', align: 'custom', start: D20 }],
    ['quarter', { period: 'quarterly', align: 'calendar', start: D20 }],
    ['macrocycle', { period: 'macrocycle', align: 'custom', start: D20, macrocycleStart: '2026-09-14', end: '2026-12-11' }],
  ] as const)('adds a block lasting %s with the matching create request', async (key, dates) => {
    const user = userEvent.setup();
    renderPage(undefined, undefined, undefined, undefined, undefined, MACROCYCLE);
    await user.selectOptions(await lengthSelect(), key);
    // Read before the add: the picker then moves on to the next area without a block.
    const area = (screen.getByRole('combobox', { name: 'Area or quality for a new focus block' }) as HTMLSelectElement).value;
    await user.click(screen.getByRole('button', { name: '+ Add focus block' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    const [request, today] = mocks.create.mock.calls[0];
    expect(today).toBe(D20);
    expect(request).toMatchObject({ area, ...dates });
    if (key !== 'macrocycle') {
      expect(request).not.toHaveProperty('macrocycleStart');
      expect(request).not.toHaveProperty('end');
    }
    // After the add, the length goes back to a month, as the area goes back to one without a block.
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Length of a new focus block' })).toHaveValue('month'));
  });

  it('doesn’t offer the macrocycle without one, or once its last workout has passed', async () => {
    const { unmount } = renderPage(undefined, undefined, undefined, undefined, undefined, { workouts: [] });
    expect(optionTexts(await lengthSelect())).toEqual(['A month, to Sat, Dec 19', 'To the end of the quarter, Thu, Dec 31']);
    unmount();
    renderPage(undefined, undefined, undefined, undefined, undefined, { start: '2026-09-14', workouts: [MACROCYCLE.workouts[0]] });
    expect(optionTexts(await lengthSelect())).toEqual(['A month, to Sat, Dec 19', 'To the end of the quarter, Thu, Dec 31']);
  });

  it('offers the lengths in the physique finding’s form, a month to begin with, and saves the one chosen', async () => {
    const user = userEvent.setup();
    renderPage(undefined, { area: 'Quads' }, undefined, undefined, undefined, MACROCYCLE);
    const section = await screen.findByRole('region', { name: 'New Quads focus block' });
    const length = within(section).getByRole('group', { name: 'Length' });
    expect(within(length).getAllByRole('radio').map((radio) => radio.parentElement?.textContent)).toEqual([
      'A month, to Sat, Dec 19',
      'A quarter, to Fri, Feb 19',
      'To the end of this macrocycle, Fri, Dec 11',
    ]);
    expect(within(length).getByRole('radio', { name: 'A month, to Sat, Dec 19' })).toBeChecked();

    await user.click(within(length).getByRole('radio', { name: 'To the end of this macrocycle, Fri, Dec 11' }));
    await user.click(within(section).getByRole('button', { name: 'Save focus block' }));
    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith(
        { ...prefilledFocusBlock('Quads', D20, D20), period: 'macrocycle', macrocycleStart: '2026-09-14', end: '2026-12-11' },
        D20,
      ),
    );
  });
});
