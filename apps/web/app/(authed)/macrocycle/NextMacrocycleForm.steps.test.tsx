import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EQUIPMENT_TIMEOUT_MS } from '@/lib/equipment-timeout';
import type {
  CreateFocusBlockRequest,
  FocusBlockResponse,
  LiftingProgramSpecResponse,
  NextMacrocycleResponse,
  PhaseStretchResponse,
  StrengthGoalResponse,
} from '@lifting-logbook/types';
import { prefilledFocusBlock } from '@lifting-logbook/view-models';
import {
  createFocusBlock,
  createPhaseStretch,
  deleteStrengthGoal,
  fetchEquipment,
  fetchFocusBlocks,
  fetchLatestBodyWeight,
  fetchPhaseStretches,
  fetchProgramSpec,
  fetchStrengthGoals,
  getNextMacrocycle,
  startNextMacrocycle,
  upsertStrengthGoal,
} from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { formatDay } from '@/lib/formatSchedule';
import NextMacrocycleForm from './NextMacrocycleForm';

// The training phase, focus blocks and strength goals steps (#2318).

const TODAY = '2026-12-14';
const LATER = '2026-12-21';

jest.mock('@/lib/calendarDay', () => ({
  ...jest.requireActual('@/lib/calendarDay'),
  localToday: () => '2026-12-14',
}));
jest.mock('@/lib/client-api', () => ({
  createFocusBlock: jest.fn(),
  createPhaseStretch: jest.fn(),
  deleteStrengthGoal: jest.fn(),
  fetchCustomPrograms: jest.fn().mockResolvedValue([]),
  fetchEquipment: jest.fn(),
  fetchFocusBlocks: jest.fn(),
  fetchLatestBodyWeight: jest.fn(),
  fetchPhaseStretches: jest.fn(),
  fetchProgramSpec: jest.fn(),
  fetchStrengthGoals: jest.fn(),
  getNextMacrocycle: jest.fn(),
  startNextMacrocycle: jest.fn(),
  upsertStrengthGoal: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
jest.mock('@/app/(authed)/settings/schedule/actions', () => ({
  saveSchedule: jest.fn(),
  redateMacrocycle: jest.fn(),
}));
jest.mock('@/app/(authed)/settings/strength-goals/actions', () => ({
  saveStrengthGoal: jest.fn(),
  removeStrengthGoal: jest.fn(),
  saveBodyWeight: jest.fn(),
}));
jest.mock('@/components/ProgramDetails', () => ({
  __esModule: true,
  default: ({ program }: { program: { name: string } }) => <p>Details of {program.name}</p>,
}));

const mocks = {
  preview: jest.mocked(getNextMacrocycle),
  phases: jest.mocked(fetchPhaseStretches),
  beginPhase: jest.mocked(createPhaseStretch),
  blocks: jest.mocked(fetchFocusBlocks),
  addBlock: jest.mocked(createFocusBlock),
  equipment: jest.mocked(fetchEquipment),
  spec: jest.mocked(fetchProgramSpec),
  goals: jest.mocked(fetchStrengthGoals),
  bodyWeight: jest.mocked(fetchLatestBodyWeight),
  saveGoal: jest.mocked(upsertStrengthGoal),
  removeGoal: jest.mocked(deleteStrengthGoal),
  log: jest.mocked(logClientError),
  start: jest.mocked(startNextMacrocycle),
};

const maxOf = (program: string, weight: number): NextMacrocycleResponse => ({
  program,
  ending: { program: '5-3-1', macrocycleNum: 2 },
  alsoEnding: null,
  maxes: [
    {
      lift: 'squat',
      name: 'Squat',
      stored: weight,
      suggested: { weight, source: { kind: 'stored', program, date: '2026-09-01' } },
      unit: 'lbs',
    },
  ],
});

const stretch = (id: string, phase: string, startDate: string, endDate: string | null) =>
  ({ id, setting: 'training', phase, startDate, endDate, createdAt: '2026-01-01T00:00:00.000Z' }) as PhaseStretchResponse;

const HYPERTROPHY = stretch('p1', 'hypertrophy', '2026-11-02', '2026-12-20');
const STRENGTH = stretch('p2', 'strength', '2026-12-21', null);

function block(id: string, area: 'Quads' | 'Calves' | 'Chest', rangeStart: string, rangeEnd: string): FocusBlockResponse {
  return {
    ...prefilledFocusBlock(area, rangeStart, TODAY),
    id,
    series: id,
    deload: 'none',
    priority: 1,
    version: 1,
    status: 'active',
    rangeStart,
    rangeEnd,
  } as FocusBlockResponse;
}

/** A new block as the wizard saves it unless the lifter picks another length: a quarter (#2672). */
function quarterly(request: CreateFocusBlockRequest): CreateFocusBlockRequest {
  return { ...request, period: 'quarterly' };
}

// Two weeks of Monday, Wednesday, Friday: from Monday Dec 14 the last workout is Friday Dec 25.
const SPEC = [1, 2].flatMap((week) =>
  [0, 2, 4].map((offset) => ({ week, offset, lift: 'Squat', order: 1 }) as unknown as LiftingProgramSpecResponse),
);
const CUSTOM = '0b9f6a4e-3c1d-4f7a-9e2b-1a2b3c4d5e6f';

const GOAL: StrengthGoalResponse = {
  lift: 'squat',
  goalType: 'absolute',
  target: 405,
  unit: 'lbs',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function renderForm(overrides: Partial<React.ComponentProps<typeof NextMacrocycleForm>> = {}) {
  render(
    <NextMacrocycleForm
      fromProgram={CUSTOM}
      endingMacrocycleNum={2}
      programs={[
        { id: CUSTOM, name: 'My Block' },
        { id: 'rpt', name: 'Reverse Pyramid Training (Lyle/Eric Helms)' },
      ]}
      schedule={null}
      unit="lbs"
      heading={{ text: 'Next macrocycle', level: 'h2' }}
      onStarted={jest.fn()}
      onNotCurrent={jest.fn()}
      {...overrides}
    />,
  );
}

/** A Review row's value, by its label. */
const row = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling as HTMLElement;
const startButton = () => screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' });
const back = () => screen.getByRole('button', { name: 'Back to review' });

async function openStep(user: ReturnType<typeof userEvent.setup>, what: string) {
  await user.click(screen.getByRole('button', { name: `Change ${what}` }));
}

async function changeStartDate(user: ReturnType<typeof userEvent.setup>, date: string) {
  await openStep(user, 'start date and training days');
  const field = screen.getByLabelText('Start date');
  await user.clear(field);
  await user.type(field, date);
  await user.click(back());
}

beforeEach(() => {
  jest.clearAllMocks();
  mocks.preview.mockImplementation((program: string) => Promise.resolve(maxOf(program, program === 'rpt' ? 250 : 315)));
  mocks.phases.mockResolvedValue([HYPERTROPHY, STRENGTH]);
  mocks.blocks.mockResolvedValue([]);
  mocks.equipment.mockResolvedValue({ equipment: null });
  mocks.spec.mockResolvedValue(SPEC);
  mocks.goals.mockResolvedValue([GOAL]);
  mocks.bodyWeight.mockResolvedValue(null);
});

/** A promise and the function that settles it, for an answer that comes late. */
function late<T>(): { answer: Promise<T>; arrive: (value: T) => void } {
  let arrive!: (value: T) => void;
  const answer = new Promise<T>((resolve) => {
    arrive = resolve;
  });
  return { answer, arrive };
}

// #2759 review: a cleared start date disables Start too, and says so, on screen and on the button.
it('refuses to start without a start date, and says why', async () => {
  const user = userEvent.setup();
  renderForm();
  await waitFor(() => expect(row('Focus blocks')).toHaveTextContent('None during this macrocycle'));
  await openStep(user, 'start date and training days');
  await user.clear(screen.getByLabelText('Start date'));
  await user.click(back());

  expect(screen.getByRole('alert')).toHaveTextContent('Choose a start date before you start.');
  expect(startButton()).toHaveAttribute('aria-disabled', 'true');
  expect(startButton()).toHaveAccessibleDescription('Choose a start date before you start.');
  // The review's row says the date is missing, not a bare "…" (#2836).
  expect(row('Start date and training days')).toHaveTextContent(/^No start date chosen · /);
  // Rows that depend on the date say so, instead of "…" that never resolves.
  expect(row('Training phase')).toHaveTextContent('Shown once you choose a start date');
  expect(row('Focus blocks')).toHaveTextContent('Shown once you choose a start date');

  await changeStartDate(user, '2027-01-04');
  expect(row('Start date and training days')).not.toHaveTextContent('No start date chosen');
  await waitFor(() => expect(row('Focus blocks')).toHaveTextContent('None during this macrocycle'));
  expect(row('Training phase')).not.toHaveTextContent('Shown once you choose a start date');
  expect(startButton()).not.toHaveAttribute('aria-disabled');
  expect(startButton()).not.toHaveAccessibleDescription();
});

// #2836: a cleared start date is flagged in its own step, and announced as it appears.
it('says in the Start date step that a cleared date is needed', async () => {
  const user = userEvent.setup();
  renderForm();
  await waitFor(() => expect(row('Focus blocks')).toHaveTextContent('None during this macrocycle'));
  await openStep(user, 'start date and training days');
  const field = screen.getByLabelText('Start date');
  expect(field).not.toHaveAttribute('aria-invalid');
  expect(field).toHaveAccessibleDescription(/^Today unless you change it\./);

  await user.clear(field);
  expect(field).toHaveAttribute('aria-invalid', 'true');
  const needed = 'Choose a start date. The macrocycle’s workouts are dated from it.';
  expect(field).toHaveAccessibleDescription(needed);
  expect(screen.getByText(needed)).toHaveAttribute('aria-live', 'polite');

  await user.type(field, '2027-01-04');
  expect(field).not.toHaveAttribute('aria-invalid');
  expect(screen.queryByText(needed)).not.toBeInTheDocument();
});

it('survives a half-typed start date when the lifter has training days', async () => {
  const user = userEvent.setup();
  renderForm({ schedule: { type: 'fixed', days: [0, 2, 4] } });
  await waitFor(() => expect(row('Focus blocks')).toHaveTextContent('None during this macrocycle'));
  await openStep(user, 'start date and training days');

  // What a browser's date field reports while "2027" is being typed.
  fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '0002-12-21' } });
  await user.click(back());
  expect(row('Focus blocks')).toHaveTextContent('…');

  await openStep(user, 'start date and training days');
  fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2027-12-21' } });
  await user.click(back());
  expect(row('Focus blocks')).toHaveTextContent('None during this macrocycle');
});

describe('the message for a screen reader once Review has loaded (#2449)', () => {
  const ALL = 'Training maxes, training phase, focus blocks and strength goals loaded.';

  it('says so once, when the last read arrives', async () => {
    const maxes = late<NextMacrocycleResponse>();
    const blocks = late<FocusBlockResponse[]>();
    const goals = late<StrengthGoalResponse[]>();
    mocks.preview.mockReturnValue(maxes.answer);
    mocks.blocks.mockReturnValue(blocks.answer);
    mocks.goals.mockReturnValue(goals.answer);
    renderForm();
    await waitFor(() => expect(row('Training phase')).toHaveTextContent('Hypertrophy'));

    // In the page before there is anything to say, so a screen reader hears it change.
    const status = screen.getByRole('status');
    expect(status).toBeEmptyDOMElement();
    await act(async () => goals.arrive([GOAL]));
    await act(async () => blocks.arrive([]));
    expect(status).toBeEmptyDOMElement();
    await act(async () => maxes.arrive(maxOf(CUSTOM, 315)));

    expect(screen.getAllByRole('status')).toEqual([status]);
    expect(status).toHaveTextContent(ALL);
    expect(status).toHaveClass('srOnly');
  });

  it('names only what loaded, then everything once a retry works', async () => {
    mocks.goals.mockRejectedValueOnce(new Error('down'));
    const user = userEvent.setup();
    renderForm();
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Training maxes, training phase and focus blocks loaded.'),
    );

    await user.click(screen.getByRole('button', { name: 'Try again to load Your strength goals' }));

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(ALL));
  });

  it('isn’t repeated on coming back from a step that changed nothing', async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(ALL));

    await openStep(user, 'training phase');
    await user.click(back());

    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });
});

describe('the training phase step (#2318)', () => {
  it('shows the phase on the start date, and the other one once the date moves', async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(row('Training phase')).toHaveTextContent('Hypertrophy, since Mon, Nov 2'));

    await changeStartDate(user, LATER);

    expect(row('Training phase')).toHaveTextContent('Strength, since Mon, Dec 21');
    expect(mocks.phases).toHaveBeenCalledTimes(1);
  });

  it('says so when no phase holds the start date, whatever the diet phase is', async () => {
    mocks.phases.mockResolvedValue([{ ...stretch('d1', 'cut', '2026-11-02', null), setting: 'diet' } as PhaseStretchResponse]);
    renderForm();
    await waitFor(() => expect(row('Training phase')).toHaveTextContent('None set'));
  });

  it('begins a phase on the start date, says what it ended, and updates Review', async () => {
    const open = stretch('p1', 'hypertrophy', '2026-11-02', null);
    const created = stretch('p3', 'peaking', LATER, null);
    mocks.phases.mockResolvedValueOnce([open]).mockResolvedValue([{ ...open, endDate: '2026-12-20' }, created]);
    mocks.beginPhase.mockResolvedValue({ ok: true, data: created });
    const user = userEvent.setup();
    renderForm();
    await changeStartDate(user, LATER);
    await openStep(user, 'training phase');

    const pick = await screen.findByLabelText('Begin a training phase on Mon, Dec 21');
    // The phase already running isn't offered again.
    expect(within(pick).queryByRole('option', { name: 'Hypertrophy' })).not.toBeInTheDocument();
    await user.selectOptions(pick, 'Peaking');
    expect(screen.getByRole('button', { name: 'Back without saving' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Begin phase' }));

    expect(await screen.findByText('Saved. Peaking begins Mon, Dec 21. Hypertrophy now ends Sun, Dec 20.')).toBeInTheDocument();
    expect(mocks.beginPhase).toHaveBeenCalledWith({
      setting: 'training',
      phase: 'peaking',
      startDate: LATER,
      endDate: null,
    });
    await user.click(back());
    expect(row('Training phase')).toHaveTextContent('Peaking, since Mon, Dec 21');
  });

  it('still shows a saved phase, and the one it ended, when the list can’t be read again', async () => {
    const created = stretch('p3', 'peaking', TODAY, null);
    mocks.phases
      .mockResolvedValueOnce([stretch('p1', 'hypertrophy', '2026-11-02', null)])
      .mockRejectedValue(new Error('down'));
    mocks.beginPhase.mockResolvedValue({ ok: true, data: created });
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'training phase');
    await user.selectOptions(await screen.findByLabelText(/^Begin a training phase on/), 'Peaking');
    await user.click(screen.getByRole('button', { name: 'Begin phase' }));

    expect(await screen.findByText(/Peaking begins Mon, Dec 14\. Hypertrophy now ends Sun, Dec 13\./)).toBeInTheDocument();
    expect(mocks.log).toHaveBeenCalledWith('fetchPhaseStretches', expect.any(Error), { setting: 'training' });
    await user.click(back());
    expect(row('Training phase')).toHaveTextContent('Peaking, since Mon, Dec 14');
  });

  it('reports a phase that was stored although its answer was lost', async () => {
    const open = stretch('p1', 'hypertrophy', '2026-11-02', null);
    mocks.phases
      .mockResolvedValueOnce([open])
      .mockResolvedValue([{ ...open, endDate: '2026-12-13' }, stretch('p3', 'peaking', TODAY, null)]);
    mocks.beginPhase.mockRejectedValue(new Error('lost'));
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'training phase');
    await user.selectOptions(await screen.findByLabelText(/^Begin a training phase on/), 'Peaking');
    await user.click(screen.getByRole('button', { name: 'Begin phase' }));

    expect(await screen.findByText(/Peaking begins Mon, Dec 14\. Hypertrophy now ends Sun, Dec 13\./)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mocks.log).toHaveBeenCalledWith('createPhaseStretch', expect.any(Error), { setting: 'training' });
  });

  it('says a save isn’t confirmed when nothing answers, and finds it on the next press', async () => {
    const stored = stretch('p3', 'peaking', TODAY, null);
    mocks.phases.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('down')).mockResolvedValue([stored]);
    mocks.beginPhase
      .mockRejectedValueOnce(new Error('lost'))
      .mockResolvedValue({ ok: false, conflictMessage: 'This overlaps the peaking stretch' });
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'training phase');
    await user.selectOptions(await screen.findByLabelText(/^Begin a training phase on/), 'Peaking');
    await user.click(screen.getByRole('button', { name: 'Begin phase' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t confirm the training phase was saved.');

    await user.click(screen.getByRole('button', { name: 'Begin phase' }));
    expect(await screen.findByText('Saved. Peaking begins Mon, Dec 14.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('never says a training phase ended a diet phase', async () => {
    const diet = (endDate: string | null) => ({ ...stretch('d1', 'hypertrophy', '2026-11-01', endDate), setting: 'diet' as const, phase: 'cut' as const });
    const open = stretch('p1', 'hypertrophy', '2026-11-02', null);
    const peaking = stretch('p3', 'peaking', TODAY, null);
    mocks.phases
      .mockResolvedValueOnce([diet(null), open])
      .mockResolvedValue([diet('2026-12-31'), { ...open, endDate: '2026-12-13' }, peaking]);
    mocks.beginPhase.mockResolvedValue({ ok: true, data: peaking });
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'training phase');
    await user.selectOptions(await screen.findByLabelText(/^Begin a training phase on/), 'Peaking');
    await user.click(screen.getByRole('button', { name: 'Begin phase' }));
    expect(await screen.findByText('Saved. Peaking begins Mon, Dec 14. Hypertrophy now ends Sun, Dec 13.')).toBeInTheDocument();
  });

  it('drops the chosen phase once it has begun somewhere else', async () => {
    mocks.phases.mockResolvedValueOnce([]).mockResolvedValue([stretch('p3', 'peaking', TODAY, null)]);
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'training phase');
    await user.selectOptions(await screen.findByLabelText(/^Begin a training phase on/), 'Peaking');
    fireEvent.focus(window);
    expect(await screen.findByText('Peaking, since Mon, Dec 14')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Begin phase' })).toBeDisabled();
    expect(back()).toBeEnabled();
  });

  it('names a refused phase’s conflict from the list as stored now', async () => {
    mocks.phases.mockResolvedValueOnce([]).mockResolvedValue([HYPERTROPHY]);
    mocks.beginPhase.mockResolvedValue({ ok: false, conflictMessage: 'This overlaps the hypertrophy stretch' });
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'training phase');
    await user.selectOptions(await screen.findByLabelText(/^Begin a training phase on/), 'Peaking');
    await user.click(screen.getByRole('button', { name: 'Begin phase' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This overlaps Hypertrophy, since Mon, Nov 2, until Sun, Dec 20. Change its dates on Settings → Phases',
    );
  });

  it('holds Back while a phase is being saved', async () => {
    const save = late<Awaited<ReturnType<typeof createPhaseStretch>>>();
    mocks.beginPhase.mockReturnValue(save.answer);
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'training phase');
    await user.selectOptions(await screen.findByLabelText(/^Begin a training phase on/), 'Peaking');
    await user.click(screen.getByRole('button', { name: 'Begin phase' }));
    expect(screen.getByRole('button', { name: 'Back without saving' })).toBeDisabled();

    save.arrive({ ok: true, data: stretch('p3', 'peaking', TODAY, null) });
    await waitFor(() => expect(back()).toBeEnabled());
  });

  it('reads once for a return that fires both events', async () => {
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'training phase');
    await screen.findByLabelText(/^Begin a training phase on/);
    const reads = mocks.phases.mock.calls.length;
    await act(async () => {
      fireEvent(document, new Event('visibilitychange'));
      fireEvent.focus(window);
    });
    expect(mocks.phases).toHaveBeenCalledTimes(reads + 1);
  });

  it('shows the API’s reason when it refuses and the list can’t be read', async () => {
    mocks.phases.mockResolvedValueOnce([HYPERTROPHY, STRENGTH]).mockRejectedValue(new Error('down'));
    mocks.beginPhase.mockResolvedValue({
      ok: false,
      conflictMessage: 'This overlaps the strength stretch from 2026-12-21, which has no end date',
    });
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'training phase');
    await user.selectOptions(await screen.findByLabelText(/^Begin a training phase on/), 'Peaking');
    await user.click(screen.getByRole('button', { name: 'Begin phase' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This overlaps the strength stretch from 2026-12-21, which has no end date. Change its dates on Settings → Phases, then come back and press Begin phase again.',
    );
    // A new tab, so the start date and any typed maxes are still here afterwards.
    expect(screen.getByRole('link', { name: 'Settings → Phases' })).toHaveAttribute('target', '_blank');
  });

  it('says which phase is in the way before anything is pressed', async () => {
    mocks.phases.mockResolvedValue([{ ...HYPERTROPHY, endDate: '2026-12-20' }]);
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'training phase');

    expect(
      await screen.findByText(/^To begin another phase on Mon, Dec 14, first change the dates of Hypertrophy \(from .*, until Sun, Dec 20\)/),
    ).toBeInTheDocument();
  });

  it.each([
    ['another tab', () => fireEvent(document, new Event('visibilitychange'))],
    ['another window', () => fireEvent.focus(window)],
  ])('reads the phases again on return from %s, keeping the phase chosen', async (_from, comeBack) => {
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'training phase');
    await user.selectOptions(await screen.findByLabelText(/^Begin a training phase on/), 'Peaking');
    mocks.phases.mockResolvedValue([{ ...HYPERTROPHY, endDate: '2026-12-13' }]);

    comeBack();

    expect(await screen.findByText('no training phase')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Begin a training phase on/)).toHaveDisplayValue('Peaking');
  });

  it('keeps what it read, and logs, when reading again fails', async () => {
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'training phase');
    await screen.findByLabelText(/^Begin a training phase on/);
    mocks.phases.mockRejectedValue(new Error('down'));

    fireEvent.focus(window);

    await waitFor(() =>
      expect(mocks.log).toHaveBeenCalledWith('fetchPhaseStretches', expect.any(Error), { key: 'all', reread: true }),
    );
    expect(screen.getByText(/^Hypertrophy, since/)).toBeInTheDocument();
  });

  it('keeps a failed save’s error in the step, logs it, and leaves Start enabled', async () => {
    mocks.beginPhase.mockRejectedValue(new Error('down'));
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'training phase');
    await user.selectOptions(await screen.findByLabelText(/^Begin a training phase on/), 'Peaking');
    await user.click(screen.getByRole('button', { name: 'Begin phase' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save the training phase. Try again.');
    expect(mocks.log).toHaveBeenCalledWith('createPhaseStretch', expect.any(Error), { setting: 'training' });
    await user.click(screen.getByRole('button', { name: 'Back without saving' }));
    expect(startButton()).not.toHaveAttribute('aria-disabled');
    expect(row('Training phase')).toHaveTextContent('Hypertrophy');
  });
});

describe('the focus blocks step (#2318)', () => {
  const ENDED = block('ended', 'Chest', '2026-11-01', '2026-12-13');
  const ACTIVE = block('active', 'Quads', '2026-12-01', '2026-12-31');
  const QUEUED = block('queued', 'Calves', '2026-12-25', '2027-01-24');

  it('lists the blocks active or queued from the start date to the last workout', async () => {
    mocks.blocks.mockResolvedValue([ENDED, QUEUED, ACTIVE]);
    renderForm();

    await waitFor(() => expect(row('Focus blocks')).toHaveTextContent(/^Quads/));
    const items = within(row('Focus blocks')).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringMatching(/^Quads, .*\(active at the start\)$/),
      expect.stringMatching(/^Calves, .*\(starts Fri, Dec 25\)$/),
    ]);
  });

  it('reads the blocks again when the lifter comes back from Programs → Focus', async () => {
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'focus blocks');
    await screen.findByRole('button', { name: 'Add a focus block' });
    mocks.blocks.mockResolvedValue([ACTIVE]);

    fireEvent.focus(window);

    expect(await screen.findByText(/^Quads, /)).toBeInTheDocument();
  });

  it('reads the chosen program’s plan and goals after a switch', async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(mocks.spec).toHaveBeenCalledWith(CUSTOM));
    await openStep(user, 'program');
    await user.click(screen.getByRole('radio', { name: 'Reverse Pyramid Training (Lyle/Eric Helms)' }));
    // Not until the lifter settles on it, so arrowing through the list reads nothing.
    expect(mocks.spec).toHaveBeenCalledTimes(1);
    await user.click(back());
    await waitFor(() => expect(mocks.spec).toHaveBeenLastCalledWith('rpt'));
    expect(mocks.goals).toHaveBeenLastCalledWith('rpt');
  });

  it('adds a block with the macrocycle through the Programs → Focus form, and lists it', async () => {
    mocks.addBlock.mockResolvedValue(block('new', 'Quads', LATER, '2027-01-20'));
    const user = userEvent.setup();
    renderForm();
    await changeStartDate(user, LATER);
    await openStep(user, 'focus blocks');
    await user.click(await screen.findByRole('button', { name: 'Add a focus block' }));

    // The region Programs → Focus shows for a physique finding: FocusSetup.test.tsx finds it too.
    const form = screen.getByRole('region', { name: /^New .* focus block$/ });
    expect(within(form).getByRole('heading')).toHaveFocus();
    await user.selectOptions(within(form).getByRole('combobox', { name: 'Area or quality' }), 'Quads');
    expect(within(form).getByRole('radio', { name: 'With the macrocycle, Mon, Dec 21' })).toBeChecked();
    await user.click(within(form).getByRole('button', { name: 'Save focus block' }));

    expect(await screen.findByText('Saved the Quads focus block, starting Mon, Dec 21.')).toBeInTheDocument();
    expect(mocks.addBlock).toHaveBeenCalledWith(quarterly(prefilledFocusBlock('Quads', LATER, TODAY)), TODAY);
    expect(screen.getByRole('button', { name: 'Add a focus block' })).toHaveFocus();
    await user.click(back());
    expect(row('Focus blocks')).toHaveTextContent(/^Quads/);
  });

  // #2672: the wizard offers a month, a quarter (chosen to begin with) or the program's duration.
  describe('the new block’s length', () => {
    const openForm = async (user: ReturnType<typeof userEvent.setup>) => {
      renderForm();
      await changeStartDate(user, LATER);
      await openStep(user, 'focus blocks');
      await user.click(await screen.findByRole('button', { name: 'Add a focus block' }));
      const form = screen.getByRole('region', { name: /^New .* focus block$/ });
      await user.selectOptions(within(form).getByRole('combobox', { name: 'Area or quality' }), 'Quads');
      return form;
    };
    const length = (form: HTMLElement) => within(within(form).getByRole('group', { name: 'Length' }));

    it('preselects a quarter, and saves a month or a quarter as picked, listing its range', async () => {
      const user = userEvent.setup();
      mocks.addBlock.mockResolvedValue({ ...block('new', 'Quads', LATER, '2027-03-20'), period: 'quarterly' });
      const form = await openForm(user);
      // Each length names its last day from the chosen start (#2672).
      expect(length(form).getByRole('radio', { name: 'A quarter, to Sat, Mar 20' })).toBeChecked();
      expect(length(form).getByRole('radio', { name: 'A month, to Wed, Jan 20' })).not.toBeChecked();
      expect(form).toHaveTextContent(
        'Runs three months from its start, on a calendar of its own. That is past the macrocycle’s last workout, Fri, Jan 1.',
      );
      await user.click(within(form).getByRole('button', { name: 'Save focus block' }));
      await screen.findByText('Saved the Quads focus block, starting Mon, Dec 21.');
      expect(mocks.addBlock).toHaveBeenLastCalledWith({ ...prefilledFocusBlock('Quads', LATER, TODAY), period: 'quarterly' }, TODAY);
      expect(screen.getByText(/^Quads, Dec 21 – Mar 20/)).toBeInTheDocument();

      mocks.addBlock.mockResolvedValue(block('month', 'Chest', LATER, '2027-01-20'));
      await user.click(screen.getByRole('button', { name: 'Add a focus block' }));
      const next = screen.getByRole('region', { name: /^New .* focus block$/ });
      await user.selectOptions(within(next).getByRole('combobox', { name: 'Area or quality' }), 'Chest');
      await user.click(length(next).getByRole('radio', { name: /^A month, to / }));
      expect(next).toHaveTextContent('Runs a month from its start, on a calendar of its own.');
      await user.click(within(next).getByRole('button', { name: 'Save focus block' }));
      await screen.findByText('Saved the Chest focus block, starting Mon, Dec 21.');
      expect(mocks.addBlock).toHaveBeenLastCalledWith({ ...prefilledFocusBlock('Chest', LATER, TODAY), period: 'monthly' }, TODAY);
    });

    it('saves a block for the program’s duration, to the macrocycle’s last workout, and lists that range', async () => {
      const user = userEvent.setup();
      // Two weeks of Monday, Wednesday, Friday from Monday Dec 21 end on Friday Jan 1.
      const saved = {
        ...block('new', 'Quads', LATER, '2027-01-01'),
        period: 'macrocycle',
        macrocycleStart: LATER,
        end: '2027-01-01',
      } as FocusBlockResponse;
      mocks.addBlock.mockResolvedValue(saved);
      const form = await openForm(user);
      await user.click(length(form).getByRole('radio', { name: 'For the program’s duration, to Fri, Jan 1' }));
      expect(form).toHaveTextContent(
        'Runs from its start to the macrocycle’s last workout, and follows the macrocycle if it ends sooner or runs longer.',
      );
      await user.click(within(form).getByRole('button', { name: 'Save focus block' }));

      await screen.findByText('Saved the Quads focus block, starting Mon, Dec 21.');
      expect(mocks.addBlock).toHaveBeenLastCalledWith(
        { ...prefilledFocusBlock('Quads', LATER, TODAY), period: 'macrocycle', macrocycleStart: LATER, end: '2027-01-01' },
        TODAY,
      );
      expect(screen.getByText(/^Quads, Dec 21 – Jan 1/)).toBeInTheDocument();
    });

    it('refuses a program-duration block starting after the macrocycle’s last workout', async () => {
      const user = userEvent.setup();
      const form = await openForm(user);
      await user.click(length(form).getByRole('radio', { name: /^For the program’s duration/ }));
      await user.click(within(form).getByRole('radio', { name: 'Another date' }));
      const date = within(form).getByLabelText('Start date');
      await user.clear(date);
      await user.type(date, '2027-01-04');
      await user.click(within(form).getByRole('button', { name: 'Save focus block' }));
      expect(within(form).getByRole('alert')).toHaveTextContent(
        'Choose a start on or before the macrocycle’s last workout, Fri, Jan 1.',
      );
      expect(mocks.addBlock).not.toHaveBeenCalled();
    });
  });

  // #2289: a new block's lifts come from the lifter's equipment.
  it('adds a block with lifts from the saved equipment, and says so', async () => {
    const owned = ['barbell', 'rack', 'pull-up-bar'] as const;
    mocks.equipment.mockResolvedValue({ equipment: [...owned] });
    mocks.addBlock.mockResolvedValue(block('new', 'Chest', LATER, '2027-01-20'));
    const user = userEvent.setup();
    renderForm();
    await changeStartDate(user, LATER);
    await openStep(user, 'focus blocks');
    await user.click(await screen.findByRole('button', { name: 'Add a focus block' }));

    const form = screen.getByRole('region', { name: /^New .* focus block$/ });
    await user.selectOptions(within(form).getByRole('combobox', { name: 'Area or quality' }), 'Chest');
    expect(form).toHaveTextContent('Lifts: Push-up. Picked from the lifts your equipment allows.');
    await user.click(within(form).getByRole('button', { name: 'Save focus block' }));

    await screen.findByText('Saved the Chest focus block, starting Mon, Dec 21.');
    expect(mocks.addBlock).toHaveBeenCalledWith(quarterly(prefilledFocusBlock('Chest', LATER, TODAY, owned)), TODAY);
    expect(mocks.addBlock).not.toHaveBeenCalledWith(quarterly(prefilledFocusBlock('Chest', LATER, TODAY)), TODAY);
  });

  it('reads the equipment again when the lifter comes back, and picks a new block’s lifts from it', async () => {
    const user = userEvent.setup();
    renderForm();
    await changeStartDate(user, LATER);
    await openStep(user, 'focus blocks');
    await screen.findByRole('button', { name: 'Add a focus block' });
    expect(mocks.equipment).toHaveBeenCalledTimes(1);

    const owned = ['barbell', 'rack', 'pull-up-bar'] as const;
    mocks.equipment.mockResolvedValue({ equipment: [...owned] });
    fireEvent.focus(window);
    await waitFor(() => expect(mocks.equipment).toHaveBeenCalledTimes(2));

    mocks.addBlock.mockResolvedValue(block('new', 'Chest', LATER, '2027-01-20'));
    await user.click(screen.getByRole('button', { name: 'Add a focus block' }));
    const form = screen.getByRole('region', { name: /^New .* focus block$/ });
    await user.selectOptions(within(form).getByRole('combobox', { name: 'Area or quality' }), 'Chest');
    await waitFor(() => expect(form).toHaveTextContent('Picked from the lifts your equipment allows.'));
    await user.click(within(form).getByRole('button', { name: 'Save focus block' }));
    await screen.findByText('Saved the Chest focus block, starting Mon, Dec 21.');
    expect(mocks.addBlock).toHaveBeenCalledWith(quarterly(prefilledFocusBlock('Chest', LATER, TODAY, owned)), TODAY);
  });

  it('picks from every lift, and logs it, when the equipment can’t be read', async () => {
    mocks.equipment.mockRejectedValue(new Error('down'));
    mocks.addBlock.mockResolvedValue(block('new', 'Chest', LATER, '2027-01-20'));
    const user = userEvent.setup();
    renderForm();
    await changeStartDate(user, LATER);
    await openStep(user, 'focus blocks');

    await user.click(await screen.findByRole('button', { name: 'Add a focus block' }));
    expect(screen.queryByRole('button', { name: /^Try again/ })).not.toBeInTheDocument();
    const form = screen.getByRole('region', { name: /^New .* focus block$/ });
    await user.selectOptions(within(form).getByRole('combobox', { name: 'Area or quality' }), 'Chest');
    expect(form).not.toHaveTextContent('Picked from the lifts your equipment allows.');
    await user.click(within(form).getByRole('button', { name: 'Save focus block' }));
    await screen.findByText('Saved the Chest focus block, starting Mon, Dec 21.');
    expect(mocks.addBlock).toHaveBeenCalledWith(quarterly(prefilledFocusBlock('Chest', LATER, TODAY)), TODAY);
    expect(mocks.log).toHaveBeenCalledWith('fetchEquipment', expect.any(Error), expect.anything());
  });

  it('waits for a slow equipment read only so long, then lists the blocks', async () => {
    jest.useFakeTimers();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      mocks.equipment.mockReturnValue(new Promise(() => undefined));
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      renderForm();
      await openStep(user, 'focus blocks');
      expect(screen.queryByRole('button', { name: 'Add a focus block' })).not.toBeInTheDocument();

      await act(() => jest.advanceTimersByTimeAsync(EQUIPMENT_TIMEOUT_MS));
      expect(screen.getByRole('button', { name: 'Add a focus block' })).toBeInTheDocument();
      expect(warn).toHaveBeenCalledWith('[FocusStep] equipment read slow, using every lift');
    } finally {
      warn.mockRestore();
      jest.useRealTimers();
    }
  });

  it('lists a block once when the save returns one already listed, as a repeated create does (#2404)', async () => {
    mocks.blocks.mockResolvedValue([ACTIVE]);
    mocks.addBlock.mockResolvedValue(ACTIVE);
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'focus blocks');
    await user.click(await screen.findByRole('button', { name: 'Add a focus block' }));
    await user.click(screen.getByRole('button', { name: 'Save focus block' }));

    expect(await screen.findByText(/^Saved the .* focus block/)).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('offers only today and another date when the macrocycle starts today', async () => {
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'focus blocks');
    await user.click(await screen.findByRole('button', { name: 'Add a focus block' }));
    // The Starts group's radios; the Length group has its own (#2672).
    const starts = within(screen.getByRole('group', { name: 'Starts' }));
    expect(starts.getAllByRole('radio').map((radio) => radio.closest('label')?.textContent)).toEqual([
      'Today, Mon, Dec 14',
      'Another date',
    ]);
  });

  it('reads the blocks again after a failed save before offering another, and leaves Start enabled', async () => {
    mocks.addBlock.mockRejectedValue(new Error('down'));
    mocks.blocks.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('down')).mockResolvedValue([ACTIVE]);
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'focus blocks');
    await user.click(await screen.findByRole('button', { name: 'Add a focus block' }));
    const save = screen.getByRole('button', { name: 'Save focus block' });
    await user.click(save);

    // The list couldn't be read, so the block may be stored: a second save waits.
    expect(await screen.findByRole('alert')).toHaveTextContent('Press Check again to see whether it was.');
    expect(mocks.log).toHaveBeenCalledWith('createFocusBlock', expect.any(Error), { area: expect.any(String) });
    expect(mocks.log).toHaveBeenCalledWith('fetchFocusBlocks', expect.any(Error), { after: 'createFocusBlock' });
    expect(save).toHaveAttribute('aria-disabled', 'true');

    const check = screen.getByRole('button', { name: 'Check again' });
    await waitFor(() => expect(check).toHaveFocus());
    await user.click(check);
    expect(await screen.findByText(/wasn’t saved\. Press Save focus block to try again\./)).toBeInTheDocument();
    expect(screen.getByRole('listitem')).toHaveTextContent(/^Quads/);
    expect(screen.getByText(/^Focus blocks between/)).toHaveFocus();
    expect(save).not.toHaveAttribute('aria-disabled');

    await user.click(screen.getByRole('button', { name: 'Back without saving' }));
    expect(startButton()).not.toHaveAttribute('aria-disabled');
  });

  it('still holds another save after Cancel and after leaving the step, until the list is read', async () => {
    mocks.addBlock.mockRejectedValue(new Error('lost'));
    mocks.blocks.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('down'));
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'focus blocks');
    await user.click(await screen.findByRole('button', { name: 'Add a focus block' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Area or quality' }), 'Quads');
    await user.click(screen.getByRole('button', { name: 'Save focus block' }));
    await screen.findByRole('button', { name: 'Check again' });

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Add a focus block' })).toBeDisabled();
    await user.click(back());
    await openStep(user, 'focus blocks');
    expect(screen.getByRole('button', { name: 'Add a focus block' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t confirm the Quads focus block was saved.');

    mocks.blocks.mockResolvedValue([]);
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('The Quads focus block wasn’t saved.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a focus block' })).toBeEnabled();
  });

  it('holds Back and Cancel while a block is saved and looked for', async () => {
    const save = late<FocusBlockResponse>();
    mocks.addBlock.mockReturnValue(save.answer);
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'focus blocks');
    await user.click(await screen.findByRole('button', { name: 'Add a focus block' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Area or quality' }), 'Quads');
    await user.click(screen.getByRole('button', { name: 'Save focus block' }));
    expect(screen.getByRole('button', { name: 'Back without saving' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();

    await act(async () => save.arrive(block('new', 'Quads', TODAY, '2027-01-13')));
    expect(back()).toBeEnabled();
  });

  it('doesn’t take an older block like it for the one it couldn’t save', async () => {
    mocks.addBlock.mockRejectedValue(new Error('lost'));
    mocks.blocks.mockResolvedValue([block('older', 'Quads', TODAY, '2027-01-13')]);
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'focus blocks');
    await user.click(await screen.findByRole('button', { name: 'Add a focus block' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Area or quality' }), 'Quads');
    await user.click(screen.getByRole('button', { name: 'Save focus block' }));
    expect(await screen.findByText(/wasn’t saved\. Press Save focus block to try again\./)).toBeInTheDocument();
    expect(screen.queryByText(/^Saved the Quads/)).not.toBeInTheDocument();
  });

  it('reports a block stored outside the macrocycle’s dates although its answer was lost', async () => {
    const before = block('older', 'Quads', TODAY, '2026-12-31');
    const stored = block('new', 'Quads', TODAY, '2027-01-13');
    mocks.addBlock.mockRejectedValue(new Error('lost'));
    mocks.blocks.mockResolvedValueOnce([before]).mockResolvedValue([before, stored]);
    const user = userEvent.setup();
    renderForm();
    await changeStartDate(user, '2027-03-01');
    await openStep(user, 'focus blocks');
    await user.click(await screen.findByRole('button', { name: 'Add a focus block' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Area or quality' }), 'Quads');
    await user.click(screen.getByRole('radio', { name: /^Today/ }));
    await user.click(screen.getByRole('button', { name: 'Save focus block' }));

    expect(await screen.findByText('Saved the Quads focus block, starting Mon, Dec 14.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('the strength goals step (#2318)', () => {
  it('shows each goal beside the max the lift starts from', async () => {
    renderForm();
    await waitFor(() => expect(row('Strength goals')).toHaveTextContent('Squat: 405 lbs (starting from 315 lbs)'));
  });

  it('saves a goal for the chosen program and updates Review', async () => {
    mocks.goals.mockImplementation((program: string) => Promise.resolve(program === 'rpt' ? [] : [GOAL]));
    mocks.saveGoal.mockResolvedValue({ ...GOAL, target: 300 });
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'program');
    await user.click(screen.getByRole('radio', { name: 'Reverse Pyramid Training (Lyle/Eric Helms)' }));
    await user.click(back());
    await waitFor(() => expect(row('Strength goals')).toHaveTextContent('No goals set'));

    await openStep(user, 'strength goals');
    expect(screen.getByRole('heading', { name: 'Strength goals for Reverse Pyramid Training (Lyle/Eric Helms)' })).toHaveFocus();
    expect(await screen.findByText('Starting max: 250 lbs')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Absolute (lbs/kg)' }));
    await user.type(screen.getByLabelText('Target weight for Squat'), '300');
    expect(screen.getByRole('button', { name: 'Back without saving' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Save goal for / }));

    await waitFor(() =>
      expect(mocks.saveGoal).toHaveBeenCalledWith('rpt', 'squat', { goalType: 'absolute', target: 300, unit: 'lbs' }),
    );
    expect(await screen.findByText('Goal saved.')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Back to review' }));
    expect(row('Strength goals')).toHaveTextContent('Squat: 300 lbs (starting from 250 lbs)');
  });

  it('reads the goals again on return, but never over a typed one', async () => {
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'strength goals');
    const target = await screen.findByLabelText('Target weight for Squat');
    mocks.goals.mockResolvedValue([{ ...GOAL, target: 425 }]);

    fireEvent.focus(window);
    await waitFor(() => expect(screen.getByLabelText('Target weight for Squat')).toHaveValue(425));

    const reads = mocks.goals.mock.calls.length;
    await user.type(target, '5');
    fireEvent.focus(window);
    expect(mocks.goals).toHaveBeenCalledTimes(reads);
    expect(target).toHaveValue(4255);
  });

  it('keeps focus and a changed goal type when goals read again are the same', async () => {
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'strength goals');
    await user.click(await screen.findByRole('button', { name: 'Relative (× BW)' }));
    const ratio = screen.getByLabelText('Body weight ratio for Squat');
    await user.click(ratio);
    const reread = late<StrengthGoalResponse[]>();
    mocks.goals.mockReturnValue(reread.answer);
    fireEvent.focus(window);
    await act(async () => reread.arrive([{ ...GOAL, updatedAt: '2026-12-14T00:00:00.000Z' }]));

    expect(screen.getByLabelText('Body weight ratio for Squat')).toBe(ratio);
    expect(ratio).toHaveFocus();
  });

  it('doesn’t bring back a goal that is being removed', async () => {
    const removal = late<void>();
    mocks.removeGoal.mockReturnValue(removal.answer);
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'strength goals');
    await user.click(await screen.findByRole('button', { name: 'Remove goal for Squat' }));
    const reads = mocks.goals.mock.calls.length;
    fireEvent.focus(window);
    expect(mocks.goals).toHaveBeenCalledTimes(reads);
    expect(back()).toBeDisabled();

    await act(async () => removal.arrive());
    expect(await screen.findByText('Goal removed.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove goal for Squat' })).not.toBeInTheDocument();
  });

  it('counts a goal typed as "425.0" as saved once it is', async () => {
    mocks.saveGoal.mockResolvedValue({ ...GOAL, target: 425 });
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'strength goals');
    fireEvent.change(await screen.findByLabelText('Target weight for Squat'), { target: { value: '425.0' } });
    expect(screen.getByRole('button', { name: 'Back without saving' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save goal for Squat' }));
    await screen.findByText('Goal saved.');
    expect(back()).toBeEnabled();
  });

  it('shows the goals when the body weight can’t be read, and logs it as its own', async () => {
    mocks.bodyWeight.mockRejectedValue(new Error('down'));
    renderForm();
    await waitFor(() => expect(row('Strength goals')).toHaveTextContent('405 lbs'));
    expect(mocks.log).toHaveBeenCalledWith('fetchLatestBodyWeight', expect.any(Error), { key: 'latest' });

    // Coming back to the step reads it again.
    const user = userEvent.setup();
    await openStep(user, 'strength goals');
    const reads = mocks.bodyWeight.mock.calls.length;
    fireEvent.focus(window);
    await waitFor(() => expect(mocks.bodyWeight).toHaveBeenCalledTimes(reads + 1));
  });

  it('keeps a failed save’s error in the step, logs it, and leaves Start enabled', async () => {
    mocks.saveGoal.mockRejectedValue(new Error('down'));
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(row('Strength goals')).toHaveTextContent('405 lbs'));
    await openStep(user, 'strength goals');
    const target = screen.getByLabelText('Target weight for Squat');
    await user.clear(target);
    await user.type(target, '425');
    await user.click(screen.getByRole('button', { name: /^Save goal for / }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Save failed');
    expect(mocks.log).toHaveBeenCalledWith('saveStrengthGoal', expect.any(Error), { program: CUSTOM, lift: 'squat' });
    await user.click(screen.getByRole('button', { name: 'Back without saving' }));
    expect(startButton()).not.toHaveAttribute('aria-disabled');
    // Review shows what is stored, not what failed to save.
    expect(row('Strength goals')).toHaveTextContent('405 lbs');
  });
});

describe('a read that fails (#2318)', () => {
  it.each([
    ['Training phase', mocks.phases, 'fetchPhaseStretches', 'Hypertrophy'],
    ['Focus blocks', mocks.blocks, 'fetchFocusBlocks', 'None during this macrocycle'],
    ['Focus blocks', mocks.spec, 'fetchProgramSpec', 'None during this macrocycle'],
    ['Strength goals', mocks.goals, 'fetchStrengthGoals', '405 lbs'],
  ])('says so in the %s row, logs it, leaves Start enabled and reads it again', async (label, read, operation, shown) => {
    (read as jest.Mock).mockRejectedValueOnce(new Error('down'));
    const user = userEvent.setup();
    renderForm();

    const retry = await within(row(label)).findByRole('button', { name: /^Try again/ });
    expect(row(label)).toHaveTextContent('couldn’t be loaded. You can still start.');
    expect(mocks.log).toHaveBeenCalledWith(operation, expect.any(Error), expect.anything());
    expect(startButton()).not.toHaveAttribute('aria-disabled');

    await user.click(retry);
    await waitFor(() => expect(row(label)).toHaveTextContent(shown));
  });
});

describe('the length of the macrocycle (#2675)', () => {
  async function setLength(user: ReturnType<typeof userEvent.setup>, label: 'Mesocycles' | 'Weeks', value: string) {
    await openStep(user, 'length');
    const field = await screen.findByLabelText(label === 'Mesocycles' ? /^Mesocycles \(/ : label);
    await user.clear(field);
    await user.type(field, value);
  }

  it('defaults to the program length, and sends none when it is left alone', async () => {
    mocks.start.mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup();
    renderForm();
    // SPEC is a 2-week block, which the custom program runs once.
    await waitFor(() => expect(row('Length')).toHaveTextContent('1 mesocycle (2 weeks), last workout'));
    expect(row('Length')).toHaveTextContent('(My Block’s own)');

    await user.click(startButton());
    expect(mocks.start).toHaveBeenCalledWith(expect.not.objectContaining({ lengthWeeks: expect.anything() }));
  });

  // #2675 review: a custom program's own length needn't be whole blocks.
  it('gives an own length that is not whole mesocycles in weeks, never as a fraction', async () => {
    mocks.start.mockReturnValue(new Promise(() => {}));
    mocks.spec.mockResolvedValue(SPEC.map((r) => ({ ...r, lengthWeeks: 5 })));
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(row('Length')).toHaveTextContent('5 weeks, last workout'));
    expect(row('Length')).not.toHaveTextContent('mesocycle');

    await openStep(user, 'length');
    expect(screen.getByLabelText(/^Mesocycles \(/)).toHaveValue(null);
    expect(screen.getByText(/^5 weeks, last workout/)).toHaveTextContent('(My Block’s own length)');
    await user.click(back());
    await user.click(startButton());
    expect(mocks.start).toHaveBeenCalledWith(expect.not.objectContaining({ lengthWeeks: expect.anything() }));
  });

  it('takes whole mesocycles for a program built from them, and sends the weeks', async () => {
    mocks.start.mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(row('Length')).toHaveTextContent('1 mesocycle'));

    await setLength(user, 'Mesocycles', '3');
    // From Monday Dec 14, week 6's Friday.
    expect(screen.getByText(/^6 weeks, last workout/)).toHaveTextContent(formatDay('2027-01-22'));
    await user.click(back());
    expect(row('Length')).toHaveTextContent(`3 mesocycles (6 weeks), last workout ${formatDay('2027-01-22')}`);
    expect(row('Length')).toHaveTextContent('; My Block’s own is 1 mesocycle (2 weeks)');

    await user.click(startButton());
    expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ lengthWeeks: 6 }));
  });

  it('takes weeks for a repeating program', async () => {
    mocks.start.mockReturnValue(new Promise(() => {}));
    mocks.spec.mockResolvedValue([{ week: 1, offset: 0, lift: 'Squat', order: 1 } as unknown as LiftingProgramSpecResponse]);
    const user = userEvent.setup();
    renderForm({ fromProgram: 'rpt' });
    await waitFor(() => expect(row('Length')).toHaveTextContent('8 weeks, last workout'));

    await setLength(user, 'Weeks', '16');
    await user.click(back());
    expect(row('Length')).toHaveTextContent('16 weeks');

    await user.click(startButton());
    expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ program: 'rpt', lengthWeeks: 16 }));
  });

  it('refuses a length out of bounds until it is fixed', async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(row('Length')).toHaveTextContent('1 mesocycle'));

    // A 2-week block fits 26 times in 52 weeks.
    await setLength(user, 'Mesocycles', '27');
    expect(screen.getByLabelText(/^Mesocycles \(/)).toHaveAttribute('aria-invalid', 'true');
    const refusal = 'Enter a whole number of mesocycles from 1 to 26: a macrocycle runs at most 52 weeks.';
    expect(screen.getByText(refusal)).toBeInTheDocument();
    await user.click(back());
    // The review shows the length typed, not the last one that was valid (#2675's usability test).
    expect(row('Length')).toHaveTextContent(`27 mesocycles isn’t a length My Block can run. ${refusal}`);
    expect(row('Length')).not.toHaveTextContent('own)');
    expect(screen.getByRole('alert')).toHaveTextContent('Fix the length before you start.');
    expect(startButton()).toHaveAttribute('aria-disabled', 'true');
    // A screen reader that reaches the unavailable button hears why (#2759).
    expect(startButton()).toHaveAccessibleDescription('Fix the length before you start.');

    await setLength(user, 'Mesocycles', '26');
    await user.click(back());
    expect(startButton()).not.toHaveAttribute('aria-disabled');
    expect(startButton()).not.toHaveAccessibleDescription();
  });

  it('starts another program at its own length again', async () => {
    const user = userEvent.setup();
    renderForm();
    await waitFor(() => expect(row('Length')).toHaveTextContent('1 mesocycle'));
    await setLength(user, 'Mesocycles', '3');
    await user.click(back());
    expect(row('Length')).toHaveTextContent('3 mesocycles');

    await openStep(user, 'program');
    await user.click(screen.getByLabelText('Reverse Pyramid Training (Lyle/Eric Helms)'));
    await user.click(back());
    await waitFor(() => expect(row('Length')).toHaveTextContent('8 weeks'));
    expect(row('Length')).toHaveTextContent('own)');
  });
});
