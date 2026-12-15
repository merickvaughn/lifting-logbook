import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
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
  fetchFocusBlocks,
  fetchLatestBodyWeight,
  fetchPhaseStretches,
  fetchProgramSpec,
  fetchStrengthGoals,
  getNextMacrocycle,
} from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { saveStrengthGoal } from '@/app/(authed)/settings/strength-goals/actions';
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
  fetchCustomPrograms: jest.fn().mockResolvedValue([]),
  fetchFocusBlocks: jest.fn(),
  fetchLatestBodyWeight: jest.fn(),
  fetchPhaseStretches: jest.fn(),
  fetchProgramSpec: jest.fn(),
  fetchStrengthGoals: jest.fn(),
  getNextMacrocycle: jest.fn(),
  startNextMacrocycle: jest.fn(),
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
  spec: jest.mocked(fetchProgramSpec),
  goals: jest.mocked(fetchStrengthGoals),
  bodyWeight: jest.mocked(fetchLatestBodyWeight),
  saveGoal: jest.mocked(saveStrengthGoal),
  log: jest.mocked(logClientError),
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
  mocks.spec.mockResolvedValue(SPEC);
  mocks.goals.mockResolvedValue([GOAL]);
  mocks.bodyWeight.mockResolvedValue(null);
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

  it('shows which phase is in the way when the API refuses', async () => {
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
    expect(startButton()).toBeEnabled();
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
    await user.selectOptions(within(form).getByRole('combobox', { name: 'Area' }), 'Quads');
    expect(within(form).getByRole('radio', { name: 'With the macrocycle, Mon, Dec 21' })).toBeChecked();
    await user.click(within(form).getByRole('button', { name: 'Save focus block' }));

    expect(await screen.findByText('Saved the Quads focus block, starting Mon, Dec 21.')).toBeInTheDocument();
    expect(mocks.addBlock).toHaveBeenCalledWith(prefilledFocusBlock('Quads', LATER, TODAY), TODAY);
    expect(screen.getByRole('button', { name: 'Add a focus block' })).toHaveFocus();
    await user.click(back());
    expect(row('Focus blocks')).toHaveTextContent(/^Quads/);
  });

  it('offers only today and another date when the macrocycle starts today', async () => {
    const user = userEvent.setup();
    renderForm();
    await openStep(user, 'focus blocks');
    await user.click(await screen.findByRole('button', { name: 'Add a focus block' }));
    expect(screen.getAllByRole('radio').map((radio) => radio.closest('label')?.textContent)).toEqual([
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
    expect(save).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText(/If it isn’t listed above, press Save focus block again\./)).toBeInTheDocument();
    expect(screen.getByRole('listitem')).toHaveTextContent(/^Quads/);
    expect(save).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Back without saving' }));
    expect(startButton()).toBeEnabled();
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
    await user.type(screen.getByLabelText('Target weight for Squat'), '5');
    fireEvent.focus(window);
    expect(mocks.goals).toHaveBeenCalledTimes(reads);
    expect(screen.getByLabelText('Target weight for Squat')).toHaveValue(4255);
    expect(target).not.toBeInTheDocument();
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
    expect(startButton()).toBeEnabled();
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
    expect(startButton()).toBeEnabled();

    await user.click(retry);
    await waitFor(() => expect(row(label)).toHaveTextContent(shown));
  });
});
