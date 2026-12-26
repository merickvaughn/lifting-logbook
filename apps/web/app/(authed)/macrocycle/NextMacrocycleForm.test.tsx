import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@lifting-logbook/api-client';
import type { NextMacrocycleResponse } from '@lifting-logbook/types';
import { fetchCustomPrograms, getNextMacrocycle, startNextMacrocycle } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import NextMacrocycleForm from './NextMacrocycleForm';

jest.mock('@/lib/client-api', () => ({
  fetchCustomPrograms: jest.fn(),
  fetchEquipment: () => Promise.resolve({ equipment: null }),
  fetchFocusBlocks: () => Promise.resolve([]),
  fetchLatestBodyWeight: () => Promise.resolve(null),
  fetchPhaseStretches: () => Promise.resolve([]),
  fetchProgramSpec: () => Promise.resolve([]),
  fetchStrengthGoals: () => Promise.resolve([]),
  getNextMacrocycle: jest.fn(),
  startNextMacrocycle: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
jest.mock('@/app/(authed)/settings/strength-goals/actions', () => ({
  saveStrengthGoal: jest.fn(),
  removeStrengthGoal: jest.fn(),
  saveBodyWeight: jest.fn(),
}));
jest.mock('@/app/(authed)/settings/schedule/actions', () => ({
  saveSchedule: jest.fn(),
  redateMacrocycle: jest.fn(),
}));
jest.mock('@/components/ProgramDetails', () => ({
  __esModule: true,
  default: ({ program }: { program: { name: string } }) => <p>Details of {program.name}</p>,
}));

const preview = getNextMacrocycle as jest.Mock;
const start = startNextMacrocycle as jest.Mock;
const customPrograms = fetchCustomPrograms as jest.Mock;

const CUSTOM_ID = '0b9f6a4e-3c1d-4f7a-9e2b-1a2b3c4d5e6f';

const SAME: NextMacrocycleResponse = {
  program: '5-3-1',
  ending: { program: '5-3-1', macrocycleNum: 2 },
  alsoEnding: null,
  maxes: [
    {
      lift: 'squat',
      name: 'Squat',
      stored: 300,
      suggested: { weight: 315, source: { kind: 'recalculated', program: '5-3-1', macrocycleNum: 2 } },
      unit: 'lbs',
    },
    {
      lift: 'bench-press',
      name: 'Bench Press',
      stored: 200,
      // The end leaves Bench Press, so it is suggested as stored.
      suggested: { weight: 200, source: { kind: 'stored', program: '5-3-1', date: '2026-09-01' } },
      unit: 'lbs',
    },
  ],
};

const RPT: NextMacrocycleResponse = {
  program: 'rpt',
  ending: { program: '5-3-1', macrocycleNum: 2 },
  alsoEnding: null,
  maxes: [
    {
      lift: 'bench-press',
      name: 'Bench Press',
      stored: 180,
      suggested: { weight: 200, source: { kind: 'recalculated', program: '5-3-1', macrocycleNum: 2 } },
      unit: 'lbs',
    },
    {
      lift: 'barbell-row',
      name: 'Barbell Row',
      stored: 150,
      suggested: { weight: 150, source: { kind: 'stored', program: 'rpt', date: '2026-08-01' } },
      unit: 'lbs',
    },
    { lift: 'chin-up', name: 'Chin-up', stored: null, suggested: null, unit: 'lbs' },
  ],
};

const STARTED = { activeProgram: '5-3-1', dashboard: { macrocycleNum: 3 } };

function renderForm(overrides: Partial<React.ComponentProps<typeof NextMacrocycleForm>> = {}) {
  const props: React.ComponentProps<typeof NextMacrocycleForm> = {
    fromProgram: '5-3-1',
    endingMacrocycleNum: 2,
    progress: { completed: 5, total: 12 },
    programs: [
      { id: '5-3-1', name: '5-3-1' },
      { id: 'rpt', name: 'Reverse Pyramid Training (Lyle/Eric Helms)' },
    ],
    schedule: { type: 'fixed', days: [0, 2, 4] },
    unit: 'lbs',
    heading: { text: 'Next macrocycle', level: 'h2' },
    onStarted: jest.fn(),
    onNotCurrent: jest.fn(),
    ...overrides,
  };
  render(<NextMacrocycleForm {...props} />);
  return props;
}

beforeEach(() => {
  jest.resetAllMocks();
  preview.mockImplementation((program: string) => Promise.resolve(program === 'rpt' ? RPT : SAME));
  start.mockResolvedValue(STARTED);
  customPrograms.mockResolvedValue([]);
});

describe('NextMacrocycleForm, the custom programs (#2368)', () => {
  it('reads them once, when the Program step first opens, and lists them', async () => {
    customPrograms.mockResolvedValue([{ id: CUSTOM_ID, name: 'My Block' }]);
    const user = userEvent.setup();
    renderForm();
    await screen.findByText(/Squat: 315 lbs/);
    expect(customPrograms).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Change program' }));
    expect(await screen.findByRole('radio', { name: 'My Block' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to review' }));
    await user.click(screen.getByRole('button', { name: 'Change program' }));

    expect(screen.getByRole('radio', { name: 'My Block' })).toBeInTheDocument();
    expect(customPrograms).toHaveBeenCalledTimes(1);
  });

  it('still offers the catalog programs, and logs, when they cannot be read, then tries again', async () => {
    customPrograms.mockRejectedValueOnce(new Error('down'));
    customPrograms.mockResolvedValue([{ id: CUSTOM_ID, name: 'My Block' }]);
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole('button', { name: 'Change program' }));
    await waitFor(() => expect(logClientError).toHaveBeenCalledWith('fetchCustomPrograms', expect.any(Error)));
    expect(screen.getByRole('radio', { name: 'Reverse Pyramid Training (Lyle/Eric Helms)' })).toBeEnabled();
    // A value the success path can't show: the custom program is missing.
    expect(screen.queryByRole('radio', { name: 'My Block' })).not.toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('Your custom programs couldn’t be loaded');

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('radio', { name: 'My Block' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('tries again after a failure when the step is opened again', async () => {
    customPrograms.mockRejectedValueOnce(new Error('down'));
    customPrograms.mockResolvedValue([{ id: CUSTOM_ID, name: 'My Block' }]);
    const user = userEvent.setup();
    renderForm();
    await user.click(screen.getByRole('button', { name: 'Change program' }));
    await screen.findByRole('alert');

    await user.click(screen.getByRole('button', { name: 'Back to review' }));
    await user.click(screen.getByRole('button', { name: 'Change program' }));

    expect(await screen.findByRole('radio', { name: 'My Block' })).toBeInTheDocument();
  });

  it('reads them at once to name an active custom program the page could not', async () => {
    customPrograms.mockResolvedValue([{ id: CUSTOM_ID, name: 'My Block' }]);
    const user = userEvent.setup();
    start.mockResolvedValue({ activeProgram: CUSTOM_ID, dashboard: { macrocycleNum: 3 } });
    const props = renderForm({ fromProgram: CUSTOM_ID, endingMacrocycleNum: null });
    expect(screen.queryByText(new RegExp(CUSTOM_ID))).not.toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: 'Start My Block macrocycle' }));

    await waitFor(() => expect(props.onStarted).toHaveBeenCalledWith(expect.anything(), SAME, 'My Block'));
  });
});

describe('NextMacrocycleForm (#2317)', () => {
  it('opens on a review of the program, the maxes and the dates, and starts in one click', async () => {
    const user = userEvent.setup();
    const props = renderForm();

    const review = screen.getByRole('region', { name: 'Next macrocycle' });
    expect(await within(review).findByText(/Squat: 315 lbs/)).toBeInTheDocument();
    // A changed max says where the new figure came from.
    expect(within(review).getByText(/\(now 300 lbs; recalculated from your sets in Macrocycle 2\)/)).toBeInTheDocument();
    expect(within(review).getByText(/Mon \/ Wed \/ Fri/)).toBeInTheDocument();
    expect(within(review).getByText(/with 5 of 12 workouts logged/)).toBeInTheDocument();
    expect(preview).toHaveBeenCalledWith('5-3-1', '5-3-1');

    await user.click(screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' }));

    // The start itself stores the recalculated maxes, so nothing unchanged is sent.
    expect(start).toHaveBeenCalledWith({
      fromProgram: '5-3-1',
      program: '5-3-1',
      macrocycleDate: localToday(),
      expectedMacrocycleNum: 2,
    });
    await waitFor(() => expect(props.onStarted).toHaveBeenCalledWith(STARTED, SAME, '5-3-1'));
  });

  it('sends only the maxes the lifter changed', async () => {
    const user = userEvent.setup();
    renderForm();
    await screen.findByText(/Squat: 315 lbs/);

    await user.click(screen.getByRole('button', { name: 'Change training maxes' }));
    const squat = screen.getByLabelText('Squat');
    await user.clear(squat);
    await user.type(squat, '320');
    await user.click(screen.getByRole('button', { name: 'Back to review' }));

    expect(screen.getByText(/Squat: 320 lbs/)).toBeInTheDocument();
    expect(screen.getByText(/\(now 300 lbs; your change\)/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' }));
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ trainingMaxes: [{ lift: 'squat', weight: 320, unit: 'lbs' }] }),
    );
  });

  it('says where each suggested max comes from', async () => {
    const user = userEvent.setup();
    renderForm();
    await screen.findByText(/Squat: 315 lbs/);

    await user.click(screen.getByRole('button', { name: 'Change program' }));
    await user.click(screen.getByRole('radio', { name: 'Reverse Pyramid Training (Lyle/Eric Helms)' }));
    await user.click(screen.getByRole('button', { name: 'Back to review' }));
    await user.click(screen.getByRole('button', { name: 'Change training maxes' }));

    expect(await screen.findByLabelText('Bench Press')).toHaveAccessibleDescription(
      'Recalculated from your sets in 5-3-1 Macrocycle 2',
    );
    expect(screen.getByLabelText('Barbell Row')).toHaveAccessibleDescription(/^Your max here, set /);
    expect(screen.getByLabelText('Chin-up')).toHaveAccessibleDescription('No training max yet: enter one');
  });

  it('refuses to start while a max is not a positive number', async () => {
    const user = userEvent.setup();
    renderForm();
    await screen.findByText(/Squat: 315 lbs/);

    await user.click(screen.getByRole('button', { name: 'Change training maxes' }));
    const squat = screen.getByLabelText('Squat');
    await user.clear(squat);
    await user.type(squat, 'three hundred');
    expect(squat).toHaveAccessibleDescription('Enter a positive number');
    // Announced as it appears, as the Length step's error is (#2836).
    expect(screen.getByText('Enter a positive number')).toHaveAttribute('aria-live', 'polite');
    await user.click(screen.getByRole('button', { name: 'Back to review' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Fix the training max for Squat before you start.');
    // The review shows the entry to fix, not "no max yet" (#2834); a lift typed validly is unchanged.
    expect(screen.getByText(/^Squat:/).closest('li')).toHaveTextContent(
      'Squat: “three hundred” isn’t a positive number to start from',
    );
    expect(screen.getByText(/^Bench Press:/).closest('li')).toHaveTextContent('Bench Press: 200 lbs');
    expect(screen.queryByText(/no max yet/)).not.toBeInTheDocument();
    // The review mounts afresh after each step, so the button is looked up each time.
    const startButton = () => screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' });
    // Tab still reaches Start, which says it is unavailable and why (#2759, #2833).
    for (let i = 0; i < 20 && document.activeElement !== startButton(); i++) await user.tab();
    expect(startButton()).toHaveFocus();
    expect(startButton()).toHaveAttribute('aria-disabled', 'true');
    expect(startButton()).toHaveAccessibleDescription('Fix the training max for Squat before you start.');
    // Pressing it starts nothing.
    await user.keyboard('{Enter}');
    await user.click(startButton());
    expect(start).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Change training maxes' }));
    await user.clear(screen.getByLabelText('Squat'));
    await user.type(screen.getByLabelText('Squat'), '315');
    expect(screen.queryByText('Enter a positive number')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to review' }));
    expect(startButton()).not.toHaveAttribute('aria-disabled');
    expect(startButton()).not.toHaveAccessibleDescription();
  });

  // #2834: "no max yet" is kept for a lift with no max and nothing typed.
  it('says "no max yet" for a lift with no max and nothing typed', async () => {
    preview.mockResolvedValue(RPT);
    renderForm({ fromProgram: 'rpt', endingMacrocycleNum: null });
    expect(await screen.findByText(/^Chin-up:/)).toHaveTextContent('Chin-up: no max yet');
  });

  it('previews another program, confirms the switch, and sends every max it starts from', async () => {
    const user = userEvent.setup();
    const props = renderForm();
    await screen.findByText(/Squat: 315 lbs/);

    await user.click(screen.getByRole('button', { name: 'Change program' }));
    await user.click(screen.getByRole('radio', { name: 'Reverse Pyramid Training (Lyle/Eric Helms)' }));
    // The step previews the catalog entry, whose name is longer than the choice's.
    expect(screen.getByText(/^Details of Reverse Pyramid Training/)).toBeInTheDocument();
    // A change of program reads its maxes after a short pause, so arrowing through the list
    // reads only the program the lifter stops on.
    await waitFor(() => expect(preview).toHaveBeenLastCalledWith('rpt', '5-3-1'));
    await user.click(screen.getByRole('button', { name: 'Back to review' }));

    expect(await screen.findByText(/Barbell Row: 150 lbs/)).toBeInTheDocument();
    expect(screen.getByText(/instead of 5-3-1/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Start Reverse Pyramid Training (Lyle/Eric Helms) macrocycle' }));
    expect(start).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Switch to Reverse Pyramid Training (Lyle/Eric Helms)?' })).toHaveFocus();
    expect(screen.getByText(/This ends Macrocycle 2 of 5-3-1/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Switch and start Reverse Pyramid Training (Lyle/Eric Helms)' }));
    expect(start).toHaveBeenCalledWith({
      fromProgram: '5-3-1',
      program: 'rpt',
      macrocycleDate: localToday(),
      expectedMacrocycleNum: 2,
      trainingMaxes: [
        { lift: 'bench-press', weight: 200, unit: 'lbs' },
        { lift: 'barbell-row', weight: 150, unit: 'lbs' },
      ],
    });
    await waitFor(() => expect(props.onStarted).toHaveBeenCalled());
  });

  it("says when the chosen program's own macrocycle ends too, and names it in the request", async () => {
    preview.mockImplementation(async (program: string) =>
      program === 'rpt' ? { ...RPT, alsoEnding: { program: 'rpt', macrocycleNum: 4 } } : SAME,
    );
    const user = userEvent.setup();
    renderForm();
    await screen.findByText(/Squat: 315 lbs/);

    await user.click(screen.getByRole('button', { name: 'Change program' }));
    await user.click(screen.getByRole('radio', { name: 'Reverse Pyramid Training (Lyle/Eric Helms)' }));
    await user.click(screen.getByRole('button', { name: 'Back to review' }));
    await screen.findByText(/Barbell Row: 150 lbs/);
    await user.click(screen.getByRole('button', { name: 'Start Reverse Pyramid Training (Lyle/Eric Helms) macrocycle' }));

    expect(screen.getByText(/still has Macrocycle 4 in progress/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Switch and start Reverse Pyramid Training (Lyle/Eric Helms)' }));
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ program: 'rpt', expectedMacrocycleNum: 2, expectedTargetMacrocycleNum: 4 }),
    );
  });

  it('starts on the date the lifter picks', async () => {
    const user = userEvent.setup();
    renderForm();
    await screen.findByText(/Squat: 315 lbs/);

    await user.click(screen.getByRole('button', { name: 'Change start date and training days' }));
    const date = screen.getByLabelText('Start date');
    await user.clear(date);
    await user.type(date, '2026-12-21');
    await user.click(screen.getByRole('button', { name: 'Back to review' }));

    expect(screen.getByRole('button', { name: 'Change start date and training days' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' }));
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ macrocycleDate: '2026-12-21' }));
  });

  it('moves focus to a step when it opens and back to its Change button after', async () => {
    const user = userEvent.setup();
    renderForm();
    await screen.findByText(/Squat: 315 lbs/);

    await user.click(screen.getByRole('button', { name: 'Change training maxes' }));
    expect(screen.getByRole('heading', { name: 'Training maxes for 5-3-1' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Back to review' }));
    expect(screen.getByRole('button', { name: 'Change training maxes' })).toHaveFocus();
  });

  it('hands a stale page to onNotCurrent without logging an error', async () => {
    start.mockRejectedValue(new ApiClientError('not current', 409, 'macrocycle-not-current'));
    const user = userEvent.setup();
    const props = renderForm();
    await screen.findByText(/Squat: 315 lbs/);

    await user.click(screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' }));

    await waitFor(() => expect(props.onNotCurrent).toHaveBeenCalled());
    expect(logClientError).not.toHaveBeenCalled();
    expect(props.onStarted).not.toHaveBeenCalled();
  });

  it('logs a failed start and says so', async () => {
    start.mockRejectedValue(new Error('boom'));
    const user = userEvent.setup();
    const props = renderForm();
    await screen.findByText(/Squat: 315 lbs/);

    await user.click(screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/start the next macrocycle|boom/);
    expect(logClientError).toHaveBeenCalledWith('startNextMacrocycle', expect.any(Error), {
      program: '5-3-1',
      fromProgram: '5-3-1',
    });
    expect(props.onStarted).not.toHaveBeenCalled();
  });

  it('says when the maxes cannot be loaded, retries, and still lets the lifter start', async () => {
    preview.mockRejectedValueOnce(new Error('down'));
    const user = userEvent.setup();
    renderForm();

    expect(await screen.findByRole('alert')).toHaveTextContent('Your training maxes couldn’t be loaded');
    expect(logClientError).toHaveBeenCalledWith('getNextMacrocycle', expect.any(Error), { program: '5-3-1' });
    expect(screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' })).not.toHaveAttribute(
      'aria-disabled',
    );

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    // The retry's data, which the failed attempt's fallback could not have shown.
    expect(await screen.findByText(/Squat: 315 lbs/)).toBeInTheDocument();
  });

  it('on the start page, with nothing ending, starts the active program', async () => {
    preview.mockResolvedValue({ ...SAME, ending: null });
    const user = userEvent.setup();
    renderForm({ endingMacrocycleNum: null, progress: undefined, heading: { text: 'Start your next macrocycle', level: 'h1' } });

    expect(screen.getByRole('heading', { level: 1, name: 'Start your next macrocycle' })).toBeInTheDocument();
    await screen.findByText(/Squat: 315 lbs/);
    expect(screen.queryByText(/This ends Macrocycle/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Start 5-3-1 macrocycle' }));
    expect(start).toHaveBeenCalledWith({ fromProgram: '5-3-1', program: '5-3-1', macrocycleDate: localToday() });
  });

  it('sends a max another program suggests on the same program, since the start would not store it', async () => {
    preview.mockResolvedValue({
      ...SAME,
      maxes: [
        SAME.maxes[0],
        {
          ...SAME.maxes[1],
          // Newer in Reverse Pyramid Training than 5-3-1's own 200.
          suggested: { weight: 220, source: { kind: 'stored', program: 'rpt', date: '2026-11-01' } },
        },
      ],
    });
    const user = userEvent.setup();
    renderForm();
    await screen.findByText(/Bench Press: 220 lbs/);

    await user.click(screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' }));

    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ trainingMaxes: [{ lift: 'bench-press', weight: 220, unit: 'lbs' }] }),
    );
  });

  it('still sends a typed max when reloading the maxes fails', async () => {
    const user = userEvent.setup();
    renderForm();
    await screen.findByText(/Squat: 315 lbs/);
    await user.click(screen.getByRole('button', { name: 'Change training maxes' }));
    const bench = screen.getByLabelText('Bench Press');
    await user.clear(bench);
    await user.type(bench, '210');
    await user.click(screen.getByRole('button', { name: 'Back to review' }));
    // Trying another program and coming back reads 5-3-1's maxes again, and that read fails:
    // no preview is left to build the request from.
    await user.click(screen.getByRole('button', { name: 'Change program' }));
    await user.click(screen.getByRole('radio', { name: 'Reverse Pyramid Training (Lyle/Eric Helms)' }));
    await waitFor(() => expect(preview).toHaveBeenLastCalledWith('rpt', '5-3-1'));
    preview.mockRejectedValueOnce(new Error('down'));
    await user.click(screen.getByRole('radio', { name: /\(your active program\)$/ }));
    await user.click(screen.getByRole('button', { name: 'Back to review' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Starting still uses them');

    await user.click(screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' }));

    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ trainingMaxes: [{ lift: 'bench-press', weight: 210, unit: 'lbs' }] }),
    );
  });

  it('keeps a switch from starting until its maxes have loaded', async () => {
    preview.mockImplementation((program: string) =>
      program === 'rpt' ? Promise.reject(new Error('down')) : Promise.resolve(SAME),
    );
    const user = userEvent.setup();
    renderForm();
    await screen.findByText(/Squat: 315 lbs/);
    await user.click(screen.getByRole('button', { name: 'Change program' }));
    await user.click(screen.getByRole('radio', { name: 'Reverse Pyramid Training (Lyle/Eric Helms)' }));
    await user.click(screen.getByRole('button', { name: 'Back to review' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Load them to start this program');
    const startButton = screen.getByRole('button', { name: 'Start Reverse Pyramid Training (Lyle/Eric Helms) macrocycle' });
    expect(startButton).toHaveAttribute('aria-disabled', 'true');
    await user.click(startButton);
    expect(screen.queryByRole('heading', { name: /^Switch to / })).not.toBeInTheDocument();
    expect(start).not.toHaveBeenCalled();
  });

  it("on a switch, keeps the form when the chosen program's own macrocycle moved on", async () => {
    start.mockRejectedValue(new ApiClientError('not current', 409, 'macrocycle-not-current'));
    const user = userEvent.setup();
    const props = renderForm();
    await screen.findByText(/Squat: 315 lbs/);
    await user.click(screen.getByRole('button', { name: 'Change program' }));
    await user.click(screen.getByRole('radio', { name: 'Reverse Pyramid Training (Lyle/Eric Helms)' }));
    await user.click(screen.getByRole('button', { name: 'Back to review' }));
    await screen.findByText(/Barbell Row: 150 lbs/);
    await user.click(screen.getByRole('button', { name: 'Start Reverse Pyramid Training (Lyle/Eric Helms) macrocycle' }));
    await user.click(screen.getByRole('button', { name: 'Switch and start Reverse Pyramid Training (Lyle/Eric Helms)' }));

    // 5-3-1 still ends Macrocycle 2, so the refusal was about Reverse Pyramid Training.
    expect(await screen.findByText(/^Reverse Pyramid Training .* started or ended a macrocycle/)).toBeInTheDocument();
    expect(props.onNotCurrent).not.toHaveBeenCalled();
    expect(preview).toHaveBeenCalledWith('5-3-1', '5-3-1');
  });

  it("on a switch, hands the page to onNotCurrent when this program's macrocycle moved on", async () => {
    start.mockRejectedValue(new ApiClientError('not current', 409, 'macrocycle-not-current'));
    const user = userEvent.setup();
    const props = renderForm();
    await screen.findByText(/Squat: 315 lbs/);
    await user.click(screen.getByRole('button', { name: 'Change program' }));
    await user.click(screen.getByRole('radio', { name: 'Reverse Pyramid Training (Lyle/Eric Helms)' }));
    await user.click(screen.getByRole('button', { name: 'Back to review' }));
    await screen.findByText(/Barbell Row: 150 lbs/);
    preview.mockResolvedValue({ ...SAME, ending: { program: '5-3-1', macrocycleNum: 3 } });
    await user.click(screen.getByRole('button', { name: 'Start Reverse Pyramid Training (Lyle/Eric Helms) macrocycle' }));
    await user.click(screen.getByRole('button', { name: 'Switch and start Reverse Pyramid Training (Lyle/Eric Helms)' }));

    await waitFor(() => expect(props.onNotCurrent).toHaveBeenCalled());
  });
});

// spec: rule-323
describe('NextMacrocycleForm, logged workouts on or after a past start date (#2807)', () => {
  // Macrocycle 2's workouts were logged on these days, one each.
  const LOGGED = ['2026-12-01', '2026-12-10', '2026-12-15'];
  const TWO =
    '2 workouts of Macrocycle 2 are on or after this date. They stay in Macrocycle 2 unless you move them: after you start, open a workout with nothing logged and choose “Use a workout you already logged”.';

  async function openDates(user: ReturnType<typeof userEvent.setup>) {
    await screen.findByText(/Squat: 315 lbs/);
    await user.click(screen.getByRole('button', { name: 'Change start date and training days' }));
    return screen.getByLabelText('Start date');
  }

  const datesRow = () => screen.getByText('Start date and training days').parentElement as HTMLElement;

  it('counts the workouts on and after the date, not those before, and follows the date', async () => {
    const user = userEvent.setup();
    renderForm({ loggedDates: LOGGED });
    const date = await openDates(user);

    // On the second workout's day: it and the one after count, the one before doesn't.
    fireEvent.change(date, { target: { value: '2026-12-10' } });
    expect(screen.getByText(TWO)).toBeInTheDocument();

    fireEvent.change(date, { target: { value: '2026-12-15' } });
    expect(
      screen.getByText(
        '1 workout of Macrocycle 2 is on or after this date. It stays in Macrocycle 2 unless you move it: after you start, open a workout with nothing logged and choose “Use a workout you already logged”.',
      ),
    ).toBeInTheDocument();

    // After the last logged workout, nothing overlaps.
    fireEvent.change(date, { target: { value: '2026-12-16' } });
    expect(screen.queryByText(/on or after this date/)).not.toBeInTheDocument();
  });

  it('is the date field’s description, in a polite live region, and is shown on Review too', async () => {
    const user = userEvent.setup();
    renderForm({ loggedDates: LOGGED });
    const date = await openDates(user);
    fireEvent.change(date, { target: { value: '2026-12-10' } });

    expect(screen.getByText(TWO)).toHaveAttribute('aria-live', 'polite');
    expect(date).toHaveAccessibleDescription(expect.stringContaining(TWO));

    await user.click(screen.getByRole('button', { name: 'Back to review' }));
    expect(datesRow()).toHaveTextContent(TWO);
  });

  it('does not block starting', async () => {
    const user = userEvent.setup();
    const props = renderForm({ loggedDates: LOGGED });
    const date = await openDates(user);
    fireEvent.change(date, { target: { value: '2026-12-01' } });
    expect(screen.getByText(/^3 workouts of Macrocycle 2 are on or after this date/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to review' }));

    const startButton = screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' });
    expect(startButton).not.toHaveAttribute('aria-disabled');
    await user.click(startButton);

    expect(start).toHaveBeenCalledWith(expect.objectContaining({ macrocycleDate: '2026-12-01' }));
    await waitFor(() => expect(props.onStarted).toHaveBeenCalled());
  });

  it('says nothing when the page passes no logged days', async () => {
    const user = userEvent.setup();
    renderForm();
    const date = await openDates(user);
    fireEvent.change(date, { target: { value: '2026-12-01' } });
    expect(screen.queryByText(/on or after this date/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to review' }));
    expect(datesRow()).not.toHaveTextContent(/on or after this date/);
  });

  it('says nothing on the start page, where no macrocycle ends', async () => {
    const user = userEvent.setup();
    renderForm({ endingMacrocycleNum: null, progress: undefined, loggedDates: LOGGED });
    await screen.findByText(/Squat: 315 lbs/);
    await user.click(screen.getByRole('button', { name: 'Change start date and training days' }));
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-12-01' } });
    expect(screen.queryByText(/on or after this date/)).not.toBeInTheDocument();
  });
});
