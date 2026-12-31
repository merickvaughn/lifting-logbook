import { render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import userEvent from '@testing-library/user-event';
import type { LiftingProgramSpecResponse, LiftRecordResponse } from '@lifting-logbook/types';
import WorkoutLogger from './WorkoutLogger';
import type { LiftData, WorkingSetData, WorkoutLoggerProps } from './types';
import { buildDraftKey } from './workoutDraftStorage';
import {
  createLiftRecord,
  fetchLiftModificationsByLift,
  fetchMissingTrainingMaxes,
  recordBodyWeight,
  updateLiftRecord,
} from '@/lib/client-api';

// Logging a drop set or a rest-pause set (#1741): stage rows under a set, prefilled from the
// program's plan, and shown after the set once logged. The rest of the logger is tested in
// WorkoutLogger.test.tsx and WorkoutLogger.dayEdits.test.tsx.

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));

jest.mock('@/lib/client-api', () => ({
  endWorkout: jest.fn(() => Promise.resolve()),
  createLiftRecord: jest.fn(),
  updateLiftRecord: jest.fn(),
  recordBodyWeight: jest.fn(),
  rescheduleWorkout: jest.fn(),
  fetchLiftModifications: jest.fn(),
  fetchLiftModificationsByLift: jest.fn(),
  createLiftModification: jest.fn(),
  fetchMissingTrainingMaxes: jest.fn(),
  upsertLiftOverride: jest.fn(),
  fetchLiftCatalog: jest.fn(),
  fetchBarbellComplexes: jest.fn(),
}));

jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockCreateLiftRecord = jest.mocked(createLiftRecord);
const mockUpdateLiftRecord = jest.mocked(updateLiftRecord);

function sets(n: number): WorkingSetData[] {
  return Array.from({ length: n }, (_, i) => ({ setNum: i + 1, totalLoad: 200, reps: 5, amrap: false }));
}

function makeLift(overrides: Partial<LiftData> = {}): LiftData {
  return {
    lift: 'Back Squat',
    isBodyweightComponent: false,
    warmUpSets: [],
    workingSets: sets(2),
    progressionRule: { type: 'linear', increment: 10 },
    ...overrides,
  };
}

function makeProps(overrides: Partial<WorkoutLoggerProps> = {}): WorkoutLoggerProps {
  return {
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-12-03',
    lifts: [makeLift()],
    hasBodyweightComponent: false,
    isReadOnly: false,
    initialBodyWeight: null,
    unit: 'lbs',
    ownMaxes: {},
    ...overrides,
  };
}

function record(setNum: number, extra: Partial<LiftRecordResponse> = {}): LiftRecordResponse {
  return {
    id: `rec-${setNum}`,
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-12-03',
    lift: 'Back Squat',
    setNum,
    weight: 200,
    reps: 5,
    notes: '',
    ...extra,
  };
}

/** The `<li>` of set `n` of the lift on screen. */
function setRow(n: number): HTMLElement {
  const row = screen.getByText(`Set ${n}`).closest('li');
  if (!row) throw new Error(`no row for set ${n}`);
  return row;
}

/** Set `n`'s stage rows and their buttons. */
const stagesOf = (n: number) => within(screen.getByRole('group', { name: `Set ${n} stages` }));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({});
  jest.mocked(fetchMissingTrainingMaxes).mockResolvedValue([]);
  window.localStorage.clear();
});

describe('WorkoutLogger — adding stages to a set (#1741)', () => {
  it('adds drops one increment apart, offers only drops once it has one, and logs one set with its stages', async () => {
    const user = userEvent.setup();
    // Set 1 is already logged, so set 2 can be (#2885).
    const [first, second] = sets(2) as [WorkingSetData, WorkingSetData];
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets: [{ ...first, existing: record(1) }, second] })] })} />);

    const stages = stagesOf(2);
    await user.click(stages.getByRole('button', { name: /^Add a drop to set \d+$/ }));
    expect(stages.queryByRole('button', { name: /^Add a rest-pause to set \d+$/ })).not.toBeInTheDocument();
    await user.click(stages.getByRole('button', { name: /^Add a drop to set \d+$/ }));
    await user.click(stages.getByRole('button', { name: /^Add a drop to set \d+$/ }));

    // Each starts the lift's increment under the stage before it.
    expect(stages.getByLabelText(/^Set \d+ drop 1 weight in lbs$/)).toHaveValue(190);
    expect(stages.getByLabelText(/^Set \d+ drop 2 weight in lbs$/)).toHaveValue(180);
    expect(stages.getByLabelText(/^Set \d+ drop 3 weight in lbs$/)).toHaveValue(170);
    await user.click(stages.getByRole('button', { name: /^Remove drop 3 of set \d+$/ }));
    expect(stages.queryByLabelText(/^Set \d+ drop 3 weight in lbs$/)).not.toBeInTheDocument();

    await user.type(stages.getByLabelText(/^Set \d+ drop 1 reps$/), '6');
    await user.type(stages.getByLabelText(/^Set \d+ drop 2 reps$/), '8');
    const saved = record(2, { setStyle: 'drop', stages: [{ weight: 190, reps: 6 }, { weight: 180, reps: 8 }] });
    mockCreateLiftRecord.mockResolvedValueOnce(saved);
    await user.click(within(setRow(2)).getByRole('button', { name: /^Log set \d+$/ }));

    expect(mockCreateLiftRecord).toHaveBeenCalledTimes(1);
    expect(mockCreateLiftRecord).toHaveBeenCalledWith(
      '5-3-1',
      expect.objectContaining({
        setNum: 2,
        weight: 200,
        reps: 5,
        setStyle: 'drop',
        stages: [
          { weight: 190, reps: 6 },
          { weight: 180, reps: 8 },
        ],
      }),
      undefined,
      expect.any(String),
    );
    // The saved set keeps its stages, which its row shows and Finish workout reads. Its last set
    // opened the overview (#3393): back to the lift.
    await user.click(await screen.findByRole('button', { name: 'Switch to per-lift view' }));
    expect(await within(setRow(2)).findByText(/200 lbs × 5, then 190 lbs × 6, 180 lbs × 8/)).toBeInTheDocument();
  });

  it('starts a rest-pause stage at the set’s weight with the default rest, and logs that rest', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    const stages = stagesOf(1);
    await user.click(stages.getByRole('button', { name: /^Add a rest-pause to set \d+$/ }));
    expect(stages.queryByRole('button', { name: /^Add a drop to set \d+$/ })).not.toBeInTheDocument();
    // The stage is at the set's weight, shown rather than typed.
    expect(stages.queryByLabelText(/^Set \d+ rest-pause 1 weight in lbs$/)).not.toBeInTheDocument();
    expect(stages.getByText('200 lbs ×')).toBeInTheDocument();
    // The rest comes before the weight and reps it precedes (#2673).
    expect(stages.getByText('after 15 s rest,')).toBeInTheDocument();
    const row = stages.getByText('Rest-pause 1').parentElement;
    expect(row?.textContent).toMatch(/^Rest-pause 1after 15 s rest,200 lbs ×/);
    await user.type(stages.getByLabelText(/^Set \d+ rest-pause 1 reps$/), '3');
    mockCreateLiftRecord.mockResolvedValueOnce(record(1));
    await user.click(within(setRow(1)).getByRole('button', { name: /^Log set \d+$/ }));

    expect(mockCreateLiftRecord).toHaveBeenCalledWith(
      '5-3-1',
      expect.objectContaining({ setStyle: 'rest_pause', stages: [{ weight: 200, reps: 3, restSeconds: 15 }] }),
      undefined,
      expect.any(String),
    );
  });

  // A rest-pause stage must be at the set's weight, so changing the set's weight moves its stages too.
  it("logs a rest-pause set's stages at the set's weight after the weight changes", async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    const stages = stagesOf(1);
    await user.click(stages.getByRole('button', { name: /^Add a rest-pause to set \d+$/ }));
    await user.type(stages.getByLabelText(/^Set \d+ rest-pause 1 reps$/), '3');
    const weight = within(setRow(1)).getByLabelText(/^Set \d+ weight in lbs$/);
    await user.clear(weight);
    await user.type(weight, '210');
    expect(stages.getByText('210 lbs ×')).toBeInTheDocument();
    mockCreateLiftRecord.mockResolvedValueOnce(record(1));
    await user.click(within(setRow(1)).getByRole('button', { name: /^Log set \d+$/ }));

    expect(mockCreateLiftRecord).toHaveBeenCalledWith(
      '5-3-1',
      expect.objectContaining({ weight: 210, setStyle: 'rest_pause', stages: [{ weight: 210, reps: 3, restSeconds: 15 }] }),
      undefined,
      expect.any(String),
    );
  });

  it('blocks Log on a stage with blank reps, naming the stage in an alert and marking its input', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(stagesOf(1).getByRole('button', { name: /^Add a drop to set \d+$/ }));
    await user.click(within(setRow(1)).getByRole('button', { name: /^Log set \d+$/ }));

    expect(within(setRow(1)).getByRole('alert')).toHaveTextContent('Enter reps for drop 1.');
    expect(stagesOf(1).getByLabelText(/^Set \d+ drop 1 reps$/)).toHaveAttribute('aria-invalid', 'true');
    expect(stagesOf(1).getByLabelText(/^Set \d+ drop 1 weight in lbs$/)).not.toHaveAttribute('aria-invalid');
    expect(mockCreateLiftRecord).not.toHaveBeenCalled();
  });

  // A phone user shouldn't have to find the red field themselves (#2681).
  it('moves focus to the stage input a refused Log names, each time it is refused', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);
    const stages = stagesOf(1);
    const log = within(setRow(1)).getByRole('button', { name: /^Log set \d+$/ });

    await user.click(stages.getByRole('button', { name: /^Add a drop to set \d+$/ }));
    await user.click(stages.getByRole('button', { name: /^Add a drop to set \d+$/ }));
    await user.type(stages.getByLabelText(/^Set \d+ drop 1 reps$/), '6');
    await user.click(log);

    const reps2 = stages.getByLabelText(/^Set \d+ drop 2 reps$/);
    expect(within(setRow(1)).getByRole('alert')).toHaveTextContent('Enter reps for drop 2.');
    expect(reps2).toHaveAttribute('aria-invalid', 'true');
    expect(document.activeElement).toBe(reps2);

    // Refused again for the same input: focus goes back to it.
    await user.click(log);
    expect(document.activeElement).toBe(reps2);

    // A blank weight: focus goes to the weight input, not the reps.
    await user.type(reps2, '8');
    await user.clear(stages.getByLabelText(/^Set \d+ drop 1 weight in lbs$/));
    await user.click(log);
    const weight1 = stages.getByLabelText(/^Set \d+ drop 1 weight in lbs$/);
    expect(within(setRow(1)).getByRole('alert')).toHaveTextContent('Enter a weight for drop 1.');
    expect(weight1).toHaveAttribute('aria-invalid', 'true');
    expect(document.activeElement).toBe(weight1);
    expect(mockCreateLiftRecord).not.toHaveBeenCalled();
  });

  // The marker is by position: once the stage it was about is removed, it would mark the stage after.
  it('clears the alert and the invalid mark once the stage it was about is removed', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);
    const stages = stagesOf(1);

    await user.click(stages.getByRole('button', { name: /^Add a drop to set \d+$/ }));
    await user.click(stages.getByRole('button', { name: /^Add a drop to set \d+$/ }));
    await user.type(stages.getByLabelText(/^Set \d+ drop 2 reps$/), '8');
    await user.click(within(setRow(1)).getByRole('button', { name: /^Log set \d+$/ }));
    expect(stages.getByLabelText(/^Set \d+ drop 1 reps$/)).toHaveAttribute('aria-invalid', 'true');

    await user.click(stages.getByRole('button', { name: /^Remove drop 1 of set \d+$/ }));
    expect(within(setRow(1)).queryByRole('alert')).not.toBeInTheDocument();
    expect(stages.getByLabelText(/^Set \d+ drop 1 reps$/)).toHaveValue(8);
    expect(stages.getByLabelText(/^Set \d+ drop 1 reps$/)).not.toHaveAttribute('aria-invalid');
  });

  // The browser refuses a weight off the input's step on submit, with only a tooltip; a drop from
  // 200 at a 1.25 increment is 198.75. The parser checks the weight instead.
  it('takes any weight in the set and stage weight inputs', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);
    await user.click(stagesOf(1).getByRole('button', { name: /^Add a drop to set \d+$/ }));

    expect(within(setRow(1)).getByLabelText(/^Set \d+ weight in lbs$/)).toHaveAttribute('step', 'any');
    expect(stagesOf(1).getByLabelText(/^Set \d+ drop 1 weight in lbs$/)).toHaveAttribute('step', 'any');
  });

  it('shows the API’s own message for stages that don’t hold together', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    const stages = stagesOf(1);
    await user.click(stages.getByRole('button', { name: /^Add a drop to set \d+$/ }));
    await user.clear(stages.getByLabelText(/^Set \d+ drop 1 weight in lbs$/));
    await user.type(stages.getByLabelText(/^Set \d+ drop 1 weight in lbs$/), '200');
    await user.type(stages.getByLabelText(/^Set \d+ drop 1 reps$/), '6');
    await user.click(within(setRow(1)).getByRole('button', { name: /^Log set \d+$/ }));

    expect(within(setRow(1)).getByText('Drop 1 must be lighter than the weight before it.')).toBeInTheDocument();
    expect(mockCreateLiftRecord).not.toHaveBeenCalled();
  });

  // The focused add or remove button can go with the change, so focus moves somewhere it can stay.
  it('moves focus to a new stage’s reps, then to the stage before once one is removed, then to the add button', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);
    const stages = stagesOf(1);

    await user.click(stages.getByRole('button', { name: /^Add a drop to set \d+$/ }));
    expect(document.activeElement).toBe(stages.getByLabelText(/^Set \d+ drop 1 reps$/));
    await user.click(stages.getByRole('button', { name: /^Add a drop to set \d+$/ }));
    expect(document.activeElement).toBe(stages.getByLabelText(/^Set \d+ drop 2 reps$/));
    await user.type(stages.getByLabelText(/^Set \d+ drop 2 reps$/), '8');

    // Removing a stage moves focus to the stage before it.
    await user.click(stages.getByRole('button', { name: /^Remove drop 2 of set \d+$/ }));
    expect(document.activeElement).toBe(stages.getByLabelText(/^Set \d+ drop 1 reps$/));
    // Removing the first moves it to the stage after, now drop 1, which keeps its reps.
    await user.click(stages.getByRole('button', { name: /^Add a drop to set \d+$/ }));
    await user.type(stages.getByLabelText(/^Set \d+ drop 2 reps$/), '8');
    await user.click(stages.getByRole('button', { name: /^Remove drop 1 of set \d+$/ }));
    expect(stages.getByLabelText(/^Set \d+ drop 1 reps$/)).toHaveValue(8);
    expect(document.activeElement).toBe(stages.getByLabelText(/^Set \d+ drop 1 reps$/));

    await user.click(stages.getByRole('button', { name: /^Remove drop 1 of set \d+$/ }));
    expect(document.activeElement).toBe(stages.getByRole('button', { name: /^Add a drop to set \d+$/ }));
  });

  it('logs a set with no stages as it always did', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);
    mockCreateLiftRecord.mockResolvedValueOnce(record(1));
    await user.click(within(setRow(1)).getByRole('button', { name: /^Log set \d+$/ }));

    const sent = mockCreateLiftRecord.mock.calls[0]?.[1];
    expect(sent).not.toHaveProperty('setStyle');
    expect(sent).not.toHaveProperty('stages');
  });
});

describe('WorkoutLogger — a planned staged set (#1741)', () => {
  it('opens with the plan’s stages filled in, a stage of as many as possible left blank', () => {
    const workingSets: WorkingSetData[] = [
      sets(2)[0] as WorkingSetData,
      {
        setNum: 2,
        totalLoad: 185,
        reps: 8,
        amrap: false,
        stagePlan: {
          setStyle: 'rest_pause',
          stages: [
            { weight: 185, reps: 3, restSeconds: 20 },
            { weight: 185, reps: null, restSeconds: 20 },
          ],
        },
      },
    ];
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets })] })} />);

    const stages = stagesOf(2);
    expect(stages.getAllByText('185 lbs ×')).toHaveLength(2);
    expect(stages.getByLabelText(/^Set \d+ rest-pause 1 reps$/)).toHaveValue(3);
    expect(stages.getByLabelText(/^Set \d+ rest-pause 2 reps$/)).toHaveValue(null);
    expect(stages.getAllByText('after 20 s rest,')).toHaveLength(2);
    expect(stages.getByRole('button', { name: /^Add a rest-pause to set \d+$/ })).toBeInTheDocument();
    expect(stages.queryByRole('button', { name: /^Add a drop to set \d+$/ })).not.toBeInTheDocument();
    // The set without a plan opens with none.
    expect(stagesOf(1).queryByLabelText(/^Set \d+ drop 1 weight in lbs$/)).not.toBeInTheDocument();
  });

  it('offers a bodyweight lift’s planned drops as added load, as the set’s own weight is', () => {
    const workingSets: WorkingSetData[] = [
      {
        setNum: 1,
        totalLoad: 200,
        reps: 8,
        amrap: false,
        stagePlan: { setStyle: 'drop', stages: [{ weight: 195, reps: null }, { weight: 190, reps: null }] },
      },
    ];
    render(
      <WorkoutLogger
        {...makeProps({
          lifts: [makeLift({ lift: 'Dip', isBodyweightComponent: true, workingSets })],
          hasBodyweightComponent: true,
          initialBodyWeight: 180,
        })}
      />,
    );

    expect(within(setRow(1)).getByLabelText(/^Set \d+ added weight in lbs$/)).toHaveValue(20);
    expect(stagesOf(1).getByLabelText(/^Set \d+ drop 1 weight in lbs$/)).toHaveValue(15);
    expect(stagesOf(1).getByLabelText(/^Set \d+ drop 2 weight in lbs$/)).toHaveValue(10);
  });

  // With no weigh-in the page plans the drops without the body weight, cutting the whole load; the
  // one entered at the gate re-plans them, so they cut only the added load.
  it('re-plans a bodyweight lift’s drops from the body weight entered at the gate', async () => {
    const user = userEvent.setup();
    jest.mocked(recordBodyWeight).mockResolvedValue(undefined);
    const spec: LiftingProgramSpecResponse = {
      week: 1, lift: 'Dip', order: 1, offset: 0, increment: 5, sets: 1, reps: 8, amrap: false,
      warmUpPct: '', wtDecrementPct: 0, activation: '',
      lastSet: { style: 'drop', stages: 2, reps: null, dropPct: 25, rule: 'first' },
    };
    const workingSets: WorkingSetData[] = [
      {
        setNum: 1,
        totalLoad: 200,
        reps: 8,
        amrap: false,
        stagePlan: { setStyle: 'drop', stages: [{ weight: 150, reps: null }, { weight: 115, reps: null }] },
      },
    ];
    render(
      <WorkoutLogger
        {...makeProps({
          lifts: [makeLift({ lift: 'Dip', isBodyweightComponent: true, workingSets, plan: { spec, liftMax: 200 } })],
          hasBodyweightComponent: true,
          initialBodyWeight: null,
        })}
      />,
    );

    await user.type(screen.getByLabelText('Body weight (lbs)'), '180');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    // 20 added: 20 × 0.75 = 15, then 11.25 → 10.
    expect(await within(setRow(1)).findByLabelText(/^Set \d+ added weight in lbs$/)).toHaveValue(20);
    expect(stagesOf(1).getByLabelText(/^Set \d+ drop 1 weight in lbs$/)).toHaveValue(15);
    expect(stagesOf(1).getByLabelText(/^Set \d+ drop 2 weight in lbs$/)).toHaveValue(10);
  });

  // A page loaded directly is rendered on the server and hydrated in the browser, which numbers the
  // planned stages again: the browser's stage ids aren't the server's, so they must stay out of the HTML.
  it('moves focus after removing a planned stage on a server-rendered page, with no hydration mismatch', async () => {
    const workingSets: WorkingSetData[] = [
      {
        setNum: 1,
        totalLoad: 200,
        reps: 5,
        amrap: false,
        stagePlan: { setStyle: 'drop', stages: [{ weight: 190, reps: 6 }, { weight: 180, reps: null }] },
      },
    ];
    const props = makeProps({ lifts: [makeLift({ workingSets })] });
    const container = document.body.appendChild(document.createElement('div'));
    container.innerHTML = renderToString(<WorkoutLogger {...props} />);
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(<WorkoutLogger {...props} />, { container, hydrate: true });
      const user = userEvent.setup();
      const stages = stagesOf(1);

      await user.click(stages.getByRole('button', { name: /^Remove drop 2 of set \d+$/ }));
      expect(document.activeElement).toBe(stages.getByLabelText(/^Set \d+ drop 1 reps$/));
      const hydrationErrors = consoleError.mock.calls.filter((args) => /hydrat/i.test(args.map(String).join(' ')));
      expect(hydrationErrors).toEqual([]);
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe('WorkoutLogger — a logged staged set (#1741)', () => {
  const staged = record(1, {
    weight: 225,
    reps: 8,
    setStyle: 'drop',
    stages: [
      { weight: 185, reps: 6 },
      { weight: 135, reps: 8 },
    ],
  });

  function renderLogged() {
    const workingSets: WorkingSetData[] = [{ setNum: 1, totalLoad: 225, reps: 8, amrap: false, existing: staged }, sets(2)[1] as WorkingSetData];
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets })] })} />);
  }

  it('shows its stages after the set in its row', () => {
    renderLogged();
    expect(within(setRow(1)).getByText(/225 lbs × 8, then 185 lbs × 6, 135 lbs × 8/)).toBeInTheDocument();
  });

  it('puts an AMRAP set’s tag on the set, before its stages', () => {
    const workingSets: WorkingSetData[] = [
      { setNum: 1, totalLoad: 225, reps: 8, amrap: true, existing: staged },
      sets(2)[1] as WorkingSetData,
    ];
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets })] })} />);
    expect(within(setRow(1)).getByText('225 lbs × 8 (AMRAP), then 185 lbs × 6, 135 lbs × 8')).toBeInTheDocument();
  });

  it('opens a live edit form for a set just logged, and again just after saving it', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);
    mockCreateLiftRecord.mockResolvedValueOnce(record(1));
    await user.click(within(setRow(1)).getByRole('button', { name: /^Log set \d+$/ }));
    await user.click(await screen.findByRole('button', { name: 'Edit set 1' }));

    expect(within(setRow(1)).getByLabelText(/^Set \d+ weight in lbs$/)).toBeEnabled();
    expect(within(setRow(1)).getByRole('button', { name: /^Save set \d+$/ })).toBeEnabled();

    mockUpdateLiftRecord.mockResolvedValueOnce(record(1, { reps: 6 }));
    await user.click(within(setRow(1)).getByRole('button', { name: /^Save set \d+$/ }));
    await user.click(await screen.findByRole('button', { name: 'Edit set 1' }));
    expect(within(setRow(1)).getByRole('button', { name: /^Save set \d+$/ })).toBeEnabled();
  });

  it('shows a rest-pause stage’s rest', () => {
    const workingSets: WorkingSetData[] = [
      {
        setNum: 1,
        totalLoad: 185,
        reps: 8,
        amrap: false,
        existing: record(1, { weight: 185, reps: 8, setStyle: 'rest_pause', stages: [{ weight: 185, reps: 3, restSeconds: 15 }] }),
      },
      sets(2)[1] as WorkingSetData,
    ];
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets })] })} />);
    expect(within(setRow(1)).getByText(/185 lbs × 8, then 185 lbs × 3 after 15 s/)).toBeInTheDocument();
  });

  it('loads its stages to edit and saves them back', async () => {
    const user = userEvent.setup();
    renderLogged();
    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));

    const stages = stagesOf(1);
    expect(stages.getByLabelText(/^Set \d+ drop 1 weight in lbs$/)).toHaveValue(185);
    expect(stages.getByLabelText(/^Set \d+ drop 2 reps$/)).toHaveValue(8);
    await user.clear(stages.getByLabelText(/^Set \d+ drop 2 reps$/));
    await user.type(stages.getByLabelText(/^Set \d+ drop 2 reps$/), '10');
    mockUpdateLiftRecord.mockResolvedValueOnce({ ...staged, stages: [{ weight: 185, reps: 6 }, { weight: 135, reps: 10 }] });
    await user.click(within(setRow(1)).getByRole('button', { name: /^Save set \d+$/ }));

    expect(mockUpdateLiftRecord).toHaveBeenCalledWith(
      '5-3-1',
      'rec-1',
      expect.objectContaining({
        weight: 225,
        reps: 8,
        setStyle: 'drop',
        stages: [
          { weight: 185, reps: 6 },
          { weight: 135, reps: 10 },
        ],
      }),
      undefined,
    );
    expect(await within(setRow(1)).findByText(/then 185 lbs × 6, 135 lbs × 10/)).toBeInTheDocument();
  });

  // A rest-pause stage is at the set's weight, so correcting the set's weight corrects its stages.
  it("saves a logged rest-pause set's stages at the set's edited weight", async () => {
    const user = userEvent.setup();
    const restPause = record(1, {
      weight: 185,
      reps: 8,
      setStyle: 'rest_pause',
      stages: [
        { weight: 185, reps: 3, restSeconds: 15 },
        { weight: 185, reps: 2, restSeconds: 15 },
      ],
    });
    const workingSets: WorkingSetData[] = [
      { setNum: 1, totalLoad: 185, reps: 8, amrap: false, existing: restPause },
      sets(2)[1] as WorkingSetData,
    ];
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets })] })} />);
    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));

    const weight = within(setRow(1)).getByLabelText(/^Set \d+ weight in lbs$/);
    await user.clear(weight);
    await user.type(weight, '190');
    mockUpdateLiftRecord.mockResolvedValueOnce(restPause);
    await user.click(within(setRow(1)).getByRole('button', { name: /^Save set \d+$/ }));

    expect(mockUpdateLiftRecord).toHaveBeenCalledWith(
      '5-3-1',
      'rec-1',
      expect.objectContaining({
        weight: 190,
        setStyle: 'rest_pause',
        stages: [
          { weight: 190, reps: 3, restSeconds: 15 },
          { weight: 190, reps: 2, restSeconds: 15 },
        ],
      }),
      undefined,
    );
  });

  it('sends no style and no stages once every stage is removed', async () => {
    const user = userEvent.setup();
    renderLogged();
    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    await user.click(stagesOf(1).getByRole('button', { name: /^Remove drop 2 of set \d+$/ }));
    await user.click(stagesOf(1).getByRole('button', { name: /^Remove drop 1 of set \d+$/ }));
    // A set of one stage can be either style again.
    expect(stagesOf(1).getByRole('button', { name: /^Add a rest-pause to set \d+$/ })).toBeInTheDocument();
    mockUpdateLiftRecord.mockResolvedValueOnce(record(1, { weight: 225, reps: 8 }));
    await user.click(within(setRow(1)).getByRole('button', { name: /^Save set \d+$/ }));

    expect(mockUpdateLiftRecord).toHaveBeenCalledWith(
      '5-3-1',
      'rec-1',
      expect.objectContaining({ setStyle: null, stages: null }),
      undefined,
    );
  });
});

// The Skip button ("Skip set N today") takes a set off today's list (#1579). It was "Drop set N",
// which beside "Add a drop" read as making a drop set, so "drop" now belongs to drop sets only (#1804).
describe('WorkoutLogger — stage button names (#1741, #1804)', () => {
  it('names the new buttons without "drop set", and only a drop set’s controls say "drop"', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);
    await user.click(stagesOf(1).getByRole('button', { name: /^Add a drop to set \d+$/ }));

    expect(screen.getAllByRole('button', { name: /^Add a drop to set \d+$/ })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: /^Add a rest-pause to set \d+$/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^Remove drop 1 of set \d+$/ })).toBeInTheDocument();
    // Every button in the logger, by its accessible name and its visible text: only Add a drop
    // ("Add a drop to set N", showing "Add a drop") and a drop's Remove ("Remove drop 1 of set N",
    // showing "Remove drop 1", #2637) say "drop".
    const buttons = screen.getAllByRole('button');
    const names = buttons.map((b) => b.getAttribute('aria-label') ?? b.textContent ?? '');
    const texts = buttons.map((b) => b.textContent ?? '');
    expect(names.filter((name) => /drop/i.test(name)).every((name) => /^(Add a drop to set \d+|Remove drop \d+ of set \d+)$/.test(name))).toBe(true);
    expect(texts.filter((text) => /drop/i.test(text)).every((text) => /^(\+? ?Add a drop|Remove drop \d+)$/.test(text.trim()))).toBe(true);
    expect(screen.getAllByRole('button', { name: /^Skip set \d+ today$/ })).toHaveLength(2);
  });
});

// A stage row said "Stage 2", which didn't tell a lifter it was the drop they had added (#2637).
describe('WorkoutLogger — stage row names (#2637)', () => {
  it('labels a drop’s rows Drop 1, Drop 2, in their text and their controls’ names', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);
    const stages = stagesOf(1);
    await user.click(stages.getByRole('button', { name: /^Add a drop to set \d+$/ }));
    await user.click(stages.getByRole('button', { name: /^Add a drop to set \d+$/ }));

    expect(stages.getByText('Drop 1')).toBeInTheDocument();
    expect(stages.getByText('Drop 2')).toBeInTheDocument();
    expect(stages.getByLabelText(/^Set \d+ drop 2 weight in lbs$/)).toBeInTheDocument();
    expect(stages.getByLabelText(/^Set \d+ drop 2 reps$/)).toBeInTheDocument();
    expect(stages.getByRole('button', { name: /^Remove drop 2 of set \d+$/ })).toHaveTextContent(/^Remove drop 2$/);
    expect(stages.queryByText(/stage \d/i)).not.toBeInTheDocument();
  });

  it('labels a rest-pause’s rows Rest-pause 1, in its text and its controls’ names', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);
    const stages = stagesOf(1);
    await user.click(stages.getByRole('button', { name: /^Add a rest-pause to set \d+$/ }));

    expect(stages.getByText('Rest-pause 1')).toBeInTheDocument();
    expect(stages.getByLabelText(/^Set \d+ rest-pause 1 reps$/)).toBeInTheDocument();
    expect(stages.getByRole('button', { name: /^Remove rest-pause 1 of set \d+$/ })).toHaveTextContent(/^Remove rest-pause 1$/);
    expect(stages.queryByText(/stage \d/i)).not.toBeInTheDocument();
  });
});

// Add a rest-pause "isn't explained" (#2673): the non-cycle page's hint, said once for the lift.
describe('WorkoutLogger — what a drop and a rest-pause are (#2673)', () => {
  const HINT =
    'Add a drop or a rest-pause to the set you’re logging: a drop is more reps at a lighter weight, a rest-pause more reps at the same weight after a short rest. A set takes drops or rest-pauses, not both. For a saved set, use its Edit.';

  it('says it once under the lift, as every set’s stage controls’ description', () => {
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets: sets(3) })] })} />);

    expect(screen.getAllByText(HINT)).toHaveLength(1);
    for (const n of [1, 2, 3]) expect(screen.getByRole('group', { name: `Set ${n} stages` })).toHaveAccessibleDescription(HINT);
  });

  it('says it for an edit of a logged set', async () => {
    const user = userEvent.setup();
    const lift = makeLift({ workingSets: sets(2).map((s) => (s.setNum === 1 ? { ...s, existing: record(1) } : s)) });
    render(<WorkoutLogger {...makeProps({ lifts: [lift] })} />);

    await user.click(screen.getByRole('button', { name: /^Edit set 1/ }));
    expect(screen.getByRole('group', { name: 'Set 1 stages' })).toHaveAccessibleDescription(HINT);
  });

  it('is not shown on a workout with every set logged', () => {
    const lift = makeLift({ workingSets: sets(2).map((s) => ({ ...s, existing: record(s.setNum) })) });
    render(<WorkoutLogger {...makeProps({ isReadOnly: true, lifts: [lift] })} />);

    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
  });
});

describe('WorkoutLogger — stages typed, then the page left (#2293)', () => {
  it('shows them again on return, and not once the set is logged', async () => {
    const user = userEvent.setup();
    const first = render(<WorkoutLogger {...makeProps()} />);
    await user.click(stagesOf(1).getByRole('button', { name: /^Add a drop to set \d+$/ }));
    await user.type(stagesOf(1).getByLabelText(/^Set \d+ drop 1 reps$/), '6');
    first.unmount();

    const second = render(<WorkoutLogger {...makeProps()} />);
    expect(stagesOf(1).getByLabelText(/^Set \d+ drop 1 weight in lbs$/)).toHaveValue(190);
    expect(stagesOf(1).getByLabelText(/^Set \d+ drop 1 reps$/)).toHaveValue(6);
    expect(stagesOf(2).queryByLabelText(/^Set \d+ drop 1 reps$/)).not.toBeInTheDocument();

    const saved = record(1, { setStyle: 'drop', stages: [{ weight: 190, reps: 6 }] });
    mockCreateLiftRecord.mockResolvedValueOnce(saved);
    await user.click(within(setRow(1)).getByRole('button', { name: /^Log set \d+$/ }));
    expect(await within(setRow(1)).findByText(/then 190 lbs × 6/)).toBeInTheDocument();
    second.unmount();

    render(<WorkoutLogger {...makeProps()} />);
    expect(stagesOf(1).queryByLabelText(/^Set \d+ drop 1 reps$/)).not.toBeInTheDocument();
  });

  it('shows the ones typed before the page had the macrocycle’s id (#1198)', async () => {
    const user = userEvent.setup();
    const first = render(<WorkoutLogger {...makeProps()} />);
    await user.click(stagesOf(1).getByRole('button', { name: /^Add a drop to set \d+$/ }));
    await user.type(stagesOf(1).getByLabelText(/^Set \d+ drop 1 reps$/), '6');
    first.unmount();

    render(<WorkoutLogger {...makeProps({ macrocycleId: 'mc-a' })} />);
    expect(stagesOf(1).getByLabelText(/^Set \d+ drop 1 reps$/)).toHaveValue(6);
  });

  it('opens with the plan when what is saved is not stages', () => {
    const first = render(<WorkoutLogger {...makeProps()} />);
    first.unmount();
    window.localStorage.setItem(`${buildDraftKey('5-3-1', 1, 1, 'Back Squat', 1)}:stages`, '{"setStyle":"drop","stages":[{"reps":6}]}');

    render(<WorkoutLogger {...makeProps()} />);
    expect(stagesOf(1).queryByLabelText(/^Set \d+ drop 1 reps$/)).not.toBeInTheDocument();
  });
});
