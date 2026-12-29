import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MAX_SET_OCCURRENCE } from '@lifting-logbook/core';
import type { CreateLiftRecordRequest } from '@lifting-logbook/types';
import ComplexCard from './ComplexCard';
import type { ComplexSlot } from './types';
import { createLiftRecord, deleteLiftRecord } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

jest.mock('@/lib/client-api', () => ({
  endWorkout: jest.fn(() => Promise.resolve()),
  createLiftRecord: jest.fn(),
  deleteLiftRecord: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockedCreate = jest.mocked(createLiftRecord);
const mockedDelete = jest.mocked(deleteLiftRecord);

const BEAR: ComplexSlot['complex'] = {
  found: true,
  name: 'Bear',
  components: [
    { lift: 'Deadlift', reps: 1, name: 'Deadlift' },
    { lift: 'front-squat', reps: 2, name: 'Front Squat' },
  ],
  limitingLift: 'Front Squat',
  missing: [],
};

function slot(overrides: Partial<ComplexSlot> = {}): ComplexSlot {
  return { complex: BEAR, tm: 150, workWeights: [135], ordinal: 0, logged: [], timerAvailable: true, ...overrides };
}

function renderCard(s = slot(), onWritten?: () => void) {
  render(
    <ComplexCard
      slot={s}
      program="p1"
      macrocycleNum={2}
      macrocycleId="m-2"
      workoutNum={3}
      date="2026-11-27"
      unit="lbs"
      onWritten={onWritten}
    />,
  );
}

/** What each create call sent, without the fields every one of them shares. */
function sent() {
  return mockedCreate.mock.calls.map(([, body]) => {
    const { lift, occurrence, setNum, weight, reps, complex, complexRound } = body as CreateLiftRecordRequest;
    return { lift, occurrence, setNum, weight, reps, complex, complexRound };
  });
}

it('says why no weight is suggested when the complex has no working weights', () => {
  renderCard(slot({ workWeights: [] }));
  expect(screen.getByText(/No working weight is planned for Bear, so none is suggested/)).toBeInTheDocument();
  expect(screen.getByText(/enter the weight you/)).toBeInTheDocument();
});

it('does not say no weight is planned when a working weight is planned', () => {
  renderCard();
  expect(screen.queryByText(/No working weight is planned/)).not.toBeInTheDocument();
});

it('does not say no weight is suggested once a round is logged', () => {
  const logged = [{ id: 'r1', setNum: 1, weight: 95, reps: 1, lift: 'Deadlift', complexRound: 1 }];
  renderCard(slot({ workWeights: [], logged }));
  expect(screen.queryByText(/No working weight is planned/)).not.toBeInTheDocument();
});

beforeEach(() => {
  jest.clearAllMocks();
  mockedCreate.mockImplementation(async (_program, body) => ({
    ...body,
    id: `id-${body.complexRound}-${body.setNum}`,
    amrap: false,
    notes: '',
  }) as never);
  mockedDelete.mockResolvedValue(undefined);
});

describe('ComplexCard (#1496)', () => {
  // Its rounds are timed on the page, by the timer the card runs inside (#2709); with none, it
  // offers no way to time them and no link away.
  it('shows a timed complex’s timing and its weight once (#1556)', () => {
    const timed = { ...BEAR, interval: { workSeconds: 60, restSeconds: 30, rounds: 10 } };
    renderCard(slot({ complex: timed, workWeights: [65, 65, 65] }));

    expect(screen.getByText('Intervals: 60 s work, 30 s rest, up to 10 rounds')).toBeInTheDocument();
    expect(screen.getByText(/Rounds at 65 lbs/)).toBeInTheDocument();
    expect(screen.queryByText(/Planned:/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Time the rounds/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '▶ Time the rounds' })).not.toBeInTheDocument();
  });

  it('offers no way to time the rounds on a workout the timer doesn’t run for', () => {
    const timed = { ...BEAR, interval: { workSeconds: 60, restSeconds: 30, rounds: 10 } };
    renderCard(slot({ complex: timed, workWeights: [65], timerAvailable: false }));

    expect(screen.getByText(/Rounds at 65 lbs/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Time the rounds/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '▶ Time the rounds' })).not.toBeInTheDocument();
  });

  it('says rounds planned at one weight once, with their count (#1966)', () => {
    renderCard(slot({ workWeights: [300, 300] }));
    expect(screen.getByText('Planned: 2 rounds at 300 lbs')).toBeInTheDocument();
  });

  it('says how many planned rounds are done once one is saved (#2023)', () => {
    const round = (n: number) => ({ id: `r${n}-d`, setNum: n, weight: 300, reps: 1, lift: 'Deadlift', complexRound: n });
    renderCard(slot({ workWeights: [300, 300], logged: [round(1)] }));
    expect(screen.getByText('Planned: 2 rounds at 300 lbs. 1 of 2 rounds done')).toBeInTheDocument();
    cleanup();
    renderCard(slot({ workWeights: [300, 300], logged: [round(1), round(2), round(3)] }));
    expect(screen.getByText('Planned: 2 rounds at 300 lbs. 3 rounds done')).toBeInTheDocument();
  });

  it('says a staged round isn’t saved yet (#2023)', async () => {
    const user = userEvent.setup();
    renderCard(slot());
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    expect(screen.getByRole('group', { name: 'Round 1, not saved yet' })).toBeInTheDocument();
    // Focus moves into the staged round, so it isn't left under the sticky footer.
    expect(screen.getByLabelText('Bear round 1 Deadlift reps')).toHaveFocus();
  });

  it('moves into a round added again after a discard (#2023)', async () => {
    const user = userEvent.setup();
    renderCard(slot());
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    await user.click(screen.getByRole('button', { name: 'Discard Bear round 1' }));
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    expect(screen.getByLabelText('Bear round 1 Deadlift reps')).toHaveFocus();
  });

  it('counts staged rounds as not saved yet on the plan line (#2023)', async () => {
    const user = userEvent.setup();
    renderCard(slot({ workWeights: [300, 300] }));
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    expect(screen.getByText('Planned: 2 rounds at 300 lbs. 1 round not saved yet')).toBeInTheDocument();
  });

  it('acknowledges a typed weight off the plan, and drops it when back on the plan (#1966)', async () => {
    const user = userEvent.setup();
    renderCard(slot({ workWeights: [300, 300] }));
    const weight = screen.getByLabelText('Weight (lbs) for Bear');
    await user.clear(weight);
    await user.type(weight, '135');
    expect(screen.getByText('Planned: 2 rounds at 300 lbs. You’re using 135 lbs')).toBeInTheDocument();
    await user.clear(weight);
    await user.type(weight, '300');
    expect(screen.getByText('Planned: 2 rounds at 300 lbs')).toBeInTheDocument();
    // A weight that can't be saved isn't one they're using.
    await user.clear(weight);
    await user.type(weight, '-5');
    expect(screen.getByText('Planned: 2 rounds at 300 lbs')).toBeInTheDocument();
  });

  it('replaces the filled-in weight and reps with what is typed, without clearing them first (#2466)', async () => {
    const user = userEvent.setup();
    renderCard(slot());
    await user.click(screen.getByLabelText('Weight (lbs) for Bear'));
    await user.keyboard('145');
    // Adding a round moves focus to its first reps field, so typing goes straight there.
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    await user.keyboard('3');
    await user.click(screen.getByLabelText('Bear round 1 Front Squat reps'));
    await user.keyboard('4');
    await user.click(screen.getByRole('button', { name: 'Save Bear rounds' }));
    expect(sent()).toMatchObject([{ weight: 145, reps: 3 }, { weight: 145, reps: 4 }]);
  });

  it('lists an untimed complex’s working sets, with no timing or timer link', () => {
    renderCard(slot({ workWeights: [135, 115] }));
    // Labelled as the plan and by round, so it can't read as contradicting a typed weight (#1966).
    expect(screen.getByText('Planned: round 1 at 135 lbs, round 2 at 115 lbs')).toBeInTheDocument();
    expect(screen.queryByText(/Intervals:/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Time the rounds' })).not.toBeInTheDocument();
  });

  // #1877: the note says a missing max leaves no weight suggested, not that it blocks logging, and it doesn't.
  it('says a complex with a missing training max can still be logged, and logs it at the weight entered', async () => {
    const user = userEvent.setup();
    renderCard(slot({ complex: { ...BEAR, missing: [{ lift: 'front-squat', name: 'Front Squat' }] }, tm: 0, workWeights: [] }));

    expect(
      screen.getByText(
        'No training max for Front Squat, so no weight is suggested. You can still log it: enter the weight you lift.',
      ),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText('Weight (lbs) for Bear'), '95');
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    await user.click(screen.getByRole('button', { name: 'Save Bear rounds' }));
    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(2));
    expect(sent().map((s) => s.weight)).toEqual([95, 95]);
  });

  it('saves one set per lift per round, tagged with the complex and its round, at the card’s weight', async () => {
    const user = userEvent.setup();
    renderCard();

    // Prefilled from the planned weight; changed once for the whole complex.
    const weight = screen.getByLabelText('Weight (lbs) for Bear');
    expect(weight).toHaveValue(135);
    await user.clear(weight);
    await user.type(weight, '145');
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    // Each round's reps start from the definition.
    expect(screen.getByLabelText('Bear round 2 Front Squat reps')).toHaveValue(2);
    await user.click(screen.getByRole('button', { name: 'Save Bear rounds' }));

    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(4));
    const at = { weight: 145, complex: 'Bear', occurrence: MAX_SET_OCCURRENCE };
    expect(sent()).toEqual([
      { ...at, lift: 'Deadlift', setNum: 1, reps: 1, complexRound: 1 },
      { ...at, lift: 'front-squat', setNum: 2, reps: 2, complexRound: 1 },
      { ...at, lift: 'Deadlift', setNum: 3, reps: 1, complexRound: 2 },
      { ...at, lift: 'front-squat', setNum: 4, reps: 2, complexRound: 2 },
    ]);
    expect(mockedCreate.mock.calls[0]).toEqual([
      'p1',
      expect.objectContaining({ program: 'p1', macrocycleNum: 2, workoutNum: 3, date: '2026-11-27' }),
      'm-2',
    ]);
    const rounds = within(await screen.findByRole('list', { name: 'Bear logged rounds' }));
    expect(rounds.getByText('Round 2: Deadlift × 1, Front Squat × 2 at 145 lbs')).toBeInTheDocument();
  });

  it('saves a round’s edited reps for that round only', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    const reps = screen.getByLabelText('Bear round 2 Front Squat reps');
    await user.clear(reps);
    await user.type(reps, '1');
    await user.click(screen.getByRole('button', { name: 'Save Bear rounds' }));

    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(4));
    expect(sent().map((s) => [s.complexRound, s.lift, s.reps])).toEqual([
      [1, 'Deadlift', 1],
      [1, 'front-squat', 2],
      [2, 'Deadlift', 1],
      [2, 'front-squat', 1],
    ]);
  });

  it('deletes a logged round’s sets, and only that round’s', async () => {
    const user = userEvent.setup();
    const set = { weight: 135, reps: 1 };
    renderCard(
      slot({
        logged: [
          { ...set, id: 'r1-d', setNum: 1, lift: 'Deadlift', complexRound: 1 },
          { ...set, id: 'r1-f', setNum: 2, lift: 'front-squat', complexRound: 1 },
          { ...set, id: 'r2-d', setNum: 3, lift: 'Deadlift', complexRound: 2 },
          { ...set, id: 'r2-f', setNum: 4, lift: 'front-squat', complexRound: 2 },
        ],
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Remove Bear round 2' }));
    await user.click(screen.getByRole('button', { name: 'Confirm remove Bear round 2' }));

    await waitFor(() => expect(mockedDelete).toHaveBeenCalledTimes(2));
    expect(mockedDelete.mock.calls).toEqual([
      ['p1', 'r2-d', 'm-2'],
      ['p1', 'r2-f', 'm-2'],
    ]);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove Bear round 2' })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Remove Bear round 1' })).toBeInTheDocument();
    // The next round added follows the rounds still logged.
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    expect(screen.getByLabelText('Bear round 2 Deadlift reps')).toBeInTheDocument();
  });

  // A page reloads after a write so Back shows it (#1773): once per save or removal, not per set.
  it('tells the page once when a save of two rounds ends, and once when a removed round’s sets are deleted', async () => {
    const user = userEvent.setup();
    const onWritten = jest.fn();
    renderCard(slot(), onWritten);

    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    await user.click(screen.getByRole('button', { name: 'Save Bear rounds' }));
    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(4));
    await screen.findByText('Saved 2 rounds.');
    expect(onWritten).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Remove Bear round 2' }));
    await user.click(screen.getByRole('button', { name: 'Confirm remove Bear round 2' }));
    await waitFor(() => expect(mockedDelete).toHaveBeenCalledTimes(2));
    await screen.findByText('Removed round 2.');
    expect(onWritten).toHaveBeenCalledTimes(2);
  });

  it('tells the page of a save that failed part way, and not of one that wrote nothing', async () => {
    const user = userEvent.setup();
    const onWritten = jest.fn();
    mockedCreate.mockRejectedValueOnce(new Error('network down'));
    renderCard(slot(), onWritten);

    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    await user.click(screen.getByRole('button', { name: 'Save Bear rounds' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to save round 1. Try again.');
    expect(onWritten).not.toHaveBeenCalled();

    mockedCreate
      .mockImplementationOnce(async (_program, body) => ({ ...body, id: 'saved', amrap: false, notes: '' }) as never)
      .mockRejectedValueOnce(new Error('network down'));
    await user.click(screen.getByRole('button', { name: 'Save Bear rounds' }));
    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(onWritten).toHaveBeenCalledTimes(1));
    // Its deadlift is saved and its front squat isn't (#2023).
    expect(screen.getByRole('group', { name: 'Round 1, partly saved' })).toBeInTheDocument();
  });

  it('numbers a new round after the logged ones, and starts the weight from them', async () => {
    const user = userEvent.setup();
    renderCard(slot({ logged: [{ id: 'r1-d', setNum: 1, weight: 155, reps: 1, lift: 'Deadlift', complexRound: 1 }] }));

    expect(screen.getByLabelText('Weight (lbs) for Bear')).toHaveValue(155);
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    await user.click(screen.getByRole('button', { name: 'Save Bear rounds' }));

    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(2));
    expect(sent().map((s) => [s.complexRound, s.setNum])).toEqual([
      [2, 3],
      [2, 4],
    ]);
  });

  it('reports a failed save through logClientError and keeps the round to save again', async () => {
    const user = userEvent.setup();
    const failure = new Error('network down');
    mockedCreate.mockRejectedValueOnce(failure);
    renderCard();

    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    await user.click(screen.getByRole('button', { name: 'Save Bear rounds' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to save round 1. Try again.');
    expect(logClientError).toHaveBeenCalledWith('createLiftRecord', failure, expect.objectContaining({ complex: 'Bear', round: 1 }));
    expect(screen.getByLabelText('Bear round 1 Deadlift reps')).toBeInTheDocument();
  });

  it('sends only the unsaved sets on a retry after a round failed part way, at the locked weight and reps', async () => {
    const user = userEvent.setup();
    const failure = new Error('network down');
    mockedCreate.mockImplementationOnce(async (_program, body) => ({ ...body, id: 'saved-deadlift', amrap: false, notes: '' }) as never);
    mockedCreate.mockRejectedValueOnce(failure);
    renderCard();

    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    await user.click(screen.getByRole('button', { name: 'Save Bear rounds' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to save round 1. Try again.');

    // The saved Deadlift set is at this weight and these reps, so neither can change now.
    expect(screen.getByLabelText('Weight (lbs) for Bear')).toBeDisabled();
    expect(screen.getByLabelText('Bear round 1 Deadlift reps')).toBeDisabled();
    expect(screen.getByLabelText('Bear round 1 Front Squat reps')).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Save Bear rounds' }));

    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(3));
    expect(sent().map((s) => [s.lift, s.setNum])).toEqual([
      ['Deadlift', 1],
      ['front-squat', 2],
      ['front-squat', 2],
    ]);
    const rounds = within(await screen.findByRole('list', { name: 'Bear logged rounds' }));
    expect(rounds.getByText('Round 1: Deadlift × 1, Front Squat × 2 at 135 lbs')).toBeInTheDocument();
    expect(screen.queryByLabelText('Bear round 1 Deadlift reps')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Weight (lbs) for Bear')).toBeEnabled();
  });

  it('moves focus to Add a round, and says what happened, after a save, a discard and a removal', async () => {
    const user = userEvent.setup();
    renderCard();
    const add = screen.getByRole('button', { name: 'Add a round of Bear' });

    await user.click(add);
    await user.click(screen.getByRole('button', { name: 'Save Bear rounds' }));
    await waitFor(() => expect(add).toHaveFocus());
    expect(screen.getByText('Saved round 1.').closest('[aria-live]')).not.toBeNull();

    await user.click(add);
    await user.click(screen.getByRole('button', { name: 'Discard Bear round 2' }));
    expect(add).toHaveFocus();
    expect(screen.getByText('Discarded round 2.').closest('[aria-live]')).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Remove Bear round 1' }));
    await user.click(screen.getByRole('button', { name: 'Confirm remove Bear round 1' }));
    await waitFor(() => expect(add).toHaveFocus());
    expect(screen.getByText('Removed round 1.').closest('[aria-live]')).not.toBeNull();
  });

  it('asks before removing a saved round, and Keep deletes nothing (#1949)', async () => {
    const user = userEvent.setup();
    renderCard(slot({ logged: [{ id: 'r1-d', setNum: 1, weight: 135, reps: 1, lift: 'Deadlift', complexRound: 1 }] }));

    await user.click(screen.getByRole('button', { name: 'Remove Bear round 1' }));
    expect(mockedDelete).not.toHaveBeenCalled();
    expect(screen.getByText('Remove round 1? Confirm remove, or Keep.').closest('[aria-live]')).not.toBeNull();
    // Focus lands on Keep, so a second key press keeps the round.
    expect(screen.getByRole('button', { name: 'Keep Bear round 1' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Confirm remove Bear round 1' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Keep Bear round 1' }));
    expect(mockedDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Confirm remove Bear round 1' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove Bear round 1' })).toHaveFocus();
    expect(screen.getByText('Kept round 1.').closest('[aria-live]')).not.toBeNull();

    // Escape keeps it too.
    await user.click(screen.getByRole('button', { name: 'Remove Bear round 1' }));
    await user.keyboard('{Escape}');
    expect(mockedDelete).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Remove Bear round 1' })).toHaveFocus();
  });

  it('reports a failed delete through logClientError and keeps the round', async () => {
    const user = userEvent.setup();
    const failure = new Error('network down');
    mockedDelete.mockRejectedValueOnce(failure);
    renderCard(slot({ logged: [{ id: 'r1-d', setNum: 1, weight: 135, reps: 1, lift: 'Deadlift', complexRound: 1 }] }));

    await user.click(screen.getByRole('button', { name: 'Remove Bear round 1' }));
    await user.click(screen.getByRole('button', { name: 'Confirm remove Bear round 1' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to remove round 1. Try again.');
    expect(logClientError).toHaveBeenCalledWith('deleteLiftRecord', failure, expect.objectContaining({ id: 'r1-d' }));
    expect(screen.getByRole('button', { name: 'Remove Bear round 1' })).toBeInTheDocument();
  });

  it('offers no logging for a complex it can’t find', () => {
    renderCard(slot({ complex: { ...BEAR, found: false } }));
    expect(screen.queryByRole('button', { name: 'Add a round of Bear' })).not.toBeInTheDocument();
  });
});

describe('a round staged but not saved is kept on this device (#2180)', () => {
  const KEY = 'workout-draft:id:m-2:3:complex:0';
  const LEGACY_KEY = 'workout-draft:p1:2:3:complex:0';

  function kept(s = slot(), saving = false) {
    return (
      <ComplexCard
        slot={s}
        program="p1"
        macrocycleNum={2}
        macrocycleId="m-2"
        workoutNum={3}
        date="2026-11-27"
        unit="lbs"
        draftKey={KEY}
        legacyDraftKey={LEGACY_KEY}
        saving={saving}
      />
    );
  }
  const renderKept = (s = slot()) => render(kept(s));
  const BEAR_DRAFT = '{"of":["Bear","Deadlift","front-squat"],"weight":"95","rounds":[{"round":1,"reps":["1","4"]}]}';
  const squatReps = (round: number) => screen.queryByRole('spinbutton', { name: `Bear round ${round} Front Squat reps` });

  beforeEach(() => window.localStorage.clear());

  it('shows the round, its reps and the weight again, and keeps nothing once it is discarded', async () => {
    const user = userEvent.setup();
    const { unmount } = renderKept();
    await user.clear(screen.getByLabelText('Weight (lbs) for Bear'));
    await user.type(screen.getByLabelText('Weight (lbs) for Bear'), '95');
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    await user.clear(squatReps(1) as HTMLElement);
    await user.type(squatReps(1) as HTMLElement, '4');
    unmount();

    const again = renderKept();
    expect(squatReps(1)).toHaveValue(4);
    expect(screen.getByLabelText('Weight (lbs) for Bear')).toHaveValue(95);
    expect(screen.getByText('Round 1, not saved yet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Discard Bear round 1' }));
    again.unmount();

    renderKept();
    expect(squatReps(1)).not.toBeInTheDocument();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it('keeps nothing once the round is saved', async () => {
    const user = userEvent.setup();
    mockedCreate.mockImplementation((_, body) => Promise.resolve({ ...body, id: `r-${body.setNum}` } as never));
    renderKept();
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    expect(window.localStorage.getItem(KEY)).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save Bear rounds' }));
    await waitFor(() => expect(window.localStorage.getItem(KEY)).toBeNull());
  });

  it('does not stage again what was logged meanwhile, and sends only the rest of a part-saved round', async () => {
    const user = userEvent.setup();
    const { unmount } = renderKept();
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    await user.click(screen.getByRole('button', { name: 'Add a round of Bear' }));
    unmount();

    const set = (setNum: number, lift: string, complexRound: number) => ({ id: `r-${setNum}`, setNum, weight: 155, reps: 3, lift, complexRound });
    const logged = [set(1, 'Deadlift', 1), set(2, 'front-squat', 1), set(3, 'Deadlift', 2)];
    renderKept(slot({ logged }));
    expect(squatReps(1)).not.toBeInTheDocument();
    expect(screen.getByText('Round 2, partly saved')).toBeInTheDocument();
    // What was saved, not what was typed: the rest of the round goes at the saved set's weight.
    expect(screen.getByLabelText('Weight (lbs) for Bear')).toHaveValue(155);
    expect(screen.getByRole('spinbutton', { name: 'Bear round 2 Deadlift reps' })).toHaveValue(3);

    mockedCreate.mockImplementation((_, body) => Promise.resolve({ ...body, id: 'r-4' } as never));
    await user.click(screen.getByRole('button', { name: 'Save Bear rounds' }));
    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    expect(sent()[0]).toMatchObject({ lift: 'front-squat', setNum: 4, complexRound: 2, weight: 155 });
  });

  it('keeps the round when the complexes could not be read, and shows it once they can', () => {
    window.localStorage.setItem(KEY, BEAR_DRAFT);
    const { unmount } = renderKept(slot({ complex: { ...BEAR, found: false, components: [] } }));
    expect(window.localStorage.getItem(KEY)).toBe(BEAR_DRAFT);
    unmount();

    renderKept();
    expect(squatReps(1)).toHaveValue(4);
  });

  it('shows a round kept before the page had the macrocycle’s id', () => {
    window.localStorage.setItem(LEGACY_KEY, BEAR_DRAFT);
    renderKept();
    expect(squatReps(1)).toHaveValue(4);
    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it('does not show another complex’s round, with as many lifts, in the same place', () => {
    window.localStorage.setItem(KEY, BEAR_DRAFT);
    const other = { ...BEAR, name: 'Cub', components: [{ lift: 'Bench Press', reps: 1, name: 'Bench Press' }, { lift: 'Row', reps: 2, name: 'Row' }] };
    renderKept(slot({ complex: other }));
    expect(screen.queryByText(/not saved yet/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Weight (lbs) for Cub')).toHaveValue(135);
  });

  it('waits for a save still running before it shows what is left to save', () => {
    window.localStorage.setItem(KEY, BEAR_DRAFT);
    const { rerender } = render(kept(slot(), true));
    expect(squatReps(1)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a round of Bear' })).toBeDisabled();

    const saved = (setNum: number, lift: string) => ({ id: `r-${setNum}`, setNum, weight: 95, reps: 1, lift, complexRound: 1 });
    rerender(kept(slot({ logged: [saved(1, 'Deadlift'), saved(2, 'front-squat')] }), false));
    expect(squatReps(1)).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Bear logged rounds' })).toBeInTheDocument();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it.each([
    'not json',
    '{"of":["Bear","Deadlift","front-squat"],"weight":"95"}',
    '{"of":["Bear","Deadlift","front-squat"],"weight":"95","rounds":[{"round":1,"reps":["1"]}]}',
  ])(
    'ignores a draft that does not fit the complex: %s',
    (stored) => {
      window.localStorage.setItem(KEY, stored);
      renderKept();
      expect(squatReps(1)).not.toBeInTheDocument();
      expect(screen.getByLabelText('Weight (lbs) for Bear')).toHaveValue(135);
    },
  );
});
