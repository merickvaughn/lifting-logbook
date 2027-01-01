import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@/lib/__tests__/fastUserEvent';
import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import type { LiftingProgramSpecResponse, LiftModificationResponse, LiftRecordResponse, MissingTrainingMaxResponse } from '@lifting-logbook/types';
import WorkoutLogger, { MISSING_MAX_READ_TIMEOUT_MS } from './WorkoutLogger';
import type { LiftData, WorkingSetData, WorkoutLoggerProps } from './types';
import {
  createLiftModification,
  createLiftRecord,
  deleteLiftRecord,
  endWorkout,
  fetchLiftModifications,
  fetchLiftModificationsByLift,
  dismissMissingTrainingMax,
  fetchMissingTrainingMaxes,
  updateTrainingMaxes,
  recordBodyWeight,
  deleteBodyWeight,
  fetchBodyWeights,
  rescheduleWorkout,
  updateLiftRecord,
} from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { buildDraftKey, buildModificationsDraftKey } from './workoutDraftStorage';
import { promptWeighInKey, readPromptWeighIn, writePromptWeighIn } from './WeighInMoveOffer';
import { ApiClientError } from '@lifting-logbook/api-client';
import { browserNavigation } from '@/lib/macrocycleUrl';
import { UNLOGGED_MOVE_DELAY_MS } from './useWorkoutDate';
import { localToday } from '@/lib/calendarDay';

// jest.mock is hoisted above the imports, so `createLiftRecord`/`recordBodyWeight`
// resolve to the jest.fn() mocks below.
const mockPush = jest.fn();
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));

jest.mock('@/lib/client-api', () => ({
  endWorkout: jest.fn(() => Promise.resolve()),
  createLiftRecord: jest.fn(),
  updateLiftRecord: jest.fn(),
  deleteLiftRecord: jest.fn(),
  recordBodyWeight: jest.fn(),
  deleteBodyWeight: jest.fn(),
  fetchBodyWeights: jest.fn(),
  rescheduleWorkout: jest.fn(),
  fetchLiftModifications: jest.fn(),
  fetchLiftModificationsByLift: jest.fn(),
  createLiftModification: jest.fn(),
  fetchMissingTrainingMaxes: jest.fn(),
  updateTrainingMaxes: jest.fn(),
  dismissMissingTrainingMax: jest.fn(),
  undismissMissingTrainingMax: jest.fn(),
}));

// Wrapped, not replaced: the #783 tests below check what the real helper writes to the console.
jest.mock('@/lib/log-client-error', () => {
  const actual = jest.requireActual<typeof import('@/lib/log-client-error')>('@/lib/log-client-error');
  return { ...actual, logClientError: jest.fn(actual.logClientError) };
});

// Only the browser navigation is replaced: jsdom can't navigate, and the tests check where the
// real `followMovedMacrocycle` sends the page.
let mockAssign: jest.SpyInstance<void, [string]>;
beforeEach(() => {
  mockAssign = jest.spyOn(browserNavigation, 'assign').mockImplementation(() => undefined);
});
afterEach(() => {
  mockAssign.mockRestore();
});

const mockCreateLiftRecord = createLiftRecord as jest.MockedFunction<typeof createLiftRecord>;
const mockRecordBodyWeight = recordBodyWeight as jest.MockedFunction<typeof recordBodyWeight>;
const mockUpdateLiftRecord = updateLiftRecord as jest.MockedFunction<typeof updateLiftRecord>;
const mockFetchLiftModifications = fetchLiftModifications as jest.MockedFunction<typeof fetchLiftModifications>;
const mockFetchLiftModificationsByLift = jest.mocked(fetchLiftModificationsByLift);
const mockCreateLiftModification = createLiftModification as jest.MockedFunction<typeof createLiftModification>;
const mockLogClientError = logClientError as jest.MockedFunction<typeof logClientError>;
const mockFetchMissingTrainingMaxes = jest.mocked(fetchMissingTrainingMaxes);
const mockUpdateTrainingMaxes = jest.mocked(updateTrainingMaxes);
const mockDismissMissingTrainingMax = jest.mocked(dismissMissingTrainingMax);

function makeLift(overrides: Partial<LiftData> = {}): LiftData {
  return {
    lift: 'Back Squat',
    isBodyweightComponent: false,
    warmUpSets: [],
    workingSets: [{ setNum: 1, totalLoad: 100, reps: 5, amrap: false }],
    ...overrides,
  };
}

function makeProps(overrides: Partial<WorkoutLoggerProps> = {}): WorkoutLoggerProps {
  return {
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-07-08',
    lifts: [makeLift()],
    hasBodyweightComponent: false,
    isReadOnly: false,
    initialBodyWeight: null,
    unit: 'lbs',
    ownMaxes: {},
    ...overrides,
  };
}

/** Logging a workout's last set opens the overview and finish view (#3393): back to the lift. */
async function backToLift(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Switch to per-lift view' }));
}

const LOGGED: LiftRecordResponse = {
  id: 'rec-1',
  program: '5-3-1',
  macrocycleNum: 1,
  workoutNum: 1,
  date: '2026-07-08',
  lift: 'Back Squat',
  setNum: 1,
  weight: 225,
  reps: 5,
  notes: '',
};

beforeEach(() => {
  jest.clearAllMocks();
  // No modifications unless a test says otherwise.
  mockFetchLiftModifications.mockResolvedValue([]);
  // No lift is missing a training max unless a test says otherwise (#1272).
  mockFetchMissingTrainingMaxes.mockResolvedValue([]);
  // A changed date moves an unlogged workout (#2971); the move succeeds unless a test says otherwise.
  jest.mocked(rescheduleWorkout).mockResolvedValue(undefined);
  // The page load reads every lift in one request (#1242). By default it answers each lift with
  // what the single-lift read would, so a test sets a lift's list once for the load and the
  // refresh alike; one failed lift fails the whole request, as one failed response would.
  mockFetchLiftModificationsByLift.mockImplementation(async (lifts) =>
    Object.fromEntries(await Promise.all(lifts.map(async (lift) => [lift, await mockFetchLiftModifications(lift)]))),
  );
  // Several tests below share the default program/macrocycle/workout/lift/set identity
  // from makeProps()/makeLift() and would otherwise leak drafts across tests.
  window.localStorage.clear();
  // The missing-id reload records its page here, which would stop a later test's reload.
  window.sessionStorage.clear();
});

describe('WorkoutLogger — a complex slot (#1495, #1496)', () => {
  it('shows the complex on a card to log it, with its lifts, working weights and limiting lift', () => {
    render(
      <WorkoutLogger
        {...makeProps({
          complexes: [
            {
              complex: {
                found: true,
                name: 'Bear',
                components: [
                  { lift: 'Deadlift', reps: 1, name: 'Deadlift' },
                  { lift: 'Front Squat', reps: 2, name: 'Front Squat' },
                ],
                limitingLift: 'Front Squat',
                missing: [],
              },
              tm: 150,
              workWeights: [150, 105],
              ordinal: 0,
              logged: [],
              timerAvailable: true,
            },
          ],
        })}
      />,
    );

    const section = within(screen.getByRole('region', { name: 'Complexes' }));
    // The section heads its complexes: an h2, then an h3 for each.
    expect(section.getByRole('heading', { level: 2, name: 'Complexes' })).toBeInTheDocument();
    expect(section.getByRole('heading', { level: 3, name: 'Bear' })).toBeInTheDocument();
    expect(section.getByText('Front Squat × 2')).toBeInTheDocument();
    expect(section.getByText('Weights come from Front Squat’s training max (150 lbs), the lowest of its lifts')).toBeInTheDocument();
    expect(section.getByText('Planned: round 1 at 150 lbs, round 2 at 105 lbs')).toBeInTheDocument();
    // Logged on its card (#1496), tested in ComplexCard.test.tsx.
    expect(section.getByRole('button', { name: 'Add a round of Bear' })).toBeInTheDocument();
  });
});

describe('WorkoutLogger — what a screen reader is told (#1877)', () => {
  const BEAR_SLOT = {
    complex: {
      found: true,
      name: 'Bear',
      components: [{ lift: 'Deadlift', reps: 1, name: 'Deadlift' }],
      limitingLift: 'Deadlift',
      missing: [],
    },
    tm: 150,
    workWeights: [150],
    ordinal: 0,
    logged: [],
    timerAvailable: true,
  };

  it('says a set is logged, and announces logging it', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue(LOGGED);
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    // Its only set: the overview and finish view says it (#3393).
    const said = await screen.findByText('Logged Back Squat, set 1. Every lift is logged, ready to finish.');
    expect(said.closest('[aria-live]')).not.toBeNull();
    await backToLift(user);
    // The row's text a screen reader reads, the check mark hidden: "Set 1 Logged: 225 lbs × 5".
    const row = screen.getByText('Logged:').closest('li');
    expect(row).toHaveTextContent(/Logged: 225 lbs × 5/);
    expect(screen.getByText('✓')).toHaveAttribute('aria-hidden', 'true');
  });

  it('has no empty status for a screen reader to land on before anything happens (#1945)', () => {
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift(), makeLift({ lift: 'Deadlift' })] })} />);
    expect(screen.queryAllByRole('status')).toHaveLength(0);
  });

  it('names the next-lift button by where it goes, and marks the current dot', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift(), makeLift({ lift: 'Deadlift' })] })} />);
    const nav = within(screen.getByRole('navigation', { name: 'Lift navigation' }));

    expect(nav.getByRole('button', { name: 'Go to Back Squat' })).toHaveAttribute('aria-current', 'true');
    await user.click(screen.getByRole('button', { name: 'Next: Deadlift' }));
    expect(nav.getByRole('button', { name: 'Go to Deadlift' })).toHaveAttribute('aria-current', 'true');
    expect(nav.getByRole('button', { name: 'Go to Back Squat' })).not.toHaveAttribute('aria-current');
  });

  it('heads the warm-up and working sets', () => {
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ warmUpSets: [{ totalLoad: 45, reps: 5 }] })] })} />);

    expect(screen.getByRole('heading', { level: 3, name: 'Warm-up sets' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Working sets' })).toBeInTheDocument();
  });

  it('reaches a complex through the lift navigation, and from the last lift’s next button', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps({ complexes: [BEAR_SLOT] })} />);
    const heading = screen.getByRole('heading', { level: 3, name: 'Bear' });
    const nav = within(screen.getByRole('navigation', { name: 'Lift navigation' }));

    await user.click(nav.getByRole('button', { name: 'Go to Bear, complex' }));
    expect(heading).toHaveFocus();
    // The current mark moves with the lifter, and nothing is next after the last complex.
    expect(nav.getByRole('button', { name: 'Go to Bear, complex' })).toHaveAttribute('aria-current', 'true');
    expect(nav.getByRole('button', { name: 'Go to Back Squat' })).not.toHaveAttribute('aria-current');
    expect(screen.queryByRole('button', { name: /^Next:/ })).not.toBeInTheDocument();

    await user.click(nav.getByRole('button', { name: 'Go to Back Squat' }));
    expect(nav.getByRole('button', { name: 'Go to Back Squat' })).toHaveAttribute('aria-current', 'true');
    await user.click(screen.getByRole('button', { name: 'Next: Bear, complex' }));
    expect(heading).toHaveFocus();
  });

  it('has a back button only once there is somewhere to go back to (#2880)', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift(), makeLift({ lift: 'Deadlift' })] })} />);
    const nav = within(screen.getByRole('navigation', { name: 'Lift navigation' }));

    expect(screen.queryByRole('button', { name: /^Previous:/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next: Deadlift' }));
    await user.click(screen.getByRole('button', { name: 'Previous: Back Squat' }));
    expect(nav.getByRole('button', { name: 'Go to Back Squat' })).toHaveAttribute('aria-current', 'true');
    expect(screen.queryByRole('button', { name: /^Previous:/ })).not.toBeInTheDocument();
  });

  it('goes back from a complex to the one before it, and from the first to the last lift (#2880)', async () => {
    const user = userEvent.setup();
    const wolf = { ...BEAR_SLOT, complex: { ...BEAR_SLOT.complex, name: 'Wolf' }, ordinal: 1 };
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift(), makeLift({ lift: 'Deadlift' })], complexes: [BEAR_SLOT, wolf] })} />);
    const nav = within(screen.getByRole('navigation', { name: 'Lift navigation' }));

    await user.click(nav.getByRole('button', { name: 'Go to Wolf, complex' }));
    await user.click(screen.getByRole('button', { name: 'Previous: Bear, complex' }));
    expect(screen.getByRole('heading', { level: 3, name: 'Bear' })).toHaveFocus();
    expect(nav.getByRole('button', { name: 'Go to Bear, complex' })).toHaveAttribute('aria-current', 'true');

    await user.click(screen.getByRole('button', { name: 'Previous: Deadlift' }));
    expect(nav.getByRole('button', { name: 'Go to Deadlift' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('heading', { level: 2, name: 'Deadlift' })).toHaveFocus();
  });
});

describe('WorkoutLogger — weight-unit display preference', () => {
  it('renders planned warm-up and working-set weights converted to the preferred unit', () => {
    render(
      <WorkoutLogger
        {...makeProps({
          unit: 'kg',
          isReadOnly: true,
          lifts: [
            makeLift({
              warmUpSets: [{ reps: 5, totalLoad: 95 }],
              workingSets: [{ setNum: 1, totalLoad: 100, reps: 5, amrap: false }],
            }),
          ],
        })}
      />,
    );

    // 95 lbs -> 43.09 kg (warm-up), 100 lbs -> 45.36 kg (working set).
    expect(screen.getByText(/43\.09 kg/)).toBeInTheDocument();
    expect(screen.getByText(/45\.36 kg/)).toBeInTheDocument();
  });

  it('renders a logged set summary in the preferred unit', () => {
    render(
      <WorkoutLogger
        {...makeProps({
          unit: 'kg',
          lifts: [
            makeLift({
              workingSets: [
                { setNum: 1, totalLoad: 100, reps: 5, amrap: false, existing: LOGGED },
              ],
            }),
          ],
        })}
      />,
    );

    // LOGGED.weight is 225 lbs -> 102.06 kg.
    expect(screen.getByText(/102\.06 kg/)).toBeInTheDocument();
  });

  it('leaves lbs display byte-identical and shows no conversion hint for lbs users', () => {
    const { container } = render(
      <WorkoutLogger
        {...makeProps({
          unit: 'lbs',
          lifts: [makeLift({ warmUpSets: [{ reps: 5, totalLoad: 95 }] })],
        })}
      />,
    );

    expect(screen.getByText(/95 lbs/)).toBeInTheDocument();
    // No approximate-conversion hint is rendered when the display unit is lbs.
    expect(container.textContent).not.toContain('≈');
  });

  it('logs the weight in lbs, unchanged by the kg display preference', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue(LOGGED);
    render(<WorkoutLogger {...makeProps({ unit: 'kg' })} />);

    const weightInput = screen.getByLabelText(/^Set \d+ weight in lbs$/);
    await user.clear(weightInput);
    await user.type(weightInput, '225');

    // A read-only kg hint is shown, but the editable value itself stays in lbs.
    expect(screen.getByText(/≈ 102\.06 kg/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(1));
    // The submitted weight is the lbs number the user typed — never the kg display value.
    expect(mockCreateLiftRecord).toHaveBeenCalledWith(
      '5-3-1',
      expect.objectContaining({ weight: 225, reps: 5, setNum: 1, lift: 'Back Squat' }),
      undefined,
      expect.any(String),
    );
  });

  // Typing into a clicked field added to its number, so 300 typed over 300 logged 300300 (#2466).
  it('replaces the filled-in weight and reps with what is typed, without clearing them first', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue(LOGGED);
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByLabelText('Set 1 weight in lbs'));
    await user.keyboard('225');
    await user.click(screen.getByLabelText('Set 1 reps'));
    await user.keyboard('3');
    await user.click(screen.getByRole('button', { name: 'Log set 1' }));

    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(1));
    expect(mockCreateLiftRecord.mock.calls[0]?.[1]).toMatchObject({ weight: 225, reps: 3 });
  });

  it('saves body weight in the preferred unit', async () => {
    const user = userEvent.setup();
    mockRecordBodyWeight.mockResolvedValue(undefined);
    render(
      <WorkoutLogger
        {...makeProps({
          unit: 'kg',
          hasBodyweightComponent: true,
          initialBodyWeight: null,
          lifts: [
            makeLift({
              lift: 'Chin-up',
              isBodyweightComponent: true,
              workingSets: [{ setNum: 1, totalLoad: 100, reps: 5, amrap: false }],
            }),
          ],
        })}
      />,
    );

    const bwInput = screen.getByLabelText('Body weight (kg)');
    await user.type(bwInput, '80');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(mockRecordBodyWeight).toHaveBeenCalledTimes(1));
    // Persisted in the entered (preferred) unit — body-weight records store a per-record unit.
    expect(mockRecordBodyWeight).toHaveBeenCalledWith({ date: '2026-07-08', weight: 80, unit: 'kg' });
  });

  it('rounds the bodyweight-component added-weight default (no float-precision artifact)', () => {
    render(
      <WorkoutLogger
        {...makeProps({
          // Body weight already recorded in lbs (page.tsx normalizes from the stored unit,
          // so this value is a kg-derived conversion carrying float noise); gate is skipped.
          initialBodyWeight: 176.3699237,
          hasBodyweightComponent: true,
          lifts: [
            makeLift({
              lift: 'Chin-up',
              isBodyweightComponent: true,
              workingSets: [{ setNum: 1, totalLoad: 200, reps: 5, amrap: false }],
            }),
          ],
        })}
      />,
    );

    // 200 - 176.3699237 = 23.6300763… -> rounded to 23.63, never a raw float like 23.630076300000013.
    expect(screen.getByLabelText(/^Set \d+ added weight in lbs$/)).toHaveValue(23.63);
  });

  // #2935: a bodyweight set offered at nothing added says so, not "0 lbs ×".
  it('labels a bodyweight set’s weight as added load, and a barbell set’s as plain weight', () => {
    render(
      <WorkoutLogger
        {...makeProps({
          initialBodyWeight: 180,
          hasBodyweightComponent: true,
          lifts: [
            makeLift({
              lift: 'Chin-up',
              isBodyweightComponent: true,
              workingSets: [{ setNum: 1, totalLoad: 180, reps: 5, amrap: false }],
            }),
          ],
        })}
      />,
    );

    expect(screen.getByRole('spinbutton', { name: 'Set 1 added weight in lbs' })).toHaveValue(0);
    expect(screen.getByText('lbs added ×')).toBeInTheDocument();
    expect(screen.queryByText('lbs ×')).not.toBeInTheDocument();
  });

  // #1613: the set carries the body weight subtracted, so the end-of-macrocycle pass adds it back.
  it('sends the body weight it subtracted from a bodyweight set', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue({ ...LOGGED, lift: 'Chin-up', weight: 30 });
    render(
      <WorkoutLogger
        {...makeProps({
          initialBodyWeight: 180,
          hasBodyweightComponent: true,
          lifts: [
            makeLift({
              lift: 'Chin-up',
              isBodyweightComponent: true,
              workingSets: [{ setNum: 1, totalLoad: 210, reps: 5, amrap: false }],
            }),
          ],
        })}
      />,
    );

    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));
    await waitFor(() =>
      expect(mockCreateLiftRecord).toHaveBeenCalledWith(
        '5-3-1',
        expect.objectContaining({ lift: 'Chin-up', weight: 30, loggedBodyWeight: 180 }),
        undefined,
        expect.any(String),
      ),
    );
  });

  // With a body weight in hand, a set it doesn't subtract from sends none, or the end-of-macrocycle
  // pass would add it to a whole load. A focus lift comes in unflagged even when it's a dip
  // (focusLifts.ts), so its total is logged whole.
  it.each([
    ['a non-bodyweight lift', makeLift({ lift: 'Squat', workingSets: [{ setNum: 1, totalLoad: 200, reps: 5, amrap: false }] })],
    [
      'a focus dip',
      makeLift({
        lift: 'Dips',
        isBodyweightComponent: false,
        workingSets: [{ setNum: 1, totalLoad: 200, reps: 10, amrap: false }],
        focus: { area: 'Triceps', summary: '1 × 10' },
      }),
    ],
  ])('sends no body weight with %s', async (_label, lift) => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue({ ...LOGGED, lift: lift.lift, weight: 200 });
    render(<WorkoutLogger {...makeProps({ initialBodyWeight: 180, hasBodyweightComponent: true, lifts: [lift] })} />);

    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));
    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalled());
    const request = mockCreateLiftRecord.mock.calls[0]?.[1];
    expect(request).toMatchObject({ lift: lift.lift, weight: 200 });
    expect(request).not.toHaveProperty('loggedBodyWeight');
  });
});

describe("WorkoutLogger — the session-start prompt asks only when the workout's date has no weigh-in (#1628)", () => {
  // The page reads the weigh-in for the workout's own date and passes it as `initialBodyWeight`.
  const chinUps = makeLift({
    lift: 'Chin-up',
    isBodyweightComponent: true,
    workingSets: [{ setNum: 1, totalLoad: 245, reps: 5, amrap: false }],
  });

  it('asks for body weight when the date has none', () => {
    render(<WorkoutLogger {...makeProps({ initialBodyWeight: null, hasBodyweightComponent: true, lifts: [chinUps] })} />);

    expect(screen.getByLabelText('Body weight (lbs)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Log set \d+$/ })).not.toBeInTheDocument();
  });

  // #3573: Back can show the page as it was before a weigh-in was saved, and the refresh on
  // arriving then reads the weigh-in; the prompt must give way to it rather than keep asking.
  it('stops asking once a refresh of the page reads a weigh-in for the date', () => {
    const page = render(<WorkoutLogger {...makeProps({ initialBodyWeight: null, hasBodyweightComponent: true, lifts: [chinUps] })} />);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();

    // As the page passes a date's weigh-in: in lbs for the load math, and as recorded for the row.
    page.rerender(
      <WorkoutLogger
        {...makeProps({
          initialBodyWeight: 181,
          dayWeighIn: { weight: 181, unit: 'lbs' },
          hasBodyweightComponent: true,
          lifts: [chinUps],
        })}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Body weight (lbs)')).toHaveValue(181);
  });

  // #2913: after Continue the lifter couldn't tell whether the weight was saved or Save still had to be pressed.
  // spec: requirement-260
  it('shows the prompt’s weigh-in in the Body weight row, saved', async () => {
    const user = userEvent.setup();
    mockRecordBodyWeight.mockResolvedValue(undefined);
    render(<WorkoutLogger {...makeProps({ initialBodyWeight: null, hasBodyweightComponent: true, lifts: [chinUps] })} />);

    await user.type(screen.getByLabelText('Body weight (lbs)'), '180');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    // The row's own status, not the logger's status line (the next assertion).
    const save = await screen.findByRole('button', { name: 'Save body weight' });
    expect(screen.getByLabelText('Body weight (lbs)')).toHaveValue(180);
    expect(save.parentElement).toContainElement(screen.getByText('Saved'));
    expect((await screen.findByText('Saved your body weight, 180 lbs.')).closest('[aria-live]')).not.toBeNull();
    expect(mockRecordBodyWeight).toHaveBeenCalledTimes(1);
  });

  // A live region put in the page along with its text is often not read (#1838), and the logger's
  // status line first enters the page as the prompt leaves, so the save is said after it's there.
  // spec: requirement-260
  it('announces the prompt’s save inside a status line already in the page', async () => {
    const user = userEvent.setup();
    mockRecordBodyWeight.mockResolvedValue(undefined);
    render(<WorkoutLogger {...makeProps({ initialBodyWeight: null, hasBodyweightComponent: true, lifts: [chinUps] })} />);
    const intoLiveRegion: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.target instanceof Element && r.target.hasAttribute('aria-live')) {
          r.addedNodes.forEach((n) => intoLiveRegion.push(n.textContent ?? ''));
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    await user.type(screen.getByLabelText('Body weight (lbs)'), '180');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('Saved your body weight, 180 lbs.');
    await waitFor(() => expect(intoLiveRegion).toContain('Saved your body weight, 180 lbs.'));
    observer.disconnect();
    // Focus goes on to the lift to log, not to the page with the prompt's field (usability test, #2913).
    await waitFor(() => expect(document.activeElement).toHaveAttribute('data-position-heading'));
  });

  // #2943: a lifter who did the workout on another day had to save a weigh-in for the wrong date first.
  // spec: requirement-266
  it('lets the lifter change the workout’s date on the prompt, and saves the weigh-in for it', async () => {
    const user = userEvent.setup();
    mockRecordBodyWeight.mockResolvedValue(undefined);
    render(<WorkoutLogger {...makeProps({ initialBodyWeight: null, hasBodyweightComponent: true, lifts: [chinUps] })} />);

    expect(screen.getByText(/saved as your weigh-in for Wed, Jul 8, 2026\./)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-07' } });
    // The prompt names the new date before anything is saved.
    expect(screen.getByText(/saved as your weigh-in for Tue, Jul 7, 2026\./)).toBeInTheDocument();
    expect(mockRecordBodyWeight).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Body weight (lbs)'), '180');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() =>
      expect(mockRecordBodyWeight).toHaveBeenCalledWith({ date: '2026-07-07', weight: 180, unit: 'lbs' }),
    );
    expect(mockRecordBodyWeight).toHaveBeenCalledTimes(1);
    // The workout moved, as the logger's Date row moves it: the logger opens on the new date.
    expect(await screen.findByLabelText('Date')).toHaveValue('2026-07-07');
  });

  it('skips the prompt and offers added weight when the date has one', () => {
    render(<WorkoutLogger {...makeProps({ initialBodyWeight: 178.6, hasBodyweightComponent: true, lifts: [chinUps] })} />);

    // The gate's prompt, not the Body weight row (#2707), which the logger always shows.
    expect(screen.queryByText(/Enter your weight to\s+calculate added load/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Set \d+ added weight in lbs$/)).toHaveValue(66.4);
    expect(mockRecordBodyWeight).not.toHaveBeenCalled();
  });

  it('re-plans the added weight and announces it when a weight is saved from the Body weight row (#2707)', async () => {
    const user = userEvent.setup();
    mockRecordBodyWeight.mockResolvedValue(undefined);
    render(
      <WorkoutLogger
        {...makeProps({
          initialBodyWeight: 178.6,
          dayWeighIn: { weight: 178.6, unit: 'lbs' },
          hasBodyweightComponent: true,
          lifts: [chinUps],
        })}
      />,
    );
    const field = screen.getByLabelText('Body weight (lbs)');
    expect(field).toHaveValue(178.6);

    await user.clear(field);
    await user.type(field, '185{Enter}');

    expect((await screen.findByText('Saved your body weight, 185 lbs.')).closest('[aria-live]')).not.toBeNull();
    expect(mockRecordBodyWeight).toHaveBeenCalledWith({ date: '2026-07-08', weight: 185, unit: 'lbs' });
    // 245 total less the new 185.
    expect(screen.getByLabelText(/^Set \d+ added weight in lbs$/)).toHaveValue(60);
  });

  it('has no Body weight row on a read-only workout (#2707)', () => {
    render(<WorkoutLogger {...makeProps({ isReadOnly: true })} />);
    expect(screen.queryByLabelText('Body weight (lbs)')).not.toBeInTheDocument();
  });
});

// #2971: an unlogged workout's changed date lived only in the page, so leaving put it back on its
// planned day and the body-weight prompt asked again for that day.
// spec: requirement-269
describe('WorkoutLogger — an unlogged workout keeps a changed date after the lifter leaves (#2971)', () => {
  // The move is sent UNLOGGED_MOVE_DELAY_MS after the date settles, so a wait for it or for what
  // follows it needs longer than that, besides the default 1 s, or a busy run outwaits it (#3061).
  const MOVED = { timeout: UNLOGGED_MOVE_DELAY_MS + 2_000 };
  // What the API holds: the workout's moved date and the weigh-ins, which the page reads on each visit.
  let server: { overrideDate: string | null; weighIns: Map<string, number> };
  const chinUps = makeLift({
    lift: 'Chin-up',
    isBodyweightComponent: true,
    workingSets: [{ setNum: 1, totalLoad: 245, reps: 5, amrap: false }],
  });
  beforeEach(() => {
    server = { overrideDate: null, weighIns: new Map() };
    jest.mocked(rescheduleWorkout).mockImplementation(async (_p, _m, _w, newDate) => {
      server.overrideDate = newDate;
    });
    mockRecordBodyWeight.mockImplementation(async ({ date, weight }) => {
      server.weighIns.set(date, weight);
    });
    jest.mocked(fetchBodyWeights).mockImplementation(async ({ from, to } = {}) =>
      [...server.weighIns]
        .filter(([date]) => (!from || date >= from) && (!to || date <= to))
        .map(([date, weight]) => ({ date, weight, unit: 'lbs' as const })),
    );
  });

  /** The logger as the page renders it: at the workout's date, with that date's weigh-in. */
  function pageProps(overrides: Partial<WorkoutLoggerProps> = {}): WorkoutLoggerProps {
    const date = server.overrideDate ?? '2026-07-08';
    const weight = server.weighIns.get(date);
    return makeProps({
      date,
      initialBodyWeight: weight === undefined ? null : weight,
      ...(weight !== undefined && { dayWeighIn: { weight, unit: 'lbs' as const } }),
      ...overrides,
    });
  }

  /** A visit to the page. */
  function visit(overrides: Partial<WorkoutLoggerProps> = {}) {
    return render(<WorkoutLogger {...pageProps(overrides)} />);
  }

  it('shows the chosen date when the lifter comes back', async () => {
    const first = visit();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-06' } });
    first.unmount();

    await waitFor(() => expect(rescheduleWorkout).toHaveBeenCalledWith('5-3-1', 1, 1, '2026-07-06', undefined), MOVED);
    visit();
    expect(screen.getByLabelText('Date')).toHaveValue('2026-07-06');
  });

  it('moves the workout once the date settles, and refreshes so Back shows it', async () => {
    visit();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-06' } });

    await waitFor(() => expect(rescheduleWorkout).toHaveBeenCalledTimes(1), MOVED);
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
  });

  it('keeps a newer date when the refresh after an earlier move brings the earlier one', async () => {
    const page = visit();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-06' } });
    await waitFor(() => expect(rescheduleWorkout).toHaveBeenCalledTimes(1), MOVED);
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-05' } });

    // The refresh the first move started arrives, at the first date, before the second move is sent.
    page.rerender(<WorkoutLogger {...makeProps({ date: '2026-07-06' })} />);
    expect(screen.getByLabelText('Date')).toHaveValue('2026-07-05');

    await waitFor(() => expect(rescheduleWorkout).toHaveBeenLastCalledWith('5-3-1', 1, 1, '2026-07-05', undefined), MOVED);
    page.rerender(<WorkoutLogger {...makeProps({ date: '2026-07-05' })} />);
    expect(screen.getByLabelText('Date')).toHaveValue('2026-07-05');
  });

  it('skips the body-weight prompt on return when the chosen date has a weigh-in', async () => {
    const user = userEvent.setup();
    const first = visit({ hasBodyweightComponent: true, lifts: [chinUps] });
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-02' } });
    await user.type(screen.getByLabelText('Body weight (lbs)'), '181');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('Saved your body weight, 181 lbs.');
    first.unmount();

    visit({ hasBodyweightComponent: true, lifts: [chinUps] });
    // The logger, not the prompt (the logger's own Body weight row has a field of that name too).
    expect(screen.queryByText(/Enter your weight to\s+calculate added load/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Set \d+ added weight in lbs$/)).toHaveValue(64);
    expect(screen.getByLabelText('Date')).toHaveValue('2026-07-02');
    expect(mockRecordBodyWeight).toHaveBeenCalledTimes(1);
  });

  it('keeps the date for this visit and says it wasn’t saved when the move fails', async () => {
    jest.mocked(rescheduleWorkout).mockRejectedValue(new Error('offline'));
    visit();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-06' } });

    expect(await screen.findByRole('alert', {}, MOVED)).toHaveTextContent('The new date wasn’t saved');
    expect(screen.getByLabelText('Date')).toHaveValue('2026-07-06');
  });

  it('doesn’t move a workout with a set logged: the sets carry the date', async () => {
    visit();
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue(LOGGED);
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));
    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalled());
    await backToLift(user);
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-06' } });

    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(rescheduleWorkout).not.toHaveBeenCalled();
  });

  it('drops the waiting move when a set is logged before the date settles, even on leaving', async () => {
    const page = visit();
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue(LOGGED);
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-06' } });
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));
    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalled());
    page.unmount();

    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(rescheduleWorkout).not.toHaveBeenCalled();
  });

  // #3004: after a weigh-in from the prompt, moving the workout left it on the old day without a
  // word, so the Body weight row went blank and the next visit asked again.
  // spec: requirement-271
  describe('a weigh-in left on the old day (#3004)', () => {
    // Where this workout's prompt keeps its weigh-in.
    const storedKey = promptWeighInKey({ program: '5-3-1', macrocycleNum: 1, macrocycleId: undefined, workoutNum: 1 });

    beforeEach(() => {
      jest.mocked(deleteBodyWeight).mockImplementation(async (date) => {
        server.weighIns.delete(date);
      });
    });

    /** Saves 181 lbs for 2026-07-08 from the prompt, then moves the workout to 2026-07-09. */
    async function weighInThenMove() {
      const user = userEvent.setup();
      const page = visit({ hasBodyweightComponent: true, lifts: [chinUps] });
      await user.type(screen.getByLabelText('Body weight (lbs)'), '181');
      await user.click(screen.getByRole('button', { name: 'Continue' }));
      await screen.findByText('Saved your body weight, 181 lbs.');
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-09' } });
      return { user, page };
    }

    it('says the weigh-in stayed on its day, and moving it saves it for the new date and deletes the old', async () => {
      const { user, page } = await weighInThenMove();
      const offer = screen.getByText('The workout is now on 2026-07-09. Your weigh-in of 181 lbs is still on 2026-07-08.');
      // Read before the empty weight field, which would otherwise invite a second weigh-in.
      expect(offer.compareDocumentPosition(screen.getByLabelText('Body weight (lbs)')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      await user.click(screen.getByRole('button', { name: 'Move it to 2026-07-09' }));

      // Said to a screen reader, and shown on the page.
      const said = await screen.findAllByText('Moved your weigh-in of 181 lbs to 2026-07-09.');
      expect(said.map((el) => el.closest('[aria-live]') !== null).sort()).toEqual([false, true]);
      expect(mockRecordBodyWeight).toHaveBeenLastCalledWith({ date: '2026-07-09', weight: 181, unit: 'lbs' });
      expect(deleteBodyWeight).toHaveBeenCalledWith('2026-07-08');
      expect(screen.queryByRole('button', { name: /^Move it to/ })).not.toBeInTheDocument();
      expect(screen.getByLabelText('Body weight (lbs)')).toHaveValue(181);
      expect(screen.getByLabelText('Body weight (lbs)')).toHaveFocus();
      expect([...server.weighIns]).toEqual([['2026-07-09', 181]]);

      // Coming back after the move settles: no prompt, as the new day has the weigh-in.
      await waitFor(() => expect(server.overrideDate).toBe('2026-07-09'), MOVED);
      page.unmount();
      visit({ hasBodyweightComponent: true, lifts: [chinUps] });
      expect(screen.queryByText(/Enter your weight to\s+calculate added load/)).not.toBeInTheDocument();
    });

    it('keeps the weigh-in on its day when the lifter says so, and asks for the new date’s', async () => {
      const { user } = await weighInThenMove();

      await user.click(screen.getByRole('button', { name: 'Keep it on 2026-07-08' }));

      expect(await screen.findByText('Kept your weigh-in on 2026-07-08. Enter your body weight for 2026-07-09.')).toBeInTheDocument();
      expect(deleteBodyWeight).not.toHaveBeenCalled();
      expect(mockRecordBodyWeight).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('button', { name: /^Move it to/ })).not.toBeInTheDocument();
      expect(screen.getByLabelText('Body weight (lbs)')).toHaveValue(null);
      expect(screen.getByLabelText('Body weight (lbs)')).toHaveFocus();
    });

    it('offers nothing when the date goes back to the weigh-in’s day', async () => {
      await weighInThenMove();
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-08' } });
      expect(screen.queryByRole('button', { name: /^Move it to/ })).not.toBeInTheDocument();
    });

    it('keeps the offer and says why when the new date can’t be saved', async () => {
      const { user } = await weighInThenMove();
      mockRecordBodyWeight.mockRejectedValueOnce(new Error('offline'));

      await user.click(screen.getByRole('button', { name: 'Move it to 2026-07-09' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t move your weigh-in to 2026-07-09. Try again.');
      expect(deleteBodyWeight).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Move it to 2026-07-09' })).toBeEnabled();
    });

    it('says the old day still has it when only the delete fails', async () => {
      const { user } = await weighInThenMove();
      jest.mocked(deleteBodyWeight).mockRejectedValueOnce(new Error('offline'));

      await user.click(screen.getByRole('button', { name: 'Move it to 2026-07-09' }));

      expect(
        await screen.findAllByText('Moved your weigh-in of 181 lbs to 2026-07-09, but couldn’t remove it from 2026-07-08. Delete it in Past weigh-ins.'),
      ).toHaveLength(2);
      expect(logClientError).toHaveBeenCalledWith('deleteBodyWeight', expect.any(Error), { date: '2026-07-08' });
    });

    it('shows the outcome on the page, not only to a screen reader', async () => {
      const { user } = await weighInThenMove();
      // The offer itself is announced, as it appears below the field the lifter changed.
      expect(
        await screen.findByText('The workout is now on 2026-07-09. Your weigh-in of 181 lbs is still on 2026-07-08: move it or keep it, below.'),
      ).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Keep it on 2026-07-08' }));

      const note = screen.getByText('Your weigh-in of 181 lbs stays on 2026-07-08.');
      expect(note.closest('[aria-live]')).toBeNull();
    });

    it('takes a weight saved for the new date as the answer, so Move can’t overwrite it', async () => {
      const { user, page } = await weighInThenMove();
      const field = screen.getByLabelText('Body weight (lbs)');
      await user.type(field, '182');
      await user.click(screen.getByRole('button', { name: 'Save body weight' }));
      await screen.findByText('Saved your body weight, 182 lbs.');

      expect(screen.queryByRole('button', { name: /^Move it to/ })).not.toBeInTheDocument();
      expect(deleteBodyWeight).not.toHaveBeenCalled();
      // Says where the earlier weigh-in went, which the offer had said until now.
      expect(
        screen.getByText('You now have two weigh-ins: 181 lbs on 2026-07-08 and 182 lbs on 2026-07-09.'),
      ).toBeInTheDocument();

      // A lifter who didn't weigh in that day deletes it here, without going to Past weigh-ins. The
      // first press only asks, so a stray one loses nothing.
      await user.click(screen.getByRole('button', { name: 'Delete the 2026-07-08 weigh-in' }));
      expect(deleteBodyWeight).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      await user.click(screen.getByRole('button', { name: 'Delete the 2026-07-08 weigh-in' }));
      await user.click(screen.getByRole('button', { name: 'Confirm delete: weigh-in of 2026-07-08' }));
      expect(await screen.findAllByText('Deleted your weigh-in of 181 lbs on 2026-07-08.')).toHaveLength(2);
      expect(deleteBodyWeight).toHaveBeenCalledWith('2026-07-08');
      expect([...server.weighIns]).toEqual([['2026-07-09', 182]]);
      // Focus goes to the weight field, not the page body, once the button is gone.
      expect(screen.getByLabelText('Body weight (lbs)')).toHaveFocus();

      // Nor after a reload.
      await waitFor(() => expect(server.overrideDate).toBe('2026-07-09'), MOVED);
      page.unmount();
      visit({ hasBodyweightComponent: true, lifts: [chinUps] });
      await screen.findByLabelText('Date');
      expect(screen.queryByRole('button', { name: /^Move it to/ })).not.toBeInTheDocument();
    });

    it('marks a moved weigh-in saved on the Body weight row', async () => {
      const { user } = await weighInThenMove();
      await user.click(screen.getByRole('button', { name: 'Move it to 2026-07-09' }));
      await screen.findAllByText('Moved your weigh-in of 181 lbs to 2026-07-09.');
      expect(screen.getByText('Saved')).toBeInTheDocument();
    });

    it('still offers the move after a reload, on the prompt for the new date', async () => {
      const { user, page } = await weighInThenMove();
      await waitFor(() => expect(server.overrideDate).toBe('2026-07-09'), MOVED);
      page.unmount();

      visit({ hasBodyweightComponent: true, lifts: [chinUps] });

      expect(await screen.findByRole('button', { name: 'Move it to 2026-07-09' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Move it to 2026-07-09' }));

      // The moved weigh-in is the workout's body weight, so the logger opens with it.
      expect(await screen.findByLabelText('Body weight (lbs)')).toHaveValue(181);
      expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
      expect([...server.weighIns]).toEqual([['2026-07-09', 181]]);
    });

    it('offers nothing after a reload once the lifter kept it', async () => {
      const { user, page } = await weighInThenMove();
      await user.click(screen.getByRole('button', { name: 'Keep it on 2026-07-08' }));
      await waitFor(() => expect(server.overrideDate).toBe('2026-07-09'), MOVED);
      page.unmount();

      visit({ hasBodyweightComponent: true, lifts: [chinUps] });

      expect(await screen.findByRole('button', { name: 'Continue' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Move it to/ })).not.toBeInTheDocument();
    });

    // The #3004 review's findings: each test fails without its fix.
    it('never overwrites a weigh-in the new date already has', async () => {
      server.weighIns.set('2026-07-09', 179);
      const { user } = await weighInThenMove();
      await user.click(screen.getByRole('button', { name: 'Move it to 2026-07-09' }));

      expect(
        await screen.findByText('You now have two weigh-ins: 181 lbs on 2026-07-08 and 179 lbs on 2026-07-09.'),
      ).toBeInTheDocument();
      // The new date's weigh-in is in its Body weight field, as the note says.
      expect(screen.getByLabelText('Body weight (lbs)')).toHaveValue(179);
      expect(mockRecordBodyWeight).not.toHaveBeenCalledWith(expect.objectContaining({ date: '2026-07-09' }));
      expect(deleteBodyWeight).not.toHaveBeenCalled();
      expect(new Map(server.weighIns)).toEqual(new Map([['2026-07-08', 181], ['2026-07-09', 179]]));
    });

    it('says both days hold a weigh-in once the page reads the new date’s own, and lets the old one go', async () => {
      server.weighIns.set('2026-07-09', 179);
      const { user, page } = await weighInThenMove();
      await waitFor(() => expect(server.overrideDate).toBe('2026-07-09'), MOVED);
      // The refresh after the workout's move: the page reads the new date and its weigh-in.
      page.rerender(<WorkoutLogger {...pageProps({ hasBodyweightComponent: true, lifts: [chinUps] })} />);

      expect(
        screen.getByText('You now have two weigh-ins: 181 lbs on 2026-07-08 and 179 lbs on 2026-07-09.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Move it to/ })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Delete the 2026-07-08 weigh-in' }));
      await user.click(screen.getByRole('button', { name: 'Confirm delete: weigh-in of 2026-07-08' }));
      await screen.findAllByText('Deleted your weigh-in of 181 lbs on 2026-07-08.');
      expect([...server.weighIns]).toEqual([['2026-07-09', 179]]);
    });

    it('moves the weight as edited on the Body weight row, not the one the prompt first saved', async () => {
      const user = userEvent.setup();
      visit({ hasBodyweightComponent: true, lifts: [chinUps] });
      await user.type(screen.getByLabelText('Body weight (lbs)'), '181');
      await user.click(screen.getByRole('button', { name: 'Continue' }));
      await screen.findByText('Saved your body weight, 181 lbs.');
      const field = screen.getByLabelText('Body weight (lbs)');
      await user.clear(field);
      await user.type(field, '185');
      await user.click(screen.getByRole('button', { name: 'Save body weight' }));
      await screen.findByText('Saved your body weight, 185 lbs.');

      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-09' } });
      expect(screen.getByText('The workout is now on 2026-07-09. Your weigh-in of 185 lbs is still on 2026-07-08.')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Move it to 2026-07-09' }));
      await screen.findAllByText('Moved your weigh-in of 185 lbs to 2026-07-09.');
      expect([...server.weighIns]).toEqual([['2026-07-09', 185]]);
    });

    it('doesn’t offer to move a weigh-in deleted from the kept note', async () => {
      const { user } = await weighInThenMove();
      await user.click(screen.getByRole('button', { name: 'Keep it on 2026-07-08' }));
      await user.click(screen.getByRole('button', { name: 'Delete the 2026-07-08 weigh-in' }));
      await user.click(screen.getByRole('button', { name: 'Confirm delete: weigh-in of 2026-07-08' }));
      await screen.findAllByText('Deleted your weigh-in of 181 lbs on 2026-07-08.');

      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-10' } });
      expect(screen.queryByRole('button', { name: /^Move it to/ })).not.toBeInTheDocument();
    });

    it('drops a stored weigh-in the server no longer has as saved, and clears it after a move', async () => {
      const { user, page } = await weighInThenMove();
      await waitFor(() => expect(server.overrideDate).toBe('2026-07-09'), MOVED);
      page.unmount();
      // Edited in Past weigh-ins meanwhile.
      server.weighIns.set('2026-07-08', 180);
      const stale = visit({ hasBodyweightComponent: true, lifts: [chinUps] });
      await waitFor(() => expect(fetchBodyWeights).toHaveBeenCalled());
      await waitFor(() => expect(window.localStorage.getItem(storedKey)).toBeNull());
      expect(screen.queryByRole('button', { name: /^Move it to/ })).not.toBeInTheDocument();
      stale.unmount();

      // A move answers it, so nothing is left in storage to offer again.
      server.weighIns.set('2026-07-08', 181);
      writePromptWeighIn(storedKey, { date: '2026-07-08', weight: 181, unit: 'lbs' });
      visit({ hasBodyweightComponent: true, lifts: [chinUps] });
      await user.click(await screen.findByRole('button', { name: 'Move it to 2026-07-09' }));
      await screen.findAllByText('Moved your weigh-in of 181 lbs to 2026-07-09.');
      expect(window.localStorage.getItem(storedKey)).toBeNull();
    });

    it('keeps the stored weigh-in, offering nothing, when it can’t be checked on a reload', async () => {
      const { page } = await weighInThenMove();
      await waitFor(() => expect(server.overrideDate).toBe('2026-07-09'), MOVED);
      page.unmount();
      jest.mocked(fetchBodyWeights).mockRejectedValueOnce(new Error('offline'));

      visit({ hasBodyweightComponent: true, lifts: [chinUps] });

      await waitFor(() =>
        expect(logClientError).toHaveBeenCalledWith('fetchBodyWeights', expect.any(Error), { date: '2026-07-08' }),
      );
      expect(screen.queryByRole('button', { name: /^Move it to/ })).not.toBeInTheDocument();
      // Kept, so the next visit can still offer it.
      expect(readPromptWeighIn(storedKey)).toEqual({ date: '2026-07-08', weight: 181, unit: 'lbs' });
    });

    it('holds the Body weight row’s Save while a move runs, so the two can’t race', async () => {
      const { user } = await weighInThenMove();
      let finish: () => void = () => undefined;
      mockRecordBodyWeight.mockImplementationOnce(
        ({ date, weight }) =>
          new Promise<void>((resolve) => {
            finish = () => {
              server.weighIns.set(date, weight);
              resolve();
            };
          }),
      );
      await user.click(screen.getByRole('button', { name: 'Move it to 2026-07-09' }));
      await waitFor(() => expect(mockRecordBodyWeight).toHaveBeenCalledTimes(2));

      expect(screen.getByRole('button', { name: 'Save body weight' })).toBeDisabled();
      await act(async () => finish());
      await screen.findAllByText('Moved your weigh-in of 181 lbs to 2026-07-09.');
      expect(screen.getByRole('button', { name: 'Save body weight' })).toBeEnabled();
    });

    it('takes a weight entered on the prompt after a reload as the answer, and says both days hold one', async () => {
      const { user, page } = await weighInThenMove();
      await waitFor(() => expect(server.overrideDate).toBe('2026-07-09'), MOVED);
      page.unmount();
      visit({ hasBodyweightComponent: true, lifts: [chinUps] });
      await screen.findByRole('button', { name: 'Move it to 2026-07-09' });

      await user.type(screen.getByLabelText('Body weight (lbs)'), '182');
      await user.click(screen.getByRole('button', { name: 'Continue' }));

      expect(
        await screen.findByText('You now have two weigh-ins: 181 lbs on 2026-07-08 and 182 lbs on 2026-07-09.'),
      ).toBeInTheDocument();
      expect(await screen.findByText('Saved your body weight, 182 lbs.')).toBeInTheDocument();
      expect(screen.getByLabelText('Body weight (lbs)')).toHaveValue(182);
      expect(readPromptWeighIn(storedKey)).toBeNull();
      expect(new Map(server.weighIns)).toEqual(new Map([['2026-07-08', 181], ['2026-07-09', 182]]));
    });

    it('moves nothing when the old day’s weigh-in was edited since, and offers it as it is now', async () => {
      const { user } = await weighInThenMove();
      // Edited in Past weigh-ins, in another tab.
      server.weighIns.set('2026-07-08', 180);
      await user.click(screen.getByRole('button', { name: 'Move it to 2026-07-09' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Your weigh-in on 2026-07-08 is now 180 lbs, so nothing was moved. Move that one, or keep it.',
      );
      expect(screen.getByText('The workout is now on 2026-07-09. Your weigh-in of 180 lbs is still on 2026-07-08.')).toBeInTheDocument();
      expect(deleteBodyWeight).not.toHaveBeenCalled();
      expect([...server.weighIns]).toEqual([['2026-07-08', 180]]);
    });

    it('moves nothing when the old day’s weigh-in was deleted since', async () => {
      const { user } = await weighInThenMove();
      server.weighIns.delete('2026-07-08');
      await user.click(screen.getByRole('button', { name: 'Move it to 2026-07-09' }));

      expect(
        (await screen.findAllByText('Your weigh-in on 2026-07-08 was deleted since, so there’s nothing to move.')).length,
      ).toBeGreaterThan(0);
      expect(screen.queryByRole('button', { name: /^Move it to/ })).not.toBeInTheDocument();
      expect(server.weighIns.size).toBe(0);
    });

    it('opens the logger with the new date’s weigh-in when a Move from the prompt finds one', async () => {
      const { user, page } = await weighInThenMove();
      await waitFor(() => expect(server.overrideDate).toBe('2026-07-09'), MOVED);
      page.unmount();
      visit({ hasBodyweightComponent: true, lifts: [chinUps] });
      // Recorded on another device after the page loaded.
      server.weighIns.set('2026-07-09', 179);
      await user.click(await screen.findByRole('button', { name: 'Move it to 2026-07-09' }));

      expect(
        await screen.findByText('You now have two weigh-ins: 181 lbs on 2026-07-08 and 179 lbs on 2026-07-09.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
      expect(screen.getByLabelText('Body weight (lbs)')).toHaveValue(179);
      await waitFor(() => expect(screen.getByLabelText('Body weight (lbs)')).toHaveFocus());
    });

    it('drops a failed move’s message once the date moves on', async () => {
      const { user } = await weighInThenMove();
      mockRecordBodyWeight.mockRejectedValueOnce(new Error('offline'));
      await user.click(screen.getByRole('button', { name: 'Move it to 2026-07-09' }));
      await screen.findByRole('alert');

      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-10' } });

      expect(screen.getByRole('button', { name: 'Move it to 2026-07-10' })).toBeInTheDocument();
      expect(screen.queryByText(/Couldn’t move your weigh-in/)).not.toBeInTheDocument();
    });

    it('starts no second move when the date changes while one runs', async () => {
      const { user } = await weighInThenMove();
      let finish: () => void = () => undefined;
      mockRecordBodyWeight.mockImplementationOnce(
        ({ date, weight }) =>
          new Promise<void>((resolve) => {
            finish = () => {
              server.weighIns.set(date, weight);
              resolve();
            };
          }),
      );
      await user.click(screen.getByRole('button', { name: 'Move it to 2026-07-09' }));
      await waitFor(() => expect(mockRecordBodyWeight).toHaveBeenCalledTimes(2));

      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-10' } });
      expect(screen.getByRole('button', { name: 'Moving…' })).toBeDisabled();
      expect(screen.queryByRole('button', { name: /^Move it to/ })).not.toBeInTheDocument();

      await act(async () => finish());
      // Settled where it went; the workout moved on, so the offer comes back for the new date.
      expect(await screen.findByRole('button', { name: 'Move it to 2026-07-10' })).toBeEnabled();
      expect([...server.weighIns]).toEqual([['2026-07-09', 181]]);
    });

    it('moves no weigh-in when the workout’s own move fails', async () => {
      const { user } = await weighInThenMove();
      jest.mocked(rescheduleWorkout).mockRejectedValueOnce(new Error('offline'));
      await user.click(screen.getByRole('button', { name: 'Move it to 2026-07-09' }));

      expect(await screen.findByText(/The new date wasn’t saved/)).toBeInTheDocument();
      expect(mockRecordBodyWeight).toHaveBeenCalledTimes(1);
      expect(deleteBodyWeight).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: /^Move it to/ })).not.toBeInTheDocument();
      expect([...server.weighIns]).toEqual([['2026-07-08', 181]]);
    });
  });
});

// #2940: a missed workout opened today showed only its planned date, so a lifter doing it today
// could log it under that day without noticing.
// spec: requirement-272
// Today is read where it's compared, not when the file loads, so a run that crosses midnight
// compares like with like.
describe('WorkoutLogger — a missed workout offers today beside its planned date (#2940)', () => {
  it('names the planned date and moves the workout to today in one action', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps({ date: '2025-01-06' })} />);

    expect(screen.getByText(/This workout is dated Mon, Jan 6, 2025/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Move workout to today' }));
    const today = localToday();

    expect(screen.getByLabelText('Date')).toHaveValue(today);
    expect(screen.getByLabelText('Date')).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Move workout to today' })).not.toBeInTheDocument();
    await waitFor(() => expect(rescheduleWorkout).toHaveBeenCalledWith('5-3-1', 1, 1, today, undefined));
  });

  // The usability test (#2940): "Planned for" named a date the lifter had just typed.
  it('names a past date the lifter typed as the date, not as the plan', () => {
    render(<WorkoutLogger {...makeProps({ date: '2025-01-06' })} />);
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2025-01-08' } });
    expect(screen.getByText('This workout is dated Wed, Jan 8, 2025. Training today?')).toBeInTheDocument();
  });

  it('keeps the planned date until the lifter chooses today, for catching up on a past session', () => {
    render(<WorkoutLogger {...makeProps({ date: '2025-01-06' })} />);
    expect(screen.getByLabelText('Date')).toHaveValue('2025-01-06');
    expect(rescheduleWorkout).not.toHaveBeenCalled();
  });

  it('offers it on the body-weight prompt a bodyweight workout opens with', () => {
    const chinUps = makeLift({
      lift: 'Chin-up',
      isBodyweightComponent: true,
      workingSets: [{ setNum: 1, totalLoad: 245, reps: 5, amrap: false }],
    });
    render(<WorkoutLogger {...makeProps({ date: '2025-01-06', lifts: [chinUps], hasBodyweightComponent: true })} />);
    expect(screen.getByLabelText('Body weight (lbs)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move workout to today' })).toBeInTheDocument();
  });

  it.each([
    ['an upcoming workout', () => ({ date: '2099-01-05' })],
    ['a workout dated today', () => ({ date: localToday() })],
    ['a completed workout', () => ({ date: '2025-01-06', isReadOnly: true })],
  ])('offers nothing on %s', (_name, overrides) => {
    render(<WorkoutLogger {...makeProps(overrides())} />);
    expect(screen.queryByText(/This workout is dated/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move workout to today' })).not.toBeInTheDocument();
  });

  it('offers nothing once a set is logged on the planned date', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue({ ...LOGGED, date: '2025-01-06' });
    const lifts = [makeLift({ workingSets: [1, 2].map((setNum) => ({ setNum, totalLoad: 100, reps: 5, amrap: false })) })];
    render(<WorkoutLogger {...makeProps({ date: '2025-01-06', lifts })} />);
    await user.click(screen.getByRole('button', { name: 'Log set 1' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Move workout to today' })).not.toBeInTheDocument());
  });
});

describe('WorkoutLogger — each set’s fields and buttons say their set (#2413, #2174)', () => {
  it('finds set 2’s fields and Log button by role and name', () => {
    const sets = [1, 2].map((setNum) => ({ setNum, totalLoad: 225, reps: 5, amrap: false }));
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets: sets })] })} />);

    expect(screen.getByRole('spinbutton', { name: 'Set 2 weight in lbs' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Set 2 reps' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Set 2 notes (optional)' })).toBeInTheDocument();
    // Each name holds the button's visible text, for voice control.
    expect(screen.getByRole('button', { name: 'Log set 2' })).toHaveTextContent('Log');
    expect(screen.getByRole('button', { name: 'Add a drop to set 2' })).toHaveTextContent('Add a drop');
    expect(screen.getByRole('button', { name: 'Add a rest-pause to set 2' })).toHaveTextContent('Add a rest-pause');
  });

  it('tells two sets’ stages apart by role and name', async () => {
    const user = userEvent.setup();
    const sets = [1, 2].map((setNum) => ({ setNum, totalLoad: 225, reps: 5, amrap: false }));
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets: sets })] })} />);

    await user.click(screen.getByRole('button', { name: 'Add a drop to set 1' }));
    await user.click(screen.getByRole('button', { name: 'Add a drop to set 2' }));

    expect(screen.getByRole('spinbutton', { name: 'Set 1 drop 1 weight in lbs' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Set 2 drop 1 weight in lbs' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Set 2 drop 1 reps' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove drop 1 of set 2' })).toHaveTextContent('Remove drop 1');
  });

  it('says a saved edit on the status line, and nothing for a cancelled one', async () => {
    const user = userEvent.setup();
    // A new object each time, as the API sends: the logger knows Cancel by the stored one coming back.
    mockUpdateLiftRecord.mockImplementation(async () => ({ ...LOGGED, weight: 230 }));
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ workingSets: [{ setNum: 1, totalLoad: 225, reps: 5, amrap: false, existing: LOGGED }] })] })} />);

    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    await user.click(screen.getByRole('button', { name: 'Cancel editing set 1' }));
    expect(screen.queryByText(/^Saved/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    await user.click(screen.getByRole('button', { name: 'Save set 1' }));
    expect((await screen.findByText('Saved Back Squat, set 1.')).closest('[aria-live]')).not.toBeNull();

    // Gone once the next edit starts, so saving the same set again is a new message.
    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    expect(screen.queryByText(/^Saved/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save set 1' }));
    expect(await screen.findByText('Saved Back Squat, set 1.')).toBeInTheDocument();
  });
});

describe('WorkoutLogger — a logged bodyweight set (#1628)', () => {
  // An imported set stores the total; the row shows it as added weight, so editing it says it's the total.
  it.each([
    ['stored as total load', { ...LOGGED, lift: 'Chin-up', weight: 245 }, '+66.4 lbs × 5', 'Set 1 total weight in lbs, body weight included', 245],
    ['stored as added load', { ...LOGGED, lift: 'Chin-up', weight: 66.4, loggedBodyWeight: 178.6 }, '+66.4 lbs × 5', 'Set 1 added weight in lbs', 66.4],
  ])('edits a set %s in the weight it was stored in', async (_label, existing, summary, field, value) => {
    const user = userEvent.setup();
    render(
      <WorkoutLogger
        {...makeProps({
          initialBodyWeight: 178.6,
          hasBodyweightComponent: true,
          lifts: [
            makeLift({
              lift: 'Chin-up',
              isBodyweightComponent: true,
              workingSets: [
                { setNum: 1, totalLoad: 245, reps: 5, amrap: false, existing: { ...existing, reps: 5 } },
                { setNum: 2, totalLoad: 245, reps: 5, amrap: false },
              ],
            }),
          ],
        })}
      />,
    );

    expect(screen.getByText(summary)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    expect(screen.getByLabelText(field)).toHaveValue(value);
    expect(screen.queryAllByText('lbs total ×')).toHaveLength(field.includes('total') ? 1 : 0);
  });
});

describe('WorkoutLogger — mutation failure logging (#783)', () => {
  it('captures the underlying error and still shows the message when logging a set fails', async () => {
    const user = userEvent.setup();
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    // A refusal: a failure a resend could fix is kept to send later instead (#2878).
    const failure = new ApiClientError('Bad request', 400);
    mockCreateLiftRecord.mockRejectedValue(failure);

    render(<WorkoutLogger {...makeProps()} />);

    // Default weight (100) and reps (5) are valid, so the click reaches createLiftRecord.
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    // Generic user-facing message is preserved — no UX regression.
    await waitFor(() =>
      expect(screen.getByText('Failed to log set. Try again.')).toBeInTheDocument(),
    );
    // ...and the real error is captured rather than swallowed by the old `catch {}`.
    expect(errorSpy).toHaveBeenCalledWith(
      '[client-mutation] createLiftRecord failed',
      failure,
      expect.objectContaining({ program: '5-3-1', lift: 'Back Squat', setNum: 1 }),
    );
    errorSpy.mockRestore();
  });
});

// Next.js serves Back and Forward from its cache of each page, and only a refresh clears it, so
// without one the logger and the pages around it come back as they were before this visit's sets.
describe('WorkoutLogger — refreshes after each write, so Back shows what was saved (#1773)', () => {
  it('refreshes after a set logs', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue(LOGGED);
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
  });

  it("doesn't refresh when the set fails to log", async () => {
    const user = userEvent.setup();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockCreateLiftRecord.mockRejectedValue(new ApiClientError('Bad request', 400));
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    expect(await screen.findByText('Failed to log set. Try again.')).toBeInTheDocument();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('refreshes after an edit saves', async () => {
    const user = userEvent.setup();
    mockUpdateLiftRecord.mockResolvedValue({ ...LOGGED, reps: 6 });
    render(
      <WorkoutLogger
        {...makeProps({
          lifts: [
            makeLift({
              workingSets: [
                { setNum: 1, totalLoad: 225, reps: 5, amrap: false, existing: { id: 'rec-1', weight: 225, reps: 5, notes: '' } },
                { setNum: 2, totalLoad: 225, reps: 5, amrap: false },
              ],
            }),
          ],
        })}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    await user.click(screen.getByRole('button', { name: /^Save set \d+$/ }));

    await waitFor(() => expect(mockUpdateLiftRecord).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
  });

  it("doesn't refresh when an edit is cancelled", async () => {
    const user = userEvent.setup();
    render(
      <WorkoutLogger
        {...makeProps({
          lifts: [
            makeLift({
              workingSets: [
                { setNum: 1, totalLoad: 225, reps: 5, amrap: false, existing: { id: 'rec-1', weight: 225, reps: 5, notes: '' } },
                { setNum: 2, totalLoad: 225, reps: 5, amrap: false },
              ],
            }),
          ],
        })}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    await user.click(screen.getByRole('button', { name: 'Cancel editing set 1' }));

    expect(screen.getByRole('button', { name: 'Edit set 1' })).toBeInTheDocument();
    expect(mockUpdateLiftRecord).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('refreshes once after a complex round saves, not once per set', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockImplementation(async (_program, body) => ({
      ...LOGGED,
      ...body,
      id: `id-${body.setNum}`,
    }) as LiftRecordResponse);
    render(
      <WorkoutLogger
        {...makeProps({
          complexes: [
            {
              complex: {
                found: true,
                name: 'Bear',
                components: [
                  { lift: 'Deadlift', reps: 1, name: 'Deadlift' },
                  { lift: 'Front Squat', reps: 2, name: 'Front Squat' },
                ],
                limitingLift: 'Deadlift',
                missing: [],
              },
              tm: 150,
              workWeights: [135],
              ordinal: 0,
              logged: [],
              timerAvailable: false,
            },
          ],
        })}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    await user.click(screen.getByRole('button', { name: 'Save Bear rounds' }));

    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(2));
    await screen.findByText('Saved round 1.');
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });
});

describe('WorkoutLogger — deleting a logged set (#1996)', () => {
  const twoSets = () =>
    makeProps({
      lifts: [
        makeLift({
          workingSets: [
            { setNum: 1, totalLoad: 225, reps: 5, amrap: false, existing: { id: 'rec-1', weight: 225, reps: 5, notes: '' } },
            { setNum: 2, totalLoad: 225, reps: 5, amrap: false },
          ],
        }),
      ],
    });
  let confirmSpy: jest.SpyInstance<boolean, [message?: string]>;
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    confirmSpy = jest.spyOn(window, 'confirm');
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    confirmSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it('asks to confirm, deletes the set, and shows it as not logged', async () => {
    const user = userEvent.setup();
    confirmSpy.mockReturnValue(true);
    jest.mocked(deleteLiftRecord).mockResolvedValue(undefined);
    render(<WorkoutLogger {...twoSets()} />);

    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    await user.click(screen.getByRole('button', { name: 'Delete set 1' }));

    expect(confirmSpy).toHaveBeenCalledWith('Delete set 1? This can’t be undone.');
    expect(deleteLiftRecord).toHaveBeenCalledWith('5-3-1', 'rec-1', undefined);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit set 1' })).not.toBeInTheDocument());
    expect(screen.getAllByRole('button', { name: /^Log set \d+$/ })).toHaveLength(2);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    // The status line says so, replacing any earlier "Logged" message.
    expect(screen.getByText('Deleted Back Squat, set 1.').closest('[aria-live]')).not.toBeNull();
  });

  it('keeps a deleted set not logged when a refresh read before the delete lands', async () => {
    const user = userEvent.setup();
    confirmSpy.mockReturnValue(true);
    jest.mocked(deleteLiftRecord).mockResolvedValue(undefined);
    const { rerender } = render(<WorkoutLogger {...twoSets()} />);

    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    await user.click(screen.getByRole('button', { name: 'Delete set 1' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit set 1' })).not.toBeInTheDocument());
    // The stale refresh: new lifts, still carrying the deleted set.
    rerender(<WorkoutLogger {...twoSets()} />);

    expect(screen.queryByRole('button', { name: 'Edit set 1' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Log set \d+$/ })).toHaveLength(2);
  });

  it('offers a set logged off plan again at the planned weight and reps, before and after a reload (#2502)', async () => {
    const user = userEvent.setup();
    confirmSpy.mockReturnValue(true);
    jest.mocked(deleteLiftRecord).mockResolvedValue(undefined);
    const offPlan = (logged: boolean) =>
      makeProps({
        lifts: [
          makeLift({
            workingSets: [
              {
                setNum: 1,
                totalLoad: 225,
                reps: 5,
                amrap: false,
                ...(logged && { existing: { id: 'rec-1', weight: 235, reps: 6, notes: 'grindy' } }),
              },
            ],
          }),
        ],
      });
    const { unmount } = render(<WorkoutLogger {...offPlan(true)} />);

    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    await user.click(screen.getByRole('button', { name: 'Delete set 1' }));
    await screen.findByRole('button', { name: 'Log set 1' });

    expect(screen.getByRole('spinbutton', { name: 'Set 1 weight in lbs' })).toHaveValue(225);
    expect(screen.getByRole('spinbutton', { name: 'Set 1 reps' })).toHaveValue(5);
    expect(screen.getByRole('textbox', { name: /Set 1 notes/ })).toHaveValue('');

    // A reload reads the workout without the deleted set.
    unmount();
    render(<WorkoutLogger {...offPlan(false)} />);
    expect(screen.getByRole('spinbutton', { name: 'Set 1 weight in lbs' })).toHaveValue(225);
    expect(screen.getByRole('spinbutton', { name: 'Set 1 reps' })).toHaveValue(5);
  });

  it('drops a deleted drop set’s stages when the plan has none (#2502)', async () => {
    const user = userEvent.setup();
    confirmSpy.mockReturnValue(true);
    jest.mocked(deleteLiftRecord).mockResolvedValue(undefined);
    const logged = { id: 'rec-1', weight: 225, reps: 5, notes: '', setStyle: 'drop' as const, stages: [{ weight: 185, reps: 6 }] };
    render(
      <WorkoutLogger
        {...makeProps({ lifts: [makeLift({ workingSets: [{ setNum: 1, totalLoad: 225, reps: 5, amrap: false, existing: logged }] })] })}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    expect(screen.getByLabelText(/^Set 1 drop 1 weight in lbs$/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete set 1' }));
    await screen.findByRole('button', { name: 'Log set 1' });

    expect(screen.queryByLabelText(/^Set 1 drop 1 weight in lbs$/)).not.toBeInTheDocument();
  });

  it('sends nothing when the lifter cancels', async () => {
    const user = userEvent.setup();
    confirmSpy.mockReturnValue(false);
    render(<WorkoutLogger {...twoSets()} />);

    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    await user.click(screen.getByRole('button', { name: 'Delete set 1' }));

    expect(deleteLiftRecord).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^Save set \d+$/ })).toBeInTheDocument();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("shows the API's reason when imported history refuses the delete", async () => {
    const user = userEvent.setup();
    confirmSpy.mockReturnValue(true);
    const reason = "Macrocycle 1 of '5-3-1' is imported history and can't be changed. Undo its import to correct it.";
    jest.mocked(deleteLiftRecord).mockRejectedValue(new ApiClientError(reason, 409, 'macrocycle-read-only'));
    render(<WorkoutLogger {...twoSets()} />);

    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    await user.click(screen.getByRole('button', { name: 'Delete set 1' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(reason);
    expect(screen.getByRole('button', { name: /^Save set \d+$/ })).toBeInTheDocument();
    expect(mockRefresh).not.toHaveBeenCalled();
    jest.mocked(console.error).mockRestore();
  });
});

describe('WorkoutLogger — in-progress set draft persistence (#878)', () => {
  // Matches makeProps()/makeLift()'s defaults: program '5-3-1', macrocycleNum 1, workoutNum 1,
  // lift 'Back Squat', setNum 1.
  const DRAFT_KEY = buildDraftKey('5-3-1', 1, 1, 'Back Squat', 1);

  it('persists an in-progress (unsubmitted) set to localStorage as the user types', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps()} />);

    await user.clear(screen.getByLabelText(/^Set \d+ weight in lbs$/));
    await user.type(screen.getByLabelText(/^Set \d+ weight in lbs$/), '225');

    const raw = window.localStorage.getItem(DRAFT_KEY);
    if (raw === null) throw new Error('expected a draft to be persisted');
    // The weight was typed, which the draft records so a re-plan leaves it (#1153); the reps
    // weren't, so a re-plan may change them (#1211).
    expect(JSON.parse(raw)).toEqual({ weight: '225', reps: '5', notes: '', weightTyped: true, repsTyped: false });
  });

  it('restores an in-progress set after a full remount (simulating a reload)', async () => {
    const user = userEvent.setup();
    const props = makeProps();
    const { unmount } = render(<WorkoutLogger {...props} />);

    await user.clear(screen.getByLabelText(/^Set \d+ weight in lbs$/));
    await user.type(screen.getByLabelText(/^Set \d+ weight in lbs$/), '225');
    await user.type(screen.getByPlaceholderText('Notes (optional)'), 'felt heavy');
    unmount();

    render(<WorkoutLogger {...props} />);
    expect(screen.getByLabelText(/^Set \d+ weight in lbs$/)).toHaveValue(225);
    expect(screen.getByPlaceholderText('Notes (optional)')).toHaveValue('felt heavy');
  });

  it('clears the persisted draft after a successful log submission', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue(LOGGED);
    render(<WorkoutLogger {...makeProps()} />);

    await user.clear(screen.getByLabelText(/^Set \d+ weight in lbs$/));
    await user.type(screen.getByLabelText(/^Set \d+ weight in lbs$/), '225');
    expect(window.localStorage.getItem(DRAFT_KEY)).not.toBeNull();

    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));
    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(1));

    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it('ignores a stale leftover draft when editing an already-logged set', async () => {
    const user = userEvent.setup();
    // Simulate a draft typed before this set was logged elsewhere (e.g. a different
    // tab) — it must never leak into the edit form, which should reflect the real
    // logged record instead.
    window.localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ weight: '999', reps: '99', notes: 'stale' }),
    );

    render(
      <WorkoutLogger
        {...makeProps({
          lifts: [
            makeLift({
              workingSets: [{ setNum: 1, totalLoad: 100, reps: 5, amrap: false, existing: LOGGED }],
            }),
          ],
        })}
      />,
    );

    // Read-only summary reflects the real logged record, never the stale draft.
    expect(screen.getByText(/225 lbs/)).toBeInTheDocument();
    expect(screen.queryByText(/999/)).not.toBeInTheDocument();

    // Entering edit mode also must not pick up the stray draft.
    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    expect(screen.getByLabelText(/^Set \d+ weight in lbs$/)).toHaveValue(225);
    expect(screen.getByLabelText(/^Set \d+ reps$/)).toHaveValue(5);
    expect(screen.getByPlaceholderText('Notes (optional)')).toHaveValue('');
  });
});

describe('WorkoutLogger — a lift planned twice in a day (#1027)', () => {
  const first = makeLift();
  const second = makeLift({ occurrence: 1, workingSets: [{ setNum: 1, totalLoad: 60, reps: 12, amrap: false }] });

  it('logging a set on one occurrence leaves the other unlogged', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue(LOGGED);
    render(<WorkoutLogger {...makeProps({ lifts: [first, second] })} />);

    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));
    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('button', { name: /^Overview/ }));

    expect(screen.getAllByText(/\d\/1 sets/).map((el) => el.textContent)).toEqual(['1/1 sets', '0/1 sets']);
  });

  it('logs a set on the second occurrence against that occurrence', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue({ ...LOGGED, occurrence: 1, weight: 60, reps: 12 });
    render(<WorkoutLogger {...makeProps({ lifts: [first, second] })} />);

    const [, secondDot] = screen.getAllByRole('button', { name: 'Go to Back Squat' });
    if (!secondDot) throw new Error('expected a navigation dot for each Back Squat occurrence');
    await user.click(secondDot);
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    await waitFor(() =>
      expect(mockCreateLiftRecord).toHaveBeenCalledWith(
        '5-3-1',
        expect.objectContaining({ lift: 'Back Squat', occurrence: 1, setNum: 1, weight: 60, reps: 12 }),
        undefined,
        expect.any(String),
      ),
    );
  });

  it('keeps each occurrence’s in-progress draft apart', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps({ lifts: [first, second] })} />);

    const [, secondDot] = screen.getAllByRole('button', { name: 'Go to Back Squat' });
    if (!secondDot) throw new Error('expected a navigation dot for each Back Squat occurrence');
    await user.click(secondDot);
    await user.clear(screen.getByLabelText(/^Set \d+ reps$/));
    await user.type(screen.getByLabelText(/^Set \d+ reps$/), '10');

    expect(window.localStorage.getItem(buildDraftKey('5-3-1', 1, 1, 'Back Squat', 1, 1))).toContain('"reps":"10"');
    expect(window.localStorage.getItem(buildDraftKey('5-3-1', 1, 1, 'Back Squat', 1))).toBeNull();
    // A first occurrence keeps the key a draft had before occurrences existed.
    expect(buildDraftKey('5-3-1', 1, 1, 'Back Squat', 1, 0)).toBe(buildDraftKey('5-3-1', 1, 1, 'Back Squat', 1));
  });
});

describe('WorkoutLogger — focus lifts (#1060)', () => {
  const raise = makeLift({
    lift: 'Lateral Raise',
    workingSets: [{ setNum: 1, totalLoad: 25, reps: 12, amrap: false }],
    focus: { area: 'Shoulders', summary: '1 × 10–12' },
  });

  it('marks a focus lift with its area and prescription', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift(), raise] })} />);

    expect(screen.queryByText(/Focus work/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Go to Lateral Raise' }));
    expect(screen.getByText('Focus work · Shoulders · 1 × 10–12')).toBeInTheDocument();
  });

  // Held, so it never moves the program's max: it follows its block's progression (#2232).
  it('logs a focus set as a held lift record against the workout', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue({ ...LOGGED, lift: 'Lateral Raise', weight: 25, reps: 12 });
    render(<WorkoutLogger {...makeProps({ lifts: [raise] })} />);

    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    await waitFor(() =>
      expect(mockCreateLiftRecord).toHaveBeenCalledWith('5-3-1', {
        program: '5-3-1',
        macrocycleNum: 1,
        workoutNum: 1,
        date: '2026-07-08',
        lift: 'Lateral Raise',
        setNum: 1,
        weight: 25,
        reps: 12,
        notes: undefined,
        holdsMax: true,
      }, undefined,
      expect.any(String),),
    );
  });

  it('lets the workout finish with its focus sets unlogged', () => {
    const squat = makeLift({
      workingSets: [{ setNum: 1, totalLoad: 225, reps: 5, amrap: false, existing: { id: 'rec-1', weight: 225, reps: 5, notes: '' } }],
    });
    render(<WorkoutLogger {...makeProps({ lifts: [squat, raise] })} />);

    expect(screen.getByRole('button', { name: 'Finish workout' })).toBeInTheDocument();
  });
});

describe('WorkoutLogger — a renumbered macrocycle (#1198)', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sends the macrocycle id with the write', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue(LOGGED);
    render(<WorkoutLogger {...makeProps({ macrocycleId: 'mc-a' })} />);

    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalled());
    expect(mockCreateLiftRecord.mock.calls[0]?.[2]).toBe('mc-a');
  });

  it('reloads at the new number when the API says the macrocycle moved, and keeps the draft', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockRejectedValue(
      new ApiClientError('moved', 409, 'macrocycle-moved', { code: 'macrocycle-moved', macrocycleNum: 2 }),
    );
    window.history.pushState({}, '', '/macrocycle/1/workout/1?from=history');
    render(<WorkoutLogger {...makeProps({ macrocycleId: 'mc-a' })} />);

    await user.clear(screen.getByLabelText(/^Set \d+ weight in lbs$/));
    await user.type(screen.getByLabelText(/^Set \d+ weight in lbs$/), '225');
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    await waitFor(() => expect(mockAssign).toHaveBeenCalledWith('/macrocycle/2/workout/1?from=history'));
    window.history.pushState({}, '', '/');
    expect(screen.queryByText('Failed to log set. Try again.')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(buildDraftKey('5-3-1', 1, 1, 'Back Squat', 1, undefined, 'mc-a'))).not.toBeNull();
  });

  it('reloads the page when the API asks for the macrocycle id, without an error (#1200)', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockRejectedValue(
      new ApiClientError('Reload the page and try again.', 400, 'macrocycle-id-required', { code: 'macrocycle-id-required' }),
    );
    window.history.pushState({}, '', '/macrocycle/1/workout/1?from=history');
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    await waitFor(() => expect(mockAssign).toHaveBeenCalledWith('/macrocycle/1/workout/1?from=history'));
    window.history.pushState({}, '', '/');
    expect(screen.queryByText('Failed to log set. Try again.')).not.toBeInTheDocument();
  });

  it('reloads a logged workout once its date changes, so its sets carry their new ids (#1997)', async () => {
    jest.mocked(rescheduleWorkout).mockResolvedValue(undefined);
    window.history.pushState({}, '', '/macrocycle/1/workout/1?from=history');
    try {
      render(<WorkoutLogger {...makeProps({ isReadOnly: true })} />);

      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-10' } });

      await waitFor(() => expect(mockAssign).toHaveBeenCalledWith('/macrocycle/1/workout/1?from=history'));
    } finally {
      window.history.pushState({}, '', '/');
    }
  });

  it('puts a logged workout’s date back and says why when the change is refused, after its one reload (#1200)', async () => {
    const reload = new ApiClientError("This page of '5-3-1' doesn't say which macrocycle it's for. Reload the page and try again.", 400, 'macrocycle-id-required');
    jest.mocked(rescheduleWorkout).mockRejectedValue(reload);
    window.history.pushState({}, '', '/macrocycle/1/workout/1');
    // The page was already reloaded for a missing id a moment ago.
    window.sessionStorage.setItem('macrocycle-id-reload', JSON.stringify({ page: '/macrocycle/1/workout/1', at: Date.now() }));
    try {
      render(<WorkoutLogger {...makeProps({ isReadOnly: true })} />);

      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-07-10' } });

      await waitFor(() => expect(screen.getByText(/doesn't say which macrocycle it's for/)).toBeInTheDocument());
      expect(screen.getByLabelText('Date')).toHaveValue('2026-07-08');
      expect(mockAssign).not.toHaveBeenCalled();
    } finally {
      window.sessionStorage.clear();
      window.history.pushState({}, '', '/');
    }
  });

  it('asks for a retry while an import holds the lock, without reloading', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockRejectedValue(new ApiClientError('An import is changing your macrocycles. Try again in a moment.', 409, 'import-in-progress'));
    render(<WorkoutLogger {...makeProps({ macrocycleId: 'mc-a' })} />);

    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    await waitFor(() => expect(screen.getByText(/An import is changing your macrocycles/)).toBeInTheDocument());
    expect(mockAssign).not.toHaveBeenCalled();
  });

  it('asks for a reload, not a retry, when the macrocycle the page shows no longer exists', async () => {
    const user = userEvent.setup();
    const msg = "This page's macrocycle of '5-3-1' no longer exists. Reload the page to see the current one.";
    mockCreateLiftRecord.mockRejectedValue(new ApiClientError(msg, 404, 'macrocycle-not-found'));
    render(<WorkoutLogger {...makeProps({ macrocycleId: 'mc-a' })} />);

    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    await waitFor(() => expect(screen.getByText(msg)).toBeInTheDocument());
    expect(screen.queryByText('Failed to log set. Try again.')).not.toBeInTheDocument();
    expect(mockAssign).not.toHaveBeenCalled();
  });

  it('reports a duplicate-set 409 as before, without reloading', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockRejectedValue(new ApiClientError('duplicate', 409));
    render(<WorkoutLogger {...makeProps({ macrocycleId: 'mc-a' })} />);

    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    await waitFor(() => expect(screen.getByText('Failed to log set. Try again.')).toBeInTheDocument());
    expect(mockAssign).not.toHaveBeenCalled();
  });
});

describe('WorkoutLogger — lift modifications (#1152)', () => {
  const modification = (
    id: string,
    name: string,
    extra: Partial<LiftModificationResponse> = {},
  ): LiftModificationResponse => ({
    id,
    lift: 'back-squat',
    name,
    description: '',
    maxMode: 'none',
    takesAmount: false,
    defaultAmount: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    ...extra,
  });
  const PAUSED = modification('m-paused', 'Paused', { description: 'Two seconds at the bottom' });
  const PAUSED_REF = [{ id: 'm-paused', name: 'Paused' }];
  const twoSets = (set1?: WorkingSetData['existing']) =>
    makeLift({
      workingSets: [
        { setNum: 1, totalLoad: 225, reps: 5, amrap: false, ...(set1 && { existing: set1 }) },
        { setNum: 2, totalLoad: 225, reps: 5, amrap: false },
      ],
    });
  const createdBody = (call: number) => mockCreateLiftRecord.mock.calls[call]?.[1];

  it("records each set's own modifications", async () => {
    const user = userEvent.setup();
    mockFetchLiftModifications.mockResolvedValue([PAUSED]);
    mockCreateLiftRecord
      .mockResolvedValueOnce(LOGGED)
      .mockResolvedValueOnce({ ...LOGGED, id: 'rec-2', setNum: 2, modifications: PAUSED_REF });
    render(<WorkoutLogger {...makeProps({ lifts: [twoSets()] })} />);

    const toggle = await screen.findByRole('button', { name: 'Paused', pressed: false });
    expect(mockFetchLiftModificationsByLift).toHaveBeenCalledWith(['Back Squat']);
    const [logSet1] = screen.getAllByRole('button', { name: /^Log set \d+$/ });
    if (!logSet1) throw new Error('expected a Log button for set 1');
    await user.click(logSet1);
    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(1));
    await user.click(toggle);
    expect(screen.getByRole('button', { name: 'Paused', pressed: true })).toBeInTheDocument();
    expect(screen.getByText('Two seconds at the bottom')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));
    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(2));
    await backToLift(user);

    expect(createdBody(0)).not.toHaveProperty('modifications');
    expect(createdBody(1)).toEqual(expect.objectContaining({ setNum: 2, modifications: ['m-paused'] }));
    // Set 1 keeps what it recorded; set 2 names its modification.
    expect(screen.getByText('225 lbs × 5')).toBeInTheDocument();
    expect(screen.getByText('225 lbs × 5 · Paused')).toBeInTheDocument();
  });

  it("reads every lift's modifications in one request, and shows each lift its own (#1242)", async () => {
    const user = userEvent.setup();
    const WIDE = modification('m-wide', 'Wide grip', { lift: 'bench-press' });
    mockFetchLiftModificationsByLift.mockResolvedValue({ 'Back Squat': [PAUSED], 'Bench Press': [WIDE], Deadlift: [] });
    const lifts = [makeLift(), makeLift({ lift: 'Bench Press' }), makeLift({ lift: 'Deadlift' }), makeLift({ occurrence: 1 })];
    render(<WorkoutLogger {...makeProps({ lifts })} />);

    expect(await screen.findByRole('group', { name: 'Back Squat modifications' })).toHaveTextContent('Paused');
    expect(mockFetchLiftModificationsByLift).toHaveBeenCalledTimes(1);
    expect(mockFetchLiftModificationsByLift).toHaveBeenCalledWith(['Back Squat', 'Bench Press', 'Deadlift']);
    expect(mockFetchLiftModifications).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Go to Bench Press' }));
    const bench = screen.getByRole('group', { name: 'Bench Press modifications' });
    expect(within(bench).getByRole('button', { name: 'Wide grip', pressed: false })).toBeInTheDocument();
    expect(within(bench).queryByRole('button', { name: 'Paused' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Go to Deadlift' }));
    expect(screen.getByRole('button', { name: 'Add modification' })).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { pressed: false })).toEqual([]);
    expect(mockFetchLiftModificationsByLift).toHaveBeenCalledTimes(1);
  });

  it('treats a lift the response leaves out as a failed read, not a lift with none (#1242)', async () => {
    mockFetchLiftModificationsByLift.mockResolvedValue({});
    render(<WorkoutLogger {...makeProps()} />);

    expect(await screen.findByText("Modifications didn't load, so sets log without them.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add modification' })).not.toBeInTheDocument();
  });

  it("starts a slot's start-on modification on, and a replaced slot's off (#1155)", async () => {
    const user = userEvent.setup();
    const WIDE = modification('m-wide', 'Wide grip');
    mockFetchLiftModifications.mockResolvedValue([WIDE]);
    mockCreateLiftRecord.mockResolvedValue(LOGGED);
    const { unmount } = render(<WorkoutLogger {...makeProps({ lifts: [makeLift({ startOn: ['m-wide'] })] })} />);

    expect(await screen.findByRole('button', { name: 'Wide grip', pressed: true })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));
    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(1));
    expect(createdBody(0)).toEqual(expect.objectContaining({ modifications: ['m-wide'] }));
    unmount();
    window.localStorage.clear();

    // After a Manage Lifts `replace` the page leaves `startOn` out.
    mockCreateLiftRecord.mockClear();
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift()] })} />);
    expect(await screen.findByRole('button', { name: 'Wide grip', pressed: false })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));
    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(1));
    expect(createdBody(0)).not.toHaveProperty('modifications');
  });

  it('shows no toggles and sends no modifications for a lift without any', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue(LOGGED);
    // The page brings the empty list, so the row shows from the first render and the test doesn't
    // wait on the client read, which can run past `findBy`'s 1 s on a loaded full run (#2884).
    render(<WorkoutLogger {...makeProps({ modifications: { 'Back Squat': [] } })} />);

    expect(screen.getByRole('button', { name: 'Add modification' })).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { pressed: false })).toEqual([]);
    expect(screen.queryAllByRole('button', { pressed: true })).toEqual([]);
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(1));
    expect(createdBody(0)).not.toHaveProperty('modifications');
  });

  it('shows the toggles the page loaded from the first render, and keeps them when its own read fails (#2484)', async () => {
    mockFetchLiftModifications.mockRejectedValue(new Error('offline'));
    render(<WorkoutLogger {...makeProps({ modifications: { 'Back Squat': [PAUSED] } })} />);

    expect(screen.getByRole('button', { name: 'Paused' })).toBeInTheDocument();
    await waitFor(() => expect(mockLogClientError).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'Paused' })).toBeInTheDocument();
  });

  it('brings an older copy of the page up to date from its own read (#2484)', async () => {
    mockFetchLiftModifications.mockResolvedValue([PAUSED]);
    render(<WorkoutLogger {...makeProps({ modifications: { 'Back Squat': [] } })} />);

    expect(await screen.findByRole('button', { name: 'Paused' })).toBeInTheDocument();
  });

  it('keeps a modification added while its own read runs, and refreshes the page’s copy (#2484)', async () => {
    const user = userEvent.setup();
    let answer: (byLift: Record<string, LiftModificationResponse[]>) => void = () => undefined;
    mockFetchLiftModificationsByLift.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    mockCreateLiftModification.mockResolvedValue({ ok: true, data: PAUSED });
    render(<WorkoutLogger {...makeProps({ modifications: { 'Back Squat': [] } })} />);
    await user.click(screen.getByRole('button', { name: 'Add modification' }));
    await user.type(screen.getByRole('textbox', { name: /modification/i }), 'Paused{Enter}');
    expect(await screen.findByRole('button', { name: 'Paused', pressed: true })).toBeInTheDocument();
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    await act(async () => answer({ 'Back Squat': [] }));

    expect(screen.getByRole('button', { name: 'Paused', pressed: true })).toBeInTheDocument();
  });

  it('takes a refreshed page’s lists for a lift just swapped in, and for one whose read failed (#2484)', async () => {
    mockFetchLiftModifications.mockRejectedValue(new Error('offline'));
    const { rerender } = render(<WorkoutLogger {...makeProps({ modifications: null })} />);
    const failed = "Modifications didn't load, so sets log without them.";
    expect(await screen.findByText(failed)).toBeInTheDocument();

    rerender(<WorkoutLogger {...makeProps({ modifications: { 'Back Squat': [PAUSED] } })} />);
    expect(screen.queryByText(failed)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Paused' })).toBeInTheDocument();

    rerender(<WorkoutLogger {...makeProps({ lifts: [makeLift({ lift: 'Deadlift' })], modifications: { Deadlift: [PAUSED] } })} />);
    expect(screen.getByRole('button', { name: 'Paused' })).toBeInTheDocument();
  });

  it('matches the server’s render when this device saved other toggles (#2484)', async () => {
    mockFetchLiftModifications.mockResolvedValue([PAUSED]);
    const user = userEvent.setup();
    const errSpy = jest.spyOn(console, 'error');
    const props = makeProps({ modifications: { 'Back Squat': [PAUSED] } });
    const { unmount } = render(<WorkoutLogger {...props} />);
    await user.click(screen.getByRole('button', { name: 'Paused' }));
    unmount();

    const container = document.createElement('div');
    document.body.append(container);
    container.innerHTML = renderToString(<WorkoutLogger {...props} />);
    // The server knows nothing of this device's storage.
    expect(container.querySelector('[aria-pressed="true"]')).toBeNull();
    render(<WorkoutLogger {...props} />, { container, hydrate: true });

    expect(await screen.findByRole('button', { name: 'Paused', pressed: true })).toBeInTheDocument();
    expect(errSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
    container.remove();
  });

  it('hides the toggles and still logs a set when the fetch fails', async () => {
    const user = userEvent.setup();
    const failure = new Error('API 503 Service Unavailable for /lifts/modifications');
    mockFetchLiftModifications.mockRejectedValue(failure);
    mockCreateLiftRecord.mockResolvedValue(LOGGED);
    render(<WorkoutLogger {...makeProps()} />);

    await waitFor(() =>
      expect(mockLogClientError).toHaveBeenCalledWith('fetchLiftModificationsByLift', failure, {
        program: '5-3-1',
        lifts: 'Back Squat',
      }),
    );
    expect(screen.queryByRole('button', { name: 'Add modification' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Back Squat modifications' })).not.toBeInTheDocument();
    expect(await screen.findByText("Modifications didn't load, so sets log without them.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(1));
    await backToLift(user);
    expect(createdBody(0)).not.toHaveProperty('modifications');
    expect(screen.getByText('225 lbs × 5')).toBeInTheDocument();
  });

  it("starts from the occurrence's last logged set", async () => {
    const user = userEvent.setup();
    mockFetchLiftModifications.mockResolvedValue([PAUSED]);
    mockCreateLiftRecord.mockResolvedValue({ ...LOGGED, id: 'rec-2', setNum: 2 });
    render(<WorkoutLogger {...makeProps({ lifts: [twoSets({ ...LOGGED, modifications: PAUSED_REF })] })} />);

    expect(screen.getByText('225 lbs × 5 · Paused')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Paused', pressed: true })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    await waitFor(() =>
      expect(createdBody(0)).toEqual(expect.objectContaining({ setNum: 2, modifications: ['m-paused'] })),
    );
  });

  describe('load amounts (#2157)', () => {
    const VEST = modification('m-vest', 'Vest', { takesAmount: true, defaultAmount: 20 });
    const VEST_REF = [{ id: 'm-vest', name: 'Vest', amount: 30 }];

    it("starts the amount from the modification's default, sends what is typed, and shows it on the set", async () => {
      const user = userEvent.setup();
      mockFetchLiftModifications.mockResolvedValue([VEST]);
      mockCreateLiftRecord.mockResolvedValue({
        ...LOGGED,
        modifications: [{ id: 'm-vest', name: 'Vest', amount: 25 }],
      });
      render(<WorkoutLogger {...makeProps({ lifts: [twoSets()] })} />);

      await user.click(await screen.findByRole('button', { name: 'Vest', pressed: false }));
      const field = screen.getByLabelText('Vest amount (lb)');
      expect(field).toHaveValue(20);
      await user.clear(field);
      await user.type(field, '25');
      const [logSet1] = screen.getAllByRole('button', { name: /^Log set \d+$/ });
      if (!logSet1) throw new Error('expected a Log button for set 1');
      await user.click(logSet1);

      await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(1));
      expect(createdBody(0)).toEqual(
        expect.objectContaining({ modifications: ['m-vest'], modificationAmounts: { 'm-vest': 25 } }),
      );
      expect(await screen.findByText('225 lbs × 5 · Vest 25 lb')).toBeInTheDocument();
    });

    it('keeps an amount typed before the page was left, until a set logs it (#2293)', async () => {
      const user = userEvent.setup();
      mockFetchLiftModifications.mockResolvedValue([VEST]);
      // Set 1 is logged with the vest, so the toggle is on with no draft of its own.
      const lifts = [twoSets({ ...LOGGED, modifications: VEST_REF })];
      const first = render(<WorkoutLogger {...makeProps({ lifts })} />);
      const field = await screen.findByLabelText('Vest amount (lb)');
      await user.clear(field);
      await user.type(field, '25');
      first.unmount();

      const second = render(<WorkoutLogger {...makeProps({ lifts })} />);
      expect(await screen.findByLabelText('Vest amount (lb)')).toHaveValue(25);
      mockCreateLiftRecord.mockResolvedValue({
        ...LOGGED,
        id: 'rec-2',
        setNum: 2,
        modifications: [{ id: 'm-vest', name: 'Vest', amount: 25 }],
      });
      await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));
      await backToLift(user);
      expect(await screen.findByText('225 lbs × 5 · Vest 25 lb')).toBeInTheDocument();
      second.unmount();

      // Set 1's amount again, as the server holds it here: the typed one went with the set it logged.
      render(<WorkoutLogger {...makeProps({ lifts })} />);
      expect(await screen.findByLabelText('Vest amount (lb)')).toHaveValue(30);
    });

    it('keeps an amount typed while a log was in flight, and one for a modification that is off (#2293)', async () => {
      const user = userEvent.setup();
      const BELT = modification('m-belt', 'Belt', { takesAmount: true, defaultAmount: 10 });
      mockFetchLiftModifications.mockResolvedValue([VEST, BELT]);
      const lifts = [twoSets()];
      const retype = async (label: string, value: string) => {
        await user.clear(screen.getByLabelText(label));
        await user.type(screen.getByLabelText(label), value);
      };
      const first = render(<WorkoutLogger {...makeProps({ lifts })} />);
      await user.click(await screen.findByRole('button', { name: 'Belt', pressed: false }));
      await retype('Belt amount (lb)', '45');
      await user.click(screen.getByRole('button', { name: 'Belt', pressed: true }));
      await user.click(screen.getByRole('button', { name: 'Vest', pressed: false }));
      await retype('Vest amount (lb)', '25');

      let logged: (record: typeof LOGGED & { modifications: { id: string; name: string; amount: number }[] }) => void = () => {};
      mockCreateLiftRecord.mockReturnValue(new Promise((resolve) => { logged = resolve as typeof logged; }));
      const [logSet1] = screen.getAllByRole('button', { name: /^Log set \d+$/ });
      if (!logSet1) throw new Error('expected a Log button for set 1');
      await user.click(logSet1);
      await retype('Vest amount (lb)', '35');
      await act(async () => logged({ ...LOGGED, modifications: [{ id: 'm-vest', name: 'Vest', amount: 25 }] }));
      expect(await screen.findByText('225 lbs × 5 · Vest 25 lb')).toBeInTheDocument();
      first.unmount();

      const existing = { ...LOGGED, modifications: [{ id: 'm-vest', name: 'Vest', amount: 25 }] };
      render(<WorkoutLogger {...makeProps({ lifts: [twoSets(existing)] })} />);
      expect(await screen.findByLabelText('Vest amount (lb)')).toHaveValue(35);
      await user.click(screen.getByRole('button', { name: 'Belt', pressed: false }));
      expect(screen.getByLabelText('Belt amount (lb)')).toHaveValue(45);
    });

    it('keeps an amount typed before the page had the macrocycle’s id (#1198)', async () => {
      const user = userEvent.setup();
      mockFetchLiftModifications.mockResolvedValue([VEST]);
      const lifts = [twoSets({ ...LOGGED, modifications: VEST_REF })];
      const first = render(<WorkoutLogger {...makeProps({ lifts })} />);
      const field = await screen.findByLabelText('Vest amount (lb)');
      await user.clear(field);
      await user.type(field, '25');
      first.unmount();

      render(<WorkoutLogger {...makeProps({ lifts, macrocycleId: 'mc-a' })} />);
      expect(await screen.findByLabelText('Vest amount (lb)')).toHaveValue(25);
    });

    it("starts from the last logged set's amount, ahead of the default", async () => {
      mockFetchLiftModifications.mockResolvedValue([VEST]);
      render(<WorkoutLogger {...makeProps({ lifts: [twoSets({ ...LOGGED, modifications: VEST_REF })] })} />);

      expect(screen.getByText('225 lbs × 5 · Vest 30 lb')).toBeInTheDocument();
      expect(await screen.findByLabelText('Vest amount (lb)')).toHaveValue(30);
    });

    it('sends no amount for a blank field, and shows no field while the toggle is off', async () => {
      const user = userEvent.setup();
      mockFetchLiftModifications.mockResolvedValue([modification('m-vest', 'Vest', { takesAmount: true })]);
      mockCreateLiftRecord.mockResolvedValue({ ...LOGGED, modifications: [{ id: 'm-vest', name: 'Vest' }] });
      render(<WorkoutLogger {...makeProps({ lifts: [twoSets()] })} />);

      const toggle = await screen.findByRole('button', { name: 'Vest', pressed: false });
      expect(screen.queryByLabelText('Vest amount (lb)')).not.toBeInTheDocument();
      await user.click(toggle);
      expect(screen.getByLabelText('Vest amount (lb)')).toHaveValue(null);
      const [logSet1] = screen.getAllByRole('button', { name: /^Log set \d+$/ });
      if (!logSet1) throw new Error('expected a Log button for set 1');
      await user.click(logSet1);

      await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(1));
      expect(createdBody(0)).toEqual(expect.objectContaining({ modifications: ['m-vest'] }));
      expect(createdBody(0)).not.toHaveProperty('modificationAmounts');
    });
  });

  it('keeps a toggle changed after a logged set across a reload, and clears it when the next set logs', async () => {
    const user = userEvent.setup();
    const draftKey = buildModificationsDraftKey('5-3-1', 1, 1, 'Back Squat');
    mockFetchLiftModifications.mockResolvedValue([PAUSED]);
    mockCreateLiftRecord.mockResolvedValue({ ...LOGGED, id: 'rec-2', setNum: 2 });
    const lifts = [twoSets({ ...LOGGED, modifications: PAUSED_REF })];
    const { unmount } = render(<WorkoutLogger {...makeProps({ lifts })} />);
    await user.click(await screen.findByRole('button', { name: 'Paused', pressed: true }));
    unmount();

    // The page reloads: set 1 still names Paused, but the lifter turned it off for set 2.
    render(<WorkoutLogger {...makeProps({ lifts })} />);
    expect(await screen.findByRole('button', { name: 'Paused', pressed: false })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(1));
    expect(createdBody(0)).not.toHaveProperty('modifications');
    expect(window.localStorage.getItem(draftKey)).toBeNull();
  });

  it('sends the starting toggles for a set logged before the list loads', async () => {
    const user = userEvent.setup();
    mockFetchLiftModifications.mockReturnValue(new Promise(() => {}));
    mockCreateLiftRecord.mockResolvedValue({ ...LOGGED, id: 'rec-2', setNum: 2, modifications: PAUSED_REF });
    render(<WorkoutLogger {...makeProps({ lifts: [twoSets({ ...LOGGED, modifications: PAUSED_REF })] })} />);

    expect(screen.queryByRole('group', { name: 'Back Squat modifications' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    await waitFor(() =>
      expect(createdBody(0)).toEqual(expect.objectContaining({ setNum: 2, modifications: ['m-paused'] })),
    );
  });

  it('keeps a toggle changed before the first set across a reload, until the workout is finished', async () => {
    const user = userEvent.setup();
    mockFetchLiftModifications.mockResolvedValue([PAUSED]);
    const { unmount } = render(<WorkoutLogger {...makeProps()} />);
    await user.click(await screen.findByRole('button', { name: 'Paused', pressed: false }));
    unmount();

    mockCreateLiftRecord.mockResolvedValue({ ...LOGGED, modifications: PAUSED_REF });
    render(<WorkoutLogger {...makeProps()} />);
    expect(await screen.findByRole('button', { name: 'Paused', pressed: true })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));
    await user.click(await screen.findByRole('button', { name: 'Finish workout' }));

    expect(createdBody(0)).toEqual(expect.objectContaining({ modifications: ['m-paused'] }));
    expect(window.localStorage.getItem(buildModificationsDraftKey('5-3-1', 1, 1, 'Back Squat'))).toBeNull();
  });

  it('refreshes the toggles and keeps the typed set when a modification was removed elsewhere', async () => {
    const user = userEvent.setup();
    mockFetchLiftModifications.mockResolvedValueOnce([PAUSED]).mockResolvedValueOnce([]);
    mockCreateLiftRecord.mockRejectedValue(
      new ApiClientError("'m-paused' is not one of your modifications of Back Squat", 400),
    );
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(await screen.findByRole('button', { name: 'Paused', pressed: false }));
    await user.clear(screen.getByLabelText(/^Set \d+ weight in lbs$/));
    await user.type(screen.getByLabelText(/^Set \d+ weight in lbs$/), '230');
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    expect(await screen.findByText(/A modification on this set was removed/)).toBeInTheDocument();
    expect(mockFetchLiftModifications).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Paused' })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Set \d+ weight in lbs$/)).toHaveValue(230);
  });

  it('keeps the typed set and says the log failed when the refresh after a 400 fails too', async () => {
    const user = userEvent.setup();
    const refreshFailure = new Error('API 503 Service Unavailable for /lifts/modifications');
    mockFetchLiftModifications.mockResolvedValueOnce([PAUSED]).mockRejectedValueOnce(refreshFailure);
    mockCreateLiftRecord.mockRejectedValue(
      new ApiClientError("'m-paused' is not one of your modifications of Back Squat", 400),
    );
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(await screen.findByRole('button', { name: 'Paused', pressed: false }));
    await user.clear(screen.getByLabelText(/^Set \d+ weight in lbs$/));
    await user.type(screen.getByLabelText(/^Set \d+ weight in lbs$/), '230');
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    expect(await screen.findByText('Failed to log set. Try again.')).toBeInTheDocument();
    expect(mockLogClientError).toHaveBeenCalledWith('fetchLiftModifications', refreshFailure, {
      program: '5-3-1',
      lift: 'Back Squat',
    });
    // The toggles already showing stay, and so does the typed set.
    expect(screen.getByRole('button', { name: 'Paused', pressed: true })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Set \d+ weight in lbs$/)).toHaveValue(230);
  });

  it('adds a modification inline and turns it on', async () => {
    const user = userEvent.setup();
    mockCreateLiftModification.mockResolvedValue({ ok: true, data: PAUSED });
    // Strict Mode, as `next dev` runs it: the toggles' updater runs twice and must still end on.
    render(
      <StrictMode>
        <WorkoutLogger {...makeProps()} />
      </StrictMode>,
    );

    await user.click(await screen.findByRole('button', { name: 'Add modification' }));
    await user.type(screen.getByLabelText('Modification name'), 'Paused');
    await user.click(screen.getByRole('button', { name: 'Save modification' }));

    expect(mockCreateLiftModification).toHaveBeenCalledWith({ lift: 'Back Squat', name: 'Paused' });
    expect(await screen.findByRole('button', { name: 'Paused', pressed: true })).toBeInTheDocument();
  });

  it("shows the server's reason when the name is taken", async () => {
    const user = userEvent.setup();
    mockCreateLiftModification.mockResolvedValue({ ok: false, conflictMessage: "Back Squat already has 'Paused'" });
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(await screen.findByRole('button', { name: 'Add modification' }));
    await user.type(screen.getByLabelText('Modification name'), 'Paused');
    await user.click(screen.getByRole('button', { name: 'Save modification' }));

    expect(await screen.findByText("Back Squat already has 'Paused'")).toBeInTheDocument();
  });

  it('keeps a refresh that landed while an inline Add was saving', async () => {
    const user = userEvent.setup();
    const OLD = modification('m-old', 'Old grip');
    const WIDE = modification('m-wide', 'Wide stance');
    let resolveAdd: (value: { ok: true; data: LiftModificationResponse }) => void = () => {};
    // The refresh already lists the modification the Add is creating.
    mockFetchLiftModifications.mockResolvedValueOnce([PAUSED, OLD]).mockResolvedValueOnce([PAUSED, WIDE]);
    mockCreateLiftRecord.mockRejectedValue(
      new ApiClientError("'m-old' is not one of your modifications of Back Squat", 400),
    );
    mockCreateLiftModification.mockReturnValue(new Promise((resolve) => { resolveAdd = resolve; }));
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(await screen.findByRole('button', { name: 'Old grip', pressed: false }));
    await user.click(screen.getByRole('button', { name: 'Add modification' }));
    await user.type(screen.getByLabelText('Modification name'), 'Wide stance');
    await user.click(screen.getByRole('button', { name: 'Save modification' }));
    // While the Add saves, a log finds Old grip removed elsewhere and refreshes the list.
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));
    expect(await screen.findByText(/A modification on this set was removed/)).toBeInTheDocument();
    resolveAdd({ ok: true, data: WIDE });

    expect(await screen.findByRole('button', { name: 'Wide stance', pressed: true })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Wide stance' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Old grip' })).not.toBeInTheDocument();
  });

  it('keeps a toggle changed while a set was logging saved for the next set', async () => {
    const user = userEvent.setup();
    const draftKey = buildModificationsDraftKey('5-3-1', 1, 1, 'Back Squat');
    let resolveLog: (record: LiftRecordResponse) => void = () => {};
    mockFetchLiftModifications.mockResolvedValue([PAUSED]);
    mockCreateLiftRecord.mockReturnValue(new Promise((resolve) => { resolveLog = resolve; }));
    render(<WorkoutLogger {...makeProps({ lifts: [twoSets()] })} />);

    await screen.findByRole('button', { name: 'Paused', pressed: false });
    const [logSet1] = screen.getAllByRole('button', { name: /^Log set \d+$/ });
    if (!logSet1) throw new Error('expected a Log button for set 1');
    await user.click(logSet1);
    await user.click(screen.getByRole('button', { name: 'Paused', pressed: false }));
    resolveLog(LOGGED);

    expect(await screen.findByText('225 lbs × 5')).toBeInTheDocument();
    expect(window.localStorage.getItem(draftKey)).toBe('["m-paused"]');
  });

  it("shows the API's reason for a coded 400 rather than the removed message", async () => {
    const user = userEvent.setup();
    const reason = 'A set can have only one modification with its own max';
    mockFetchLiftModifications.mockResolvedValue([modification('m-wide', 'Wide grip', { maxMode: 'own' })]);
    mockCreateLiftRecord.mockRejectedValue(new ApiClientError(reason, 400, 'one-own-modification'));
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(await screen.findByRole('button', { name: 'Wide grip', pressed: false }));
    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));

    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(mockFetchLiftModifications).toHaveBeenCalledTimes(1);
  });

  it('closes a half-typed Add when the lifter moves to another lift', async () => {
    const user = userEvent.setup();
    render(
      <WorkoutLogger
        {...makeProps({ lifts: [makeLift(), makeLift({ lift: 'Bench Press' })] })}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Add modification' }));
    await user.type(screen.getByLabelText('Modification name'), 'Paused');
    await user.click(screen.getByRole('button', { name: 'Go to Bench Press' }));

    expect(await screen.findByRole('heading', { name: 'Bench Press' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Modification name')).not.toBeInTheDocument();
  });

  it("edits a logged set's modifications", async () => {
    const user = userEvent.setup();
    mockFetchLiftModifications.mockResolvedValue([PAUSED]);
    mockUpdateLiftRecord.mockResolvedValue(LOGGED);
    render(<WorkoutLogger {...makeProps({ lifts: [twoSets({ ...LOGGED, modifications: PAUSED_REF })] })} />);

    await screen.findByRole('button', { name: 'Paused', pressed: true });
    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    const editToggles = within(screen.getByRole('group', { name: 'Set 1 modifications' }));
    await user.click(editToggles.getByRole('button', { name: 'Paused', pressed: true }));
    await user.click(screen.getByRole('button', { name: /^Save set \d+$/ }));

    await waitFor(() =>
      expect(mockUpdateLiftRecord).toHaveBeenCalledWith(
        '5-3-1',
        'rec-1',
        expect.objectContaining({ modifications: [] }),
        undefined,
      ),
    );
    expect(screen.getByText('225 lbs × 5')).toBeInTheDocument();
  });

  it('drops a toggle removed elsewhere from the next save of an edit', async () => {
    const user = userEvent.setup();
    const WIDE = modification('m-wide', 'Wide stance');
    mockFetchLiftModifications.mockResolvedValueOnce([WIDE]).mockResolvedValue([]);
    mockUpdateLiftRecord
      .mockRejectedValueOnce(new ApiClientError("'m-wide' is not one of your modifications of Back Squat", 400))
      .mockResolvedValueOnce(LOGGED);
    render(<WorkoutLogger {...makeProps({ lifts: [twoSets(LOGGED)] })} />);

    await screen.findByRole('button', { name: 'Wide stance', pressed: false });
    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    const editToggles = within(screen.getByRole('group', { name: 'Set 1 modifications' }));
    await user.click(editToggles.getByRole('button', { name: 'Wide stance', pressed: false }));
    await user.click(screen.getByRole('button', { name: /^Save set \d+$/ }));
    expect(await screen.findByText(/A modification on this set was removed/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Save set \d+$/ }));
    await waitFor(() => expect(mockUpdateLiftRecord).toHaveBeenCalledTimes(2));
    expect(mockUpdateLiftRecord.mock.calls[0]?.[2]).toEqual(expect.objectContaining({ modifications: ['m-wide'] }));
    expect(mockUpdateLiftRecord.mock.calls[1]?.[2]).not.toHaveProperty('modifications');
  });

  it("shows the API's reason when an edit adds a second modification with its own max", async () => {
    const user = userEvent.setup();
    const WIDE = modification('m-wide', 'Wide grip', { maxMode: 'own' });
    const reason = 'A set can have only one modification with its own max';
    mockFetchLiftModifications.mockResolvedValue([WIDE]);
    mockUpdateLiftRecord.mockRejectedValue(new ApiClientError(reason, 400, 'one-own-modification'));
    // The set names an archived modification with its own max, which the list leaves out.
    const archived = [{ id: 'm-close', name: 'Close grip' }];
    render(<WorkoutLogger {...makeProps({ lifts: [twoSets({ ...LOGGED, modifications: archived })] })} />);

    await screen.findByRole('button', { name: 'Wide grip', pressed: false });
    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    const editToggles = within(screen.getByRole('group', { name: 'Set 1 modifications' }));
    expect(editToggles.getByRole('button', { name: 'Close grip', pressed: true })).toBeInTheDocument();
    await user.click(editToggles.getByRole('button', { name: 'Wide grip', pressed: false }));
    await user.click(screen.getByRole('button', { name: /^Save set \d+$/ }));

    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(screen.queryByText(/A modification on this set was removed/)).not.toBeInTheDocument();
  });

  it('sends no modifications on an edit that leaves them alone', async () => {
    const user = userEvent.setup();
    mockUpdateLiftRecord.mockResolvedValue(LOGGED);
    render(<WorkoutLogger {...makeProps({ lifts: [twoSets(LOGGED)] })} />);

    await screen.findByRole('button', { name: 'Add modification' });
    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    await user.click(screen.getByRole('button', { name: /^Save set \d+$/ }));

    await waitFor(() => expect(mockUpdateLiftRecord).toHaveBeenCalledTimes(1));
    expect(mockUpdateLiftRecord.mock.calls[0]?.[2]).not.toHaveProperty('modifications');
  });

  it('turns off another modification with its own max', async () => {
    const user = userEvent.setup();
    mockFetchLiftModifications.mockResolvedValue([
      modification('m-wide', 'Wide grip', { maxMode: 'own' }),
      modification('m-close', 'Close grip', { maxMode: 'own' }),
      PAUSED,
    ]);
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(await screen.findByRole('button', { name: 'Paused', pressed: false }));
    await user.click(screen.getByRole('button', { name: 'Wide grip', pressed: false }));
    await user.click(screen.getByRole('button', { name: 'Close grip', pressed: false }));

    expect(screen.getAllByRole('button', { pressed: true }).map((b) => b.textContent)).toEqual([
      'Close grip',
      'Paused',
    ]);
  });

  describe('own max re-planning (#1153)', () => {
    // One warm-up at 50% and two work sets at 100%, so each plan reads straight off its max.
    const SPEC: LiftingProgramSpecResponse = {
      week: 1,
      lift: 'Back Squat',
      order: 1,
      offset: 0,
      increment: 5,
      sets: 2,
      reps: 5,
      amrap: false,
      warmUpPct: '0.5',
      wtDecrementPct: 0,
      activation: '',
    };
    const planned = (liftMax: number) =>
      makeLift({
        warmUpSets: [{ reps: 5, totalLoad: liftMax / 2 }],
        workingSets: [
          { setNum: 1, totalLoad: liftMax, reps: 5, amrap: false },
          { setNum: 2, totalLoad: liftMax, reps: 5, amrap: false },
        ],
        plan: { spec: SPEC, liftMax },
      });
    const WIDE = modification('m-wide', 'Wide grip', { maxMode: 'own' });
    const CLOSE = modification('m-close', 'Close grip', { maxMode: 'own' });
    const weights = () => screen.getAllByLabelText(/^Set \d+ weight in lbs$/).map((i) => (i as HTMLInputElement).value);
    const warmUp = () => within(screen.getByRole('region', { name: 'Warm-up sets' })).getByText(/×/).textContent;

    it("re-plans from the modification's own max, with one own toggle on, and keeps a typed weight", async () => {
      const user = userEvent.setup();
      mockFetchLiftModifications.mockResolvedValue([WIDE, CLOSE, PAUSED]);
      render(<WorkoutLogger {...makeProps({ lifts: [planned(200)], ownMaxes: { 'm-wide': 150, 'm-close': 180 } })} />);

      await user.click(await screen.findByRole('button', { name: 'Paused', pressed: false }));
      expect(weights()).toEqual(['200', '200']);
      expect(warmUp()).toBe('100 lbs × 5');

      await user.click(screen.getByRole('button', { name: 'Wide grip', pressed: false }));
      expect(weights()).toEqual(['150', '150']);
      expect(warmUp()).toBe('75 lbs × 5');
      expect(screen.getByText("Planned from Wide grip's own max.")).toBeInTheDocument();

      // A weight the lifter typed is theirs: a re-plan leaves it.
      const [, set2] = screen.getAllByLabelText(/^Set \d+ weight in lbs$/);
      if (!set2) throw new Error('expected a weight input for set 2');
      await user.clear(set2);
      await user.type(set2, '160');

      await user.click(screen.getByRole('button', { name: 'Close grip', pressed: false }));
      expect(weights()).toEqual(['180', '160']);
      expect(warmUp()).toBe('90 lbs × 5');
      expect(screen.getAllByRole('button', { pressed: true }).map((b) => b.textContent)).toEqual([
        'Close grip',
        'Paused',
      ]);

      // Off again, the lift's own max plans it; a modification with no own max (Paused) doesn't.
      await user.click(screen.getByRole('button', { name: 'Close grip', pressed: true }));
      expect(weights()).toEqual(['200', '160']);
      expect(warmUp()).toBe('100 lbs × 5');
    });

    it("re-plans a double lift's reps to the bottom of its range from an own max (#1211)", async () => {
      const user = userEvent.setup();
      mockFetchLiftModifications.mockResolvedValue([WIDE]);
      // Before the lift's bump it repeats last session's 12, 11; the own max has no session to beat.
      const doubleLift = makeLift({
        warmUpSets: [{ reps: 5, totalLoad: 100 }],
        workingSets: [
          { setNum: 1, totalLoad: 200, reps: 12, amrap: false },
          { setNum: 2, totalLoad: 200, reps: 11, amrap: false },
        ],
        plan: {
          spec: { ...SPEC, reps: 12, repsLow: 8, progression: 'double' },
          liftMax: 200,
          progression: {
            rule: { type: 'double', repsLow: 8, repsHigh: 12, increment: 5 },
            maxDate: '2026-01-01T00:00:00.000Z',
            lastSession: { date: '2026-01-05', reps: [12, 11] },
          },
        },
      });
      render(<WorkoutLogger {...makeProps({ lifts: [doubleLift], ownMaxes: { 'm-wide': 150 } })} />);
      const reps = () => screen.getAllByLabelText(/^Set \d+ reps$/).map((i) => (i as HTMLInputElement).value);
      expect(reps()).toEqual(['12', '11']);

      // Reps the lifter typed stay theirs, even when they match the old plan.
      const [, set2] = screen.getAllByLabelText(/^Set \d+ reps$/);
      if (!set2) throw new Error('expected a reps input for set 2');
      await user.clear(set2);
      await user.type(set2, '11');

      await user.click(await screen.findByRole('button', { name: 'Wide grip', pressed: false }));
      expect(weights()).toEqual(['150', '150']);
      expect(reps()).toEqual(['8', '11']);
    });

    it('logs the re-planned weight', async () => {
      const user = userEvent.setup();
      mockFetchLiftModifications.mockResolvedValue([WIDE]);
      mockCreateLiftRecord.mockResolvedValue({ ...LOGGED, weight: 150, modifications: [{ id: 'm-wide', name: 'Wide grip' }] });
      render(<WorkoutLogger {...makeProps({ lifts: [planned(200)], ownMaxes: { 'm-wide': 150 } })} />);

      await user.click(await screen.findByRole('button', { name: 'Wide grip', pressed: false }));
      const [logSet1] = screen.getAllByRole('button', { name: /^Log set \d+$/ });
      if (!logSet1) throw new Error('expected a Log button for set 1');
      await user.click(logSet1);

      await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(1));
      expect(createdBody(0)).toEqual(expect.objectContaining({ weight: 150, modifications: ['m-wide'] }));
    });

    it('plans from the lift max, and says so, when the modification has no max yet', async () => {
      const user = userEvent.setup();
      mockFetchLiftModifications.mockResolvedValue([WIDE]);
      render(<WorkoutLogger {...makeProps({ lifts: [planned(200)], ownMaxes: {} })} />);

      await user.click(await screen.findByRole('button', { name: 'Wide grip', pressed: false }));

      expect(weights()).toEqual(['200', '200']);
      expect(
        screen.getByText("Wide grip has no max of its own yet, so this plans from Back Squat's. Sets logged with it start one when maxes next move."),
      ).toBeInTheDocument();
    });

    it("plans from the lift max, and says so, when the own maxes didn't load", async () => {
      const user = userEvent.setup();
      mockFetchLiftModifications.mockResolvedValue([WIDE]);
      render(<WorkoutLogger {...makeProps({ lifts: [planned(200)], ownMaxes: null })} />);

      await user.click(await screen.findByRole('button', { name: 'Wide grip', pressed: false }));

      expect(weights()).toEqual(['200', '200']);
      expect(screen.getByText("Wide grip's own max didn't load, so this plans from Back Squat's.")).toBeInTheDocument();
    });

    it('re-plans a lift it starts on with an own modification from its last logged set', async () => {
      mockFetchLiftModifications.mockResolvedValue([WIDE]);
      const lift = planned(200);
      const [set1, set2] = lift.workingSets;
      if (!set1 || !set2) throw new Error('expected two working sets');
      render(
        <WorkoutLogger
          {...makeProps({
            lifts: [
              {
                ...lift,
                workingSets: [
                  { ...set1, existing: { ...LOGGED, weight: 150, modifications: [{ id: 'm-wide', name: 'Wide grip' }] } },
                  set2,
                ],
              },
            ],
            ownMaxes: { 'm-wide': 150 },
          })}
        />,
      );

      expect(await screen.findByRole('button', { name: 'Wide grip', pressed: true })).toBeInTheDocument();
      expect(weights()).toEqual(['150']);
      expect(warmUp()).toBe('75 lbs × 5');
    });

    it('plans from the own max a lift starts on before its list loads, so a set logged then sends a matching weight', async () => {
      const user = userEvent.setup();
      mockFetchLiftModifications.mockReturnValue(new Promise(() => undefined));
      mockCreateLiftRecord.mockResolvedValue({ ...LOGGED, setNum: 2, weight: 150 });
      const lift = planned(200);
      const [set1, set2] = lift.workingSets;
      if (!set1 || !set2) throw new Error('expected two working sets');
      render(
        <WorkoutLogger
          {...makeProps({
            lifts: [
              {
                ...lift,
                workingSets: [
                  { ...set1, existing: { ...LOGGED, weight: 150, modifications: [{ id: 'm-wide', name: 'Wide grip' }] } },
                  set2,
                ],
              },
            ],
            ownMaxes: { 'm-wide': 150 },
          })}
        />,
      );

      expect(weights()).toEqual(['150']);
      await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));
      await waitFor(() => expect(mockCreateLiftRecord).toHaveBeenCalledTimes(1));
      expect(createdBody(0)).toEqual(expect.objectContaining({ weight: 150, modifications: ['m-wide'] }));
    });

    it("plans the server render from the lift's max, whatever this device's saved toggle, so hydration matches", () => {
      const lift = planned(200);
      window.localStorage.setItem(
        buildModificationsDraftKey('5-3-1', 1, 1, lift.lift),
        JSON.stringify(['m-wide']),
      );
      const container = document.createElement('div');
      container.innerHTML = renderToString(
        <WorkoutLogger {...makeProps({ lifts: [lift], ownMaxes: { 'm-wide': 150 } })} />,
      );

      const serverWeights = within(container)
        .getAllByLabelText(/^Set \d+ weight in lbs$/)
        .map((i) => (i as HTMLInputElement).value);
      expect(serverWeights).toEqual(['200', '200']);
    });

    it('restores an untyped weight at the current plan after a reload, whatever the toggle was when it was saved', async () => {
      const user = userEvent.setup();
      mockFetchLiftModifications.mockResolvedValue([WIDE]);
      const props = makeProps({ lifts: [planned(200)], ownMaxes: { 'm-wide': 150 } });
      const first = render(<WorkoutLogger {...props} />);

      // Notes typed while the own toggle is on save the set's draft with the own plan's weight.
      await user.click(await screen.findByRole('button', { name: 'Wide grip', pressed: false }));
      const notes = screen.getAllByLabelText(/^Set \d+ notes \(optional\)$/)[1];
      if (!notes) throw new Error('expected a notes input for set 2');
      await user.type(notes, 'x');
      await user.click(screen.getByRole('button', { name: 'Wide grip', pressed: true }));
      expect(weights()).toEqual(['200', '200']);
      first.unmount();

      // Reloaded with the toggle off, the set plans from the lift's max and still follows the plan.
      render(<WorkoutLogger {...props} />);
      await user.click(await screen.findByRole('button', { name: 'Wide grip', pressed: false }));
      expect(weights()).toEqual(['150', '150']);
      await user.click(screen.getByRole('button', { name: 'Wide grip', pressed: true }));
      expect(weights()).toEqual(['200', '200']);
    });

    it('keeps a weight typed before a reload', async () => {
      const user = userEvent.setup();
      mockFetchLiftModifications.mockResolvedValue([WIDE]);
      const props = makeProps({ lifts: [planned(200)], ownMaxes: { 'm-wide': 150 } });
      const first = render(<WorkoutLogger {...props} />);

      await screen.findByRole('button', { name: 'Wide grip', pressed: false });
      const [, set2] = screen.getAllByLabelText(/^Set \d+ weight in lbs$/);
      if (!set2) throw new Error('expected a weight input for set 2');
      await user.clear(set2);
      await user.type(set2, '200');
      first.unmount();

      render(<WorkoutLogger {...props} />);
      await user.click(await screen.findByRole('button', { name: 'Wide grip', pressed: false }));
      expect(weights()).toEqual(['150', '200']);
    });
  });

  it('shows no toggles on a read-only workout', () => {
    render(
      <WorkoutLogger
        {...makeProps({
          isReadOnly: true,
          lifts: [
            makeLift({
              workingSets: [
                { setNum: 1, totalLoad: 225, reps: 5, amrap: false, existing: { ...LOGGED, modifications: PAUSED_REF } },
              ],
            }),
          ],
        })}
      />,
    );

    expect(screen.getByText('225 lbs × 5 · Paused')).toBeInTheDocument();
    expect(mockFetchLiftModifications).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Add modification' })).not.toBeInTheDocument();
  });
});

describe('WorkoutLogger — a lift without a training max, after Finish workout (#1272)', () => {
  // `lift` as sets store it; `name` is shown (#1290).
  const RDL: MissingTrainingMaxResponse = {
    lift: 'romanian-deadlift',
    name: 'Romanian Deadlift',
    liftId: 'romanian-deadlift',
    lastLoggedDate: '2026-07-08',
    setCount: 3,
    estimate: { weight: 100, unit: 'lbs', from: { date: '2026-07-08', weight: 100, reps: 5 } },
    dismissed: false,
  };
  const PRESS: MissingTrainingMaxResponse = { ...RDL, lift: 'push-press', name: 'Push Press', liftId: 'push-press' };
  const MANUAL = { type: 'manual', increment: 5 } as const;
  const loggedLift = (overrides: Partial<LiftData> = {}) =>
    makeLift({
      lift: 'Romanian Deadlift',
      workingSets: [
        { setNum: 1, totalLoad: 100, reps: 5, amrap: false, existing: { id: 'rec-1', weight: 100, reps: 5, notes: '' } },
      ],
      ...overrides,
    });

  async function finish(props: Partial<WorkoutLoggerProps> = { lifts: [loggedLift()] }) {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps(props)} />);
    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    return user;
  }

  it('asks about the lift, with focus on its weight, before leaving', async () => {
    mockFetchMissingTrainingMaxes.mockResolvedValue([RDL]);
    await finish();

    const dialog = await screen.findByRole('dialog', { name: 'New lifts need a training max' });
    const input = within(dialog).getByLabelText('Romanian Deadlift training max');
    expect(input).toHaveValue(100);
    await waitFor(() => expect(input).toHaveFocus());
    expect(mockFetchMissingTrainingMaxes).toHaveBeenCalledWith('5-3-1', ['Romanian Deadlift']);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('leaves at once when no lift is missing a max', async () => {
    await finish();

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('marks the workout ended, and leaves once the mark is saved (#2851)', async () => {
    let saved!: () => void;
    jest.mocked(endWorkout).mockImplementationOnce(() => new Promise<void>((resolve) => (saved = resolve)));
    await finish({ lifts: [loggedLift()], macrocycleId: 'mc-a' });

    expect(endWorkout).toHaveBeenCalledWith('5-3-1', 1, 1, 'mc-a');
    // The dashboard it opens must read the workout as done, so it waits for the mark.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Finishing…' })).toBeDisabled());
    expect(mockPush).not.toHaveBeenCalled();
    saved();
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
  });

  it('logs a failed end mark and leaves anyway (#2851)', async () => {
    const err = new Error('API 500');
    jest.mocked(endWorkout).mockImplementationOnce(() => Promise.reject(err));
    await finish();

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(mockLogClientError).toHaveBeenCalledWith('endWorkout', err, { program: '5-3-1', macrocycleNum: 1, workoutNum: 1 });
  });

  it('leaves at once when every missing lift was dismissed', async () => {
    mockFetchMissingTrainingMaxes.mockResolvedValue([{ ...RDL, dismissed: true }]);
    await finish();

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it("doesn't ask about a lift that progresses by hand, or a focus lift", async () => {
    const squat = loggedLift({ lift: 'Back Squat' });
    const manual = loggedLift({ lift: 'Romanian Deadlift', progressionRule: MANUAL });
    const raise = loggedLift({ lift: 'Lateral Raise', focus: { area: 'Shoulders', summary: '3 sets' } });
    await finish({ lifts: [squat, manual, raise] });

    await waitFor(() => expect(mockPush).toHaveBeenCalled());
    expect(mockFetchMissingTrainingMaxes).toHaveBeenCalledWith('5-3-1', ['Back Squat']);
  });

  it('leaves without a request when no lift it logged plans from a max', async () => {
    await finish({ lifts: [loggedLift({ progressionRule: MANUAL })] });

    expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1');
    expect(mockFetchMissingTrainingMaxes).not.toHaveBeenCalled();
  });

  it('logs a failed read and leaves anyway', async () => {
    const err = new Error('network down');
    mockFetchMissingTrainingMaxes.mockRejectedValue(err);
    await finish();

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(mockLogClientError).toHaveBeenCalledWith('fetchMissingTrainingMaxes', err, {
      program: '5-3-1',
      source: 'workout',
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('leaves on Not now without saving', async () => {
    mockFetchMissingTrainingMaxes.mockResolvedValue([RDL]);
    const user = await finish();

    await user.click(await screen.findByRole('button', { name: 'Not now' }));

    expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1');
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
  });

  it('leaves on Esc without saving', async () => {
    mockFetchMissingTrainingMaxes.mockResolvedValue([RDL]);
    const user = await finish();

    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');

    expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1');
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
  });

  it('saves every row with a weight in one request on Set up all, then leaves', async () => {
    const curl: MissingTrainingMaxResponse = { ...RDL, lift: 'cable-curl', name: 'Cable Curl', liftId: 'cable-curl', estimate: null };
    const press: MissingTrainingMaxResponse = { ...RDL, lift: 'push-press', name: 'Push Press', liftId: 'push-press' };
    mockFetchMissingTrainingMaxes.mockResolvedValue([RDL, curl, press]);
    mockUpdateTrainingMaxes.mockResolvedValue([]);
    const user = await finish({
      lifts: [loggedLift(), loggedLift({ lift: 'Cable Curl' }), loggedLift({ lift: 'Push Press' })],
    });

    const pressInput = await screen.findByLabelText('Push Press training max');
    await user.clear(pressInput);
    await user.type(pressInput, '120');
    await user.click(screen.getByRole('button', { name: 'Set up all' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledTimes(1);
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledWith('5-3-1', {
      maxes: [
        { lift: 'romanian-deadlift', weight: 100, unit: 'lbs' },
        { lift: 'push-press', weight: 120, unit: 'lbs' },
      ],
    });
  });

  it('drops a row once it is answered, and leaves when the last one is', async () => {
    const press: MissingTrainingMaxResponse = { ...RDL, lift: 'push-press', name: 'Push Press', liftId: 'push-press' };
    mockFetchMissingTrainingMaxes.mockResolvedValue([RDL, press]);
    mockUpdateTrainingMaxes.mockResolvedValue([]);
    mockDismissMissingTrainingMax.mockResolvedValue(undefined);
    const user = await finish({ lifts: [loggedLift(), loggedLift({ lift: 'Push Press' })] });

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(2);
    // Rows keep the list's order, so the first Set up is the Romanian Deadlift's.
    const [rdlSetUp] = within(dialog).getAllByRole('button', { name: 'Set up' });
    if (!rdlSetUp) throw new Error('no Set up button');
    await user.click(rdlSetUp);
    await waitFor(() => expect(within(dialog).getAllByRole('listitem')).toHaveLength(1));
    expect(within(dialog).queryByLabelText('Romanian Deadlift training max')).not.toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: "Don't ask again" }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledWith('5-3-1', {
      maxes: [{ lift: 'romanian-deadlift', weight: 100, unit: 'lbs' }],
    });
    expect(mockDismissMissingTrainingMax).toHaveBeenCalledWith('5-3-1', 'push-press');
  });

  it('stays open, says so and logs it when Set up all fails', async () => {
    const err = new Error('500');
    mockFetchMissingTrainingMaxes.mockResolvedValue([RDL]);
    mockUpdateTrainingMaxes.mockRejectedValue(err);
    const user = await finish();

    await user.click(await screen.findByRole('button', { name: 'Set up all' }));

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save the training maxes.");
    expect(mockLogClientError).toHaveBeenCalledWith('updateTrainingMaxes', err, {
      program: '5-3-1',
      source: 'workout',
      count: 1,
    });
    expect(mockPush).not.toHaveBeenCalled();
  });

  /** A promise and the function that resolves it, for requests a test answers out of order. */
  function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  it('leaves once both of two rows answered at the same time are done', async () => {
    const first = deferred<never[]>();
    const second = deferred<never[]>();
    mockFetchMissingTrainingMaxes.mockResolvedValue([RDL, PRESS]);
    mockUpdateTrainingMaxes.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const user = await finish({ lifts: [loggedLift(), loggedLift({ lift: 'Push Press' })] });

    const dialog = await screen.findByRole('dialog');
    const [rdlSetUp, pressSetUp] = within(dialog).getAllByRole('button', { name: 'Set up' });
    if (!rdlSetUp || !pressSetUp) throw new Error('expected two Set up buttons');
    await user.click(rdlSetUp);
    await user.click(pressSetUp);
    await act(async () => first.resolve([]));
    await act(async () => second.resolve([]));

    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
    expect(within(dialog).queryAllByRole('listitem')).toHaveLength(0);
  });

  it('moves focus to the next row and says what happened when one is answered', async () => {
    mockFetchMissingTrainingMaxes.mockResolvedValue([RDL, PRESS]);
    mockUpdateTrainingMaxes.mockResolvedValue([]);
    const user = await finish({ lifts: [loggedLift(), loggedLift({ lift: 'Push Press' })] });

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleDescription(/they plan at 0 and don't progress/);
    const [rdlSetUp] = within(dialog).getAllByRole('button', { name: 'Set up' });
    if (!rdlSetUp) throw new Error('no Set up button');
    await user.click(rdlSetUp);

    await waitFor(() => expect(within(dialog).getByLabelText('Push Press training max')).toHaveFocus());
    expect(within(dialog).getByRole('status')).toHaveTextContent('Training max set up for Romanian Deadlift.');
  });

  it("holds Set up all while a row's own save is in flight, and the rows while it saves", async () => {
    const rowSave = deferred<never[]>();
    mockFetchMissingTrainingMaxes.mockResolvedValue([RDL, PRESS]);
    mockUpdateTrainingMaxes.mockReturnValueOnce(rowSave.promise).mockReturnValueOnce(new Promise(() => undefined));
    const user = await finish({ lifts: [loggedLift(), loggedLift({ lift: 'Push Press' })] });

    const dialog = await screen.findByRole('dialog');
    const [rdlSetUp] = within(dialog).getAllByRole('button', { name: 'Set up' });
    if (!rdlSetUp) throw new Error('no Set up button');
    await user.click(rdlSetUp);
    expect(within(dialog).getByRole('button', { name: 'Set up all' })).toBeDisabled();

    await act(async () => rowSave.resolve([]));
    await user.click(within(dialog).getByRole('button', { name: 'Set up all' }));

    expect(within(dialog).getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Set up' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: "Don't ask again" })).toBeDisabled();
  });

  it('refuses a weight that is not a positive number on Set up all, and stays', async () => {
    mockFetchMissingTrainingMaxes.mockResolvedValue([RDL, PRESS]);
    const user = await finish({ lifts: [loggedLift(), loggedLift({ lift: 'Push Press' })] });

    const press = await screen.findByLabelText('Push Press training max');
    await user.clear(press);
    await user.type(press, '0');
    await user.click(screen.getByRole('button', { name: 'Set up all' }));

    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toContain(
      'Enter a positive number for Push Press, or clear it.',
    );
    expect(press).toHaveAttribute('aria-invalid', 'true');
    expect(mockUpdateTrainingMaxes).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('leaves out a row left empty on Set up all', async () => {
    mockFetchMissingTrainingMaxes.mockResolvedValue([RDL, PRESS]);
    mockUpdateTrainingMaxes.mockResolvedValue([]);
    const user = await finish({ lifts: [loggedLift(), loggedLift({ lift: 'Push Press' })] });

    await user.clear(await screen.findByLabelText('Push Press training max'));
    await user.click(screen.getByRole('button', { name: 'Set up all' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(mockUpdateTrainingMaxes).toHaveBeenCalledWith('5-3-1', {
      maxes: [{ lift: 'romanian-deadlift', weight: 100, unit: 'lbs' }],
    });
  });

  it("steps each row's weight by its lift's increment", async () => {
    mockFetchMissingTrainingMaxes.mockResolvedValue([RDL]);
    await finish({ lifts: [loggedLift({ progressionRule: { type: 'linear', increment: 2.5 } })] });

    expect(await screen.findByLabelText('Romanian Deadlift training max')).toHaveAttribute('step', '2.5');
  });

  it('says it is finishing while the read is in flight', async () => {
    mockFetchMissingTrainingMaxes.mockReturnValue(new Promise(() => undefined));
    await finish();

    expect(screen.getByRole('button', { name: 'Finishing…' })).toBeDisabled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('logs a read slower than its limit and leaves without it', async () => {
    jest.useFakeTimers();
    try {
      mockFetchMissingTrainingMaxes.mockReturnValue(new Promise(() => undefined));
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      render(<WorkoutLogger {...makeProps({ lifts: [loggedLift()] })} />);
      await user.click(screen.getByRole('button', { name: 'Finish workout' }));

      await act(async () => {
        jest.advanceTimersByTime(MISSING_MAX_READ_TIMEOUT_MS);
      });

      expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1');
      expect(mockLogClientError).toHaveBeenCalledWith('fetchMissingTrainingMaxes', expect.any(Error), {
        program: '5-3-1',
        source: 'workout',
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it("doesn't navigate on an answer that arrives after the logger is gone", async () => {
    const read = deferred<MissingTrainingMaxResponse[]>();
    mockFetchMissingTrainingMaxes.mockReturnValue(read.promise);
    const user = userEvent.setup();
    const { unmount } = render(<WorkoutLogger {...makeProps({ lifts: [loggedLift()] })} />);
    await user.click(screen.getByRole('button', { name: 'Finish workout' }));
    unmount();

    await act(async () => read.resolve([]));

    expect(mockPush).not.toHaveBeenCalled();
  });
});

describe('WorkoutLogger — ending a workout with sets left (#2051)', () => {
  const squat = (loggedCount: number) =>
    makeLift({
      workingSets: [1, 2, 3].map((setNum) => ({
        setNum,
        totalLoad: 225,
        reps: 5,
        amrap: false,
        ...(setNum <= loggedCount && { existing: { id: `rec-${setNum}`, weight: 225, reps: 5, notes: '' } }),
      })),
    });
  let confirmSpy: jest.SpyInstance<boolean, [message?: string]>;
  beforeEach(() => {
    confirmSpy = jest.spyOn(window, 'confirm');
  });
  afterEach(() => {
    confirmSpy.mockRestore();
  });

  it('says what is left and offers End workout, which leaves the rest unlogged', async () => {
    const user = userEvent.setup();
    confirmSpy.mockReturnValue(true);
    render(<WorkoutLogger {...makeProps({ lifts: [squat(1)] })} />);

    expect(screen.queryByRole('button', { name: 'Finish workout' })).not.toBeInTheDocument();
    expect(screen.getByText('Last lift · Workout: 1 of 3 sets logged')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'End workout' })).toHaveAccessibleDescription('Last lift · Workout: 1 of 3 sets logged');
    await user.click(screen.getByRole('button', { name: 'End workout' }));

    expect(confirmSpy).toHaveBeenCalledWith(
      'End the workout with 2 sets unlogged? They stay unlogged, and you can still log them here later.',
    );
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/macrocycle/1?finished=1'));
    expect(mockCreateLiftRecord).not.toHaveBeenCalled();
    // Ended with sets unlogged, it reads as done, not partly logged (#2051, #2851).
    expect(endWorkout).toHaveBeenCalledWith('5-3-1', 1, 1, undefined);
  });

  it('stays on the workout when the lifter cancels', async () => {
    const user = userEvent.setup();
    confirmSpy.mockReturnValue(false);
    render(<WorkoutLogger {...makeProps({ lifts: [squat(2)] })} />);

    await user.click(screen.getByRole('button', { name: 'End workout' }));

    expect(confirmSpy).toHaveBeenCalledWith(
      'End the workout with 1 set unlogged? They stay unlogged, and you can still log them here later.',
    );
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('offers it in the overview too, with the count in words', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps({ lifts: [squat(1)] })} />);

    await user.click(screen.getByRole('button', { name: /^Overview/ }));

    expect(screen.getByText(/^1 of 3 sets logged\. Finish workout appears once every set is logged/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'End workout' })).toHaveAccessibleDescription(
      /^1 of 3 sets logged\. Finish workout appears once every set is logged/,
    );
  });

  it('offers it once only a complex round is saved', async () => {
    const user = userEvent.setup();
    const bear = {
      complex: {
        found: true,
        name: 'Bear',
        components: [{ lift: 'Deadlift', reps: 1, name: 'Deadlift' }],
        limitingLift: 'Deadlift',
        missing: [],
      },
      tm: 150,
      workWeights: [150],
      ordinal: 0,
      logged: [{ id: 'r-bear', setNum: 1, weight: 150, reps: 1, lift: 'deadlift', complexRound: 1 }],
      timerAvailable: true,
    };
    render(<WorkoutLogger {...makeProps({ lifts: [squat(0)], complexes: [bear] })} />);

    // At the last lift the footer points on to the complex, so it's in the overview.
    await user.click(screen.getByRole('button', { name: /^Overview/ }));
    expect(screen.getByRole('button', { name: 'End workout' })).toHaveAccessibleDescription(/^0 of 3 sets logged, complex rounds saved\. /);
  });

  it('says on every lift that the overview is where to finish, once a set is logged (#2176)', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<WorkoutLogger {...makeProps({ lifts: [squat(0), makeLift({ lift: 'Deadlift' })] })} />);
    expect(screen.getByRole('button', { name: 'Overview' })).toHaveTextContent('Overview');
    unmount();

    render(<WorkoutLogger {...makeProps({ lifts: [squat(1), makeLift({ lift: 'Deadlift' })] })} />);
    // Not the last lift, so nothing here ends the workout.
    expect(screen.queryByRole('button', { name: 'End workout' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Overview and finish' }));
    expect(screen.getByRole('button', { name: 'End workout' })).toBeInTheDocument();
  });

  it('offers nothing to end before a set is logged, and Finish workout once every set is', () => {
    const { unmount } = render(<WorkoutLogger {...makeProps({ lifts: [squat(0)] })} />);
    expect(screen.queryByRole('button', { name: 'End workout' })).not.toBeInTheDocument();
    expect(screen.getByText('Last lift')).toBeInTheDocument();
    unmount();

    render(<WorkoutLogger {...makeProps({ lifts: [squat(3)] })} />);
    expect(screen.getByRole('button', { name: 'Finish workout' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'End workout' })).not.toBeInTheDocument();
  });
});

describe("WorkoutLogger — a way back to the workout's details page (#2514)", () => {
  it('links to the details page above the title, on a lift and in the overview', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps({ macrocycleNum: 3, workoutNum: 7 })} />);

    const onLift = screen.getByRole('link', { name: '‹ Workout details' });
    expect(onLift).toHaveAttribute('href', '/macrocycle/3/workout/7/detail');
    // Before the title, so it is the page's first stop after the site's menu.
    expect(onLift.compareDocumentPosition(screen.getByRole('heading', { level: 1 }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    await user.click(screen.getByRole('button', { name: /^Overview/ }));
    expect(screen.getByRole('button', { name: 'Switch to per-lift view' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '‹ Workout details' })).toHaveAttribute(
      'href',
      '/macrocycle/3/workout/7/detail',
    );
  });
});

// spec: requirement-332
describe('WorkoutLogger: a lift’s last set moves to the next lift (#3393)', () => {
  const lift = (name: string, sets: WorkingSetData[] = [{ setNum: 1, totalLoad: 100, reps: 5, amrap: false }]) =>
    makeLift({ lift: name, workingSets: sets });
  const stored = (name: string, setNum: number): LiftRecordResponse => ({ ...LOGGED, id: `${name}-${setNum}`, lift: name, setNum });
  const nav = () => within(screen.getByRole('navigation', { name: 'Lift navigation' }));

  it('shows the next lift with sets to log, as Next does, and says so', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue(stored('Squat', 1));
    render(<WorkoutLogger {...makeProps({ lifts: [lift('Squat'), lift('Bench Press')] })} />);

    await user.click(screen.getByRole('button', { name: 'Log set 1' }));

    expect(await screen.findByText('Logged Squat, set 1. Next: Bench Press.')).toBeInTheDocument();
    expect(nav().getByRole('button', { name: 'Go to Bench Press' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('heading', { name: 'Bench Press' })).toHaveFocus();
  });

  it('passes over a lift already logged, looking past the last lift to the first', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue(stored('Deadlift', 1));
    const lifts = [
      lift('Squat'),
      lift('Bench Press', [{ setNum: 1, totalLoad: 100, reps: 5, amrap: false, existing: stored('Bench Press', 1) }]),
      lift('Deadlift'),
    ];
    render(<WorkoutLogger {...makeProps({ lifts, openLift: 'Deadlift' })} />);

    await user.click(screen.getByRole('button', { name: 'Log set 1' }));

    expect(await screen.findByText('Logged Deadlift, set 1. Next: Squat.')).toBeInTheDocument();
    expect(nav().getByRole('button', { name: 'Go to Squat' })).toHaveAttribute('aria-current', 'true');
  });

  it('opens the overview and finish view after the last lift with sets to log', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue(stored('Bench Press', 1));
    const lifts = [
      lift('Squat', [{ setNum: 1, totalLoad: 100, reps: 5, amrap: false, existing: stored('Squat', 1) }]),
      lift('Bench Press'),
    ];
    render(<WorkoutLogger {...makeProps({ lifts, openLift: 'Bench Press' })} />);

    await user.click(screen.getByRole('button', { name: 'Log set 1' }));

    expect(await screen.findByRole('button', { name: 'Finish workout' })).toBeInTheDocument();
    const said = await screen.findByText('Logged Bench Press, set 1. Every lift is logged, ready to finish.');
    expect(said.closest('[aria-live]')).not.toBeNull();
    // Shown on screen too, and the focus on the title, not on ✕, which one more Enter would press.
    expect(said).not.toHaveClass('srOnly');
    expect(screen.getByRole('heading', { level: 1, name: /^Workout 1/ })).toHaveFocus();
  });

  it('shows a complex with no round saved before the overview, as → does after the last lift', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue(stored('Squat', 1));
    const bear = {
      complex: { found: true, name: 'Bear', components: [{ lift: 'Squat', reps: 1, name: 'Squat' }], limitingLift: 'Squat', missing: [] },
      tm: 150,
      workWeights: [150],
      ordinal: 0,
      logged: [],
      timerAvailable: true,
    };
    render(<WorkoutLogger {...makeProps({ lifts: [lift('Squat')], complexes: [bear] })} />);

    await user.click(screen.getByRole('button', { name: 'Log set 1' }));

    expect(await screen.findByText('Logged Squat, set 1. Next: Bear, complex.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Bear' })).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Switch to per-lift view' })).not.toBeInTheDocument();
  });

  it('stays on the lift after a set that isn’t its last, and after saving an edit', async () => {
    const user = userEvent.setup();
    mockCreateLiftRecord.mockResolvedValue(stored('Squat', 1));
    mockUpdateLiftRecord.mockImplementation(async () => ({ ...stored('Bench Press', 1), weight: 105 }));
    const lifts = [
      lift('Squat', [
        { setNum: 1, totalLoad: 100, reps: 5, amrap: false },
        { setNum: 2, totalLoad: 100, reps: 5, amrap: false },
      ]),
      lift('Bench Press', [{ setNum: 1, totalLoad: 100, reps: 5, amrap: false, existing: stored('Bench Press', 1) }]),
      lift('Deadlift'),
    ];
    render(<WorkoutLogger {...makeProps({ lifts })} />);

    await user.click(screen.getByRole('button', { name: 'Log set 1' }));
    expect(await screen.findByText('Logged Squat, set 1.')).toBeInTheDocument();
    expect(nav().getByRole('button', { name: 'Go to Squat' })).toHaveAttribute('aria-current', 'true');

    await user.click(nav().getByRole('button', { name: 'Go to Bench Press' }));
    await user.click(screen.getByRole('button', { name: 'Edit set 1' }));
    await user.click(screen.getByRole('button', { name: 'Save set 1' }));
    expect(await screen.findByText('Saved Bench Press, set 1.')).toBeInTheDocument();
    expect(nav().getByRole('button', { name: 'Go to Bench Press' })).toHaveAttribute('aria-current', 'true');
  });

});
