// Supersets and drop / rest-pause sets on a non-cycle workout (#1745).
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@/lib/__tests__/fastUserEvent';
import type { LiftRecordResponse, NonCycleWorkoutResponse } from '@lifting-logbook/types';
import NonCycleWorkout from './NonCycleWorkout';
import {
  createLiftRecord,
  createNonCycleWorkout,
  deleteLiftRecord,
  fetchBarbellComplexes,
  fetchNonCycleReference,
  fetchSavedGroups,
  updateLiftRecord,
} from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { buildDayEditsKey, writeDayEdits } from '@/lib/workoutDayEdits';
import { NO_DAY_EDITS } from '@lifting-logbook/view-models';
import { buildDraftKey, writeDraft } from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/workoutDraftStorage';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
  usePathname: () => '/non-cycle/new',
}));
jest.mock('@/lib/client-api', () => ({
  createLiftRecord: jest.fn(),
  createNonCycleWorkout: jest.fn(),
  deleteLiftRecord: jest.fn(),
  deleteNonCycleWorkout: jest.fn(),
  fetchBarbellComplexes: jest.fn(),
  fetchNonCycleReference: jest.fn(),
  fetchSavedGroups: jest.fn(),
  updateLiftRecord: jest.fn(),
}));
jest.mock('./actions', () => ({ readNonCycleMaxReset: jest.fn() }));

type User = ReturnType<typeof userEvent.setup>;

let nextId = 0;
function stored(fields: Partial<LiftRecordResponse>): LiftRecordResponse {
  return {
    id: `r${++nextId}`,
    program: 'non-cycle',
    macrocycleNum: 1,
    workoutNum: 7,
    date: '2026-12-03',
    lift: 'Bench Press',
    setNum: 1,
    weight: 135,
    reps: 8,
    notes: '',
    ...fields,
  };
}

const saved = (records: LiftRecordResponse[]): NonCycleWorkoutResponse => ({
  workoutNum: 7,
  date: '2026-12-03',
  macrocycleId: 'mc-non-cycle',
  records,
});

function renderWorkout(workout: NonCycleWorkoutResponse | null = null) {
  return render(
    <NonCycleWorkout program="5-3-1" catalog={['Squat']} complexes={[]} customLifts={[]} demoLinks={[]} unit="lbs" workout={workout} />,
  );
}

async function makeSuperset(user: User, lifts = ['Bench Press', 'Barbell Row']) {
  await user.click(screen.getByRole('button', { name: '+ Group' }));
  await user.click(screen.getByRole('button', { name: 'New group' }));
  for (const lift of lifts) {
    await user.selectOptions(screen.getByLabelText('Another lift'), lift);
    await user.click(screen.getByRole('button', { name: 'Add lift' }));
  }
  await user.click(screen.getByRole('button', { name: 'Group' }));
}

/** Types a round's set on the card and logs it. */
async function logRow(user: User, setName: string, weight: string, reps: string) {
  const weightInput = screen.getByLabelText(`${setName} weight in lbs`);
  await user.clear(weightInput);
  await user.type(weightInput, weight);
  const repsInput = screen.getByLabelText(`${setName} reps`);
  await user.clear(repsInput);
  await user.type(repsInput, reps);
  const form = repsInput.closest('form') as HTMLFormElement;
  await user.click(within(form).getByRole('button', { name: /^Log / }));
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  (fetchNonCycleReference as jest.Mock).mockResolvedValue({ lift: 'Squat', reference: null });
  (fetchBarbellComplexes as jest.Mock).mockResolvedValue([]);
  (fetchSavedGroups as jest.Mock).mockResolvedValue([]);
  (createNonCycleWorkout as jest.Mock).mockImplementation(async (first: Partial<LiftRecordResponse>) => ({
    ...saved([stored({ ...first, date: localToday() })]),
    date: localToday(),
  }));
  (createLiftRecord as jest.Mock).mockImplementation(async (_program: string, request: Partial<LiftRecordResponse>) =>
    stored(request),
  );
});

describe('keyboard focus after a group’s set is deleted (#2483)', () => {
  const bench = (setNum: number) => stored({ setNum, setGroup: 'A' });
  const row = () => stored({ lift: 'Barbell Row', setGroup: 'A' });
  const deleteSet = async (user: User, name: string) => {
    jest.spyOn(window, 'confirm').mockReturnValueOnce(true);
    (deleteLiftRecord as jest.Mock).mockResolvedValue(undefined);
    await user.click(screen.getByRole('button', { name: `Edit ${name}` }));
    await user.click(screen.getByRole('button', { name: `Delete ${name}` }));
  };

  it('goes to the group’s heading when the delete ends the round', async () => {
    const user = userEvent.setup();
    renderWorkout(saved([bench(1), row(), bench(2)]));

    await deleteSet(user, 'Bench Press set 2');

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Superset A' })).toHaveFocus());
    expect(screen.queryByLabelText('Bench Press set 2 reps')).not.toBeInTheDocument();
  });

  it('goes to + Group when the delete ends the group', async () => {
    const user = userEvent.setup();
    renderWorkout(saved([bench(1), row()]));

    await deleteSet(user, 'Barbell Row set 1');

    await waitFor(() => expect(screen.getByRole('button', { name: '+ Group' })).toHaveFocus());
    expect(screen.queryByRole('heading', { name: 'Superset A' })).not.toBeInTheDocument();
  });
});

describe('a superset on a non-cycle workout', () => {
  it('leaves the page where it is when a set is logged on the card, not scrolling to the form’s message (#2253)', async () => {
    const user = userEvent.setup();
    renderWorkout();
    await makeSuperset(user);

    const scrolled: Element[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      await logRow(user, 'Bench Press set 1', '135', '8');
      const message = await screen.findByText(/^Logged Bench Press, set 1:/);
      expect(scrolled.filter((element) => element.contains(message))).toEqual([]);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('saves each set with the group’s label, the first starting the workout', async () => {
    const user = userEvent.setup();
    renderWorkout();

    await makeSuperset(user);
    expect(screen.getByRole('heading', { name: 'Superset A' })).toHaveFocus();
    expect(screen.getByText('Grouped Bench Press and Barbell Row.')).toBeInTheDocument();
    // Nothing is planned, so a round opens empty.
    expect(screen.getByLabelText('Bench Press set 1 weight in lbs')).toHaveValue(null);
    expect(screen.getByLabelText('Bench Press set 1 reps')).toHaveValue(null);
    // Each lift's notes are named for it, as its weight and reps are (#1915).
    expect(screen.getByRole('textbox', { name: 'Bench Press set 1 notes (optional)' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Barbell Row set 1 notes (optional)' })).toBeInTheDocument();

    await logRow(user, 'Bench Press set 1', '135', '8');
    await waitFor(() => expect(createNonCycleWorkout).toHaveBeenCalledTimes(1));
    expect(createNonCycleWorkout).toHaveBeenCalledWith({
      date: localToday(),
      lift: 'Bench Press',
      setNum: 1,
      weight: 135,
      reps: 8,
      setGroup: 'A',
    });
    // A save on the card is announced, as one from the single-set form is (#1915).
    expect((await screen.findByText(/^Logged Bench Press, set 1:/)).closest('[aria-live]')).not.toBeNull();
    await logRow(user, 'Barbell Row set 1', '95', '10');
    await waitFor(() => expect(createLiftRecord).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText(/^Logged Barbell Row, set 1:/).closest('[aria-live]')).not.toBeNull());
    expect((createLiftRecord as jest.Mock).mock.calls[0][1]).toMatchObject({
      workoutNum: 7,
      lift: 'Barbell Row',
      setNum: 1,
      weight: 95,
      reps: 10,
      setGroup: 'A',
    });
    // No plan: nothing says what the set was offered at, and it isn't held from moving a max.
    expect((createLiftRecord as jest.Mock).mock.calls[0][1]).not.toHaveProperty('plannedWeight');
    expect((createLiftRecord as jest.Mock).mock.calls[0][1]).not.toHaveProperty('holdsMax');

    // The next round is offered at what each lift did last.
    await user.click(screen.getByRole('button', { name: 'Add a round to Superset A' }));
    expect(screen.getByText('Added round 2 to Superset A.')).toBeInTheDocument();
    expect(screen.getByLabelText('Barbell Row set 2 weight in lbs')).toHaveValue(95);
    expect(screen.getByLabelText('Barbell Row set 2 reps')).toHaveValue(10);
    // The grouped sets are on the card, not in the list of single sets.
    expect(screen.queryByText(/Bench Press set 1:/)).not.toBeInTheDocument();
  });

  it("holds a lift's round 2 until its round 1 is logged, whatever the other lift has done (#2885)", async () => {
    const user = userEvent.setup();
    renderWorkout();
    await makeSuperset(user);
    await user.click(screen.getByRole('button', { name: 'Add a round to Superset A' }));

    const bench2 = screen.getByRole('button', { name: 'Log Bench Press, set 2' });
    expect(bench2).toHaveAttribute('aria-disabled', 'true');
    expect(bench2).toHaveAccessibleDescription('Log Bench Press set 1 first');
    await logRow(user, 'Bench Press set 2', '135', '8');
    expect(createNonCycleWorkout).not.toHaveBeenCalled();

    await logRow(user, 'Bench Press set 1', '135', '8');
    await waitFor(() => expect(createNonCycleWorkout).toHaveBeenCalledTimes(1));
    // Barbell Row set 1 is still open; Bench Press set 2 doesn't wait on it.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Log Bench Press, set 2' })).not.toHaveAttribute('aria-disabled'),
    );
  });

  it('drops a deleted workout’s stored pairing when a new workout takes its number', async () => {
    const user = userEvent.setup();
    writeDayEdits(buildDayEditsKey('non-cycle', 1, 7, 'mc-non-cycle'), {
      ...NO_DAY_EDITS,
      pairings: [{ label: 'A', members: [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }] }],
    });
    renderWorkout();

    await user.type(screen.getByLabelText('Lift'), 'Squat');
    await user.type(screen.getByLabelText('Weight (lbs)', { selector: 'form > div input' }), '225');
    await user.type(screen.getByLabelText('Reps', { selector: 'form > div input' }), '5');
    await user.click(screen.getByRole('button', { name: 'Save set' }));
    await screen.findByText('Squat set 1: 225 lbs × 5');

    expect(screen.queryByRole('region', { name: 'Superset A' })).not.toBeInTheDocument();
  });

  it('drops a deleted workout’s unlogged round drafts when a new workout takes its number (#1894)', async () => {
    const user = userEvent.setup();
    // The deleted workout 7 left round 2's Barbell Row typed but not logged.
    const staleKey = buildDraftKey('non-cycle', 1, 7, 'Barbell Row', 2, undefined, 'mc-non-cycle');
    writeDraft(staleKey, { weight: '315', reps: '1', notes: '', weightTyped: true, repsTyped: true });
    renderWorkout();
    await makeSuperset(user);
    await logRow(user, 'Bench Press set 1', '135', '8');
    await screen.findByRole('button', { name: 'Edit Bench Press set 1' });

    await user.click(screen.getByRole('button', { name: 'Add a round to Superset A' }));

    expect(screen.getByLabelText('Barbell Row set 2 weight in lbs')).toHaveValue(null);
    expect(localStorage.getItem(staleKey)).toBeNull();
  });

  it('starts a regrouped letter at one round', async () => {
    const user = userEvent.setup();
    renderWorkout();
    await makeSuperset(user);
    await user.click(screen.getByRole('button', { name: 'Add a round to Superset A' }));
    await user.click(screen.getByRole('button', { name: 'Ungroup Superset A' }));
    await screen.findByText('Ungrouped Superset A.');

    await makeSuperset(user);

    expect(screen.getByLabelText('Bench Press set 1 reps')).toBeInTheDocument();
    expect(screen.queryByLabelText('Bench Press set 2 reps')).not.toBeInTheDocument();
  });

  it('refuses a round with no weight typed', async () => {
    const user = userEvent.setup();
    renderWorkout();
    await makeSuperset(user);

    const repsInput = screen.getByLabelText('Bench Press set 1 reps');
    await user.type(repsInput, '8');
    await user.click(within(repsInput.closest('form') as HTMLFormElement).getByRole('button', { name: 'Log Bench Press, set 1' }));

    // The error says which input is wrong, marks it and goes to it; the reps that are fine aren't marked (#1945).
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid weight.');
    expect(createNonCycleWorkout).not.toHaveBeenCalled();
    const weightInput = screen.getByLabelText('Bench Press set 1 weight in lbs');
    expect(weightInput).toHaveAttribute('aria-invalid', 'true');
    expect(weightInput).toHaveAccessibleDescription('Enter a valid weight.');
    expect(weightInput).toHaveFocus();
    expect(repsInput).not.toHaveAttribute('aria-invalid');
    // Changing the stages clears the error, and its mark goes with it.
    await user.click(screen.getByRole('button', { name: 'Add a drop to Bench Press, set 1' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(weightInput).not.toHaveAttribute('aria-invalid');
    expect(weightInput).not.toHaveAttribute('aria-describedby');
    await user.click(within(repsInput.closest('form') as HTMLFormElement).getByRole('button', { name: 'Log Bench Press, set 1' }));
    expect(weightInput).toHaveAttribute('aria-invalid', 'true');
    await user.type(weightInput, '135');
    expect(weightInput).not.toHaveAttribute('aria-invalid');
  });

  it('names each set’s stage buttons for its lift and set, and says what the single-set form is for (#1945)', async () => {
    const user = userEvent.setup();
    renderWorkout();
    expect(screen.queryByText(/For a lift outside your groups/)).not.toBeInTheDocument();
    await makeSuperset(user);

    expect(screen.getByRole('button', { name: 'Add a drop to Bench Press, set 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a rest-pause to Barbell Row, set 1' })).toBeInTheDocument();
    // A stage's inputs and Remove are named for the lift and set too.
    await user.click(screen.getByRole('button', { name: 'Add a drop to Bench Press, set 1' }));
    expect(screen.getByLabelText('Bench Press, set 1 drop 1 weight in lbs')).toBeInTheDocument();
    expect(screen.getByLabelText('Bench Press, set 1 drop 1 reps')).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Remove Bench Press, set 1 drop 1' })).toBeInTheDocument();
    expect(
      screen.getByText('For a lift outside your groups. Log a group’s sets on its card below.'),
    ).toBeInTheDocument();
  });

  it('is rebuilt from the sets’ labels on reload, on a device that kept no pairing', () => {
    renderWorkout(
      saved([
        stored({ lift: 'Barbell Row', weight: 95, reps: 10, setGroup: 'A' }),
        stored({ lift: 'Bench Press', setGroup: 'A' }),
        stored({ lift: 'Squat', weight: 225, reps: 5 }),
      ]),
    );

    const card = within(screen.getByRole('region', { name: 'Superset A' }));
    const round = within(card.getByRole('region', { name: 'Superset A round 1' }));
    expect(round.getByText('95 lbs × 10')).toBeInTheDocument();
    expect(round.getByText('135 lbs × 8')).toBeInTheDocument();
    // Only the ungrouped set is in the list.
    expect(screen.getByText('Squat set 1: 225 lbs × 5')).toBeInTheDocument();
    expect(screen.queryByText(/Bench Press set 1:/)).not.toBeInTheDocument();
  });

  it('keeps the pairing on the device once the workout has a number, so a reload has it back', async () => {
    const user = userEvent.setup();
    const page = renderWorkout();
    await makeSuperset(user);
    await logRow(user, 'Bench Press set 1', '135', '8');
    await screen.findByRole('button', { name: 'Edit Bench Press set 1' });
    page.unmount();

    // Only one lift has a set, so its label alone would group nothing.
    renderWorkout(saved([stored({ lift: 'Bench Press', setGroup: 'A' })]));

    expect(await screen.findByRole('region', { name: 'Superset A' })).toBeInTheDocument();
    expect(screen.getByLabelText('Barbell Row set 1 reps')).toBeInTheDocument();
  });

  it('logs the set form’s set of a grouped lift in the group', async () => {
    const user = userEvent.setup();
    renderWorkout();
    await makeSuperset(user);

    await user.type(screen.getByLabelText('Lift'), 'Bench Press');
    await user.type(screen.getByLabelText('Weight (lbs)', { selector: 'form > div input' }), '135');
    await user.type(screen.getByLabelText('Reps', { selector: 'form > div input' }), '8');
    await user.click(screen.getByRole('button', { name: 'Save set' }));

    await waitFor(() => expect(createNonCycleWorkout).toHaveBeenCalledWith(expect.objectContaining({ setGroup: 'A' })));
  });

  it('ungroups: the sets lose their label and are listed', async () => {
    const user = userEvent.setup();
    (updateLiftRecord as jest.Mock).mockImplementation(async (_program: string, id: string) =>
      stored({ id, lift: id === 'u1' ? 'Barbell Row' : 'Bench Press' }),
    );
    renderWorkout(
      saved([
        stored({ id: 'u1', lift: 'Barbell Row', setGroup: 'A' }),
        stored({ id: 'u2', lift: 'Bench Press', setGroup: 'A' }),
      ]),
    );

    await user.click(screen.getByRole('button', { name: 'Ungroup Superset A' }));

    expect(await screen.findByText('Ungrouped Superset A.')).toBeInTheDocument();
    expect(updateLiftRecord).toHaveBeenCalledWith('non-cycle', 'u1', { setGroup: null }, 'mc-non-cycle');
    expect(updateLiftRecord).toHaveBeenCalledWith('non-cycle', 'u2', { setGroup: null }, 'mc-non-cycle');
    expect(screen.queryByRole('region', { name: 'Superset A' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Bench Press set 1' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '+ Group' })).toHaveFocus());
  });
});

describe('staged sets from the set form', () => {
  async function fillForm(user: User, weight: string, reps: string) {
    await user.type(screen.getByLabelText('Lift'), 'Bench Press');
    await user.type(screen.getByLabelText('Weight (lbs)'), weight);
    await user.type(screen.getByLabelText('Reps'), reps);
  }

  it('logs a drop set with its stages, and shows them', async () => {
    const user = userEvent.setup();
    renderWorkout();
    await fillForm(user, '225', '8');

    // The form's stage controls name the lift's set (#2183).
    await user.click(screen.getByRole('button', { name: 'Add a drop to Bench Press, set 1' }));
    // Nothing plans the lift here, so a drop starts a pair of 2.5s under the set, a weight one can
    // load, not the 1.25 default's 223.75 (#1894).
    const stageWeight = screen.getByLabelText('Bench Press, set 1 drop 1 weight in lbs');
    expect(stageWeight).toHaveValue(220);
    await user.clear(stageWeight);
    await user.type(stageWeight, '185');
    await user.type(screen.getByLabelText('Bench Press, set 1 drop 1 reps'), '6');
    await user.click(screen.getByRole('button', { name: 'Save set' }));

    await waitFor(() =>
      expect(createNonCycleWorkout).toHaveBeenCalledWith({
        date: localToday(),
        lift: 'Bench Press',
        setNum: 1,
        weight: 225,
        reps: 8,
        setStyle: 'drop',
        stages: [{ weight: 185, reps: 6 }],
      }),
    );
    expect(await screen.findByText('Bench Press set 1: 225 lbs × 8, then 185 lbs × 6')).toBeInTheDocument();
    // The next set starts with no stages.
    expect(screen.queryByLabelText(/drop 1 reps$/i)).not.toBeInTheDocument();
  });

  it('logs a rest-pause set with its stages at the set’s weight', async () => {
    const user = userEvent.setup();
    renderWorkout();
    await fillForm(user, '185', '8');

    await user.click(screen.getByRole('button', { name: 'Add a rest-pause to Bench Press, set 1' }));
    await user.type(screen.getByLabelText('Bench Press, set 1 rest-pause 1 reps'), '3');
    await user.click(screen.getByRole('button', { name: 'Save set' }));

    await waitFor(() =>
      expect(createNonCycleWorkout).toHaveBeenCalledWith(
        expect.objectContaining({ setStyle: 'rest_pause', stages: [{ weight: 185, reps: 3, restSeconds: 15 }] }),
      ),
    );
  });

  it('saves nothing while a stage has no reps, and says which', async () => {
    const user = userEvent.setup();
    renderWorkout();
    await fillForm(user, '185', '8');
    await user.click(screen.getByRole('button', { name: 'Add a drop to Bench Press, set 1' }));

    await user.click(screen.getByRole('button', { name: 'Save set' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Enter reps for drop 1.');
    expect(createNonCycleWorkout).not.toHaveBeenCalled();
  });

  it('edits a staged set’s weight with its stages', async () => {
    const user = userEvent.setup();
    const record = stored({
      id: 'rp',
      weight: 185,
      setStyle: 'rest_pause',
      stages: [{ weight: 185, reps: 3, restSeconds: 15 }],
    });
    (updateLiftRecord as jest.Mock).mockImplementation(async (_p: string, _id: string, changes: object) => ({
      ...record,
      ...changes,
    }));
    renderWorkout(saved([record]));

    await user.click(screen.getByRole('button', { name: 'Edit Bench Press set 1' }));
    const edit = screen.getByRole('button', { name: 'Save' }).closest('form') as HTMLFormElement;
    const weight = within(edit).getByLabelText('Weight (lbs)');
    await user.clear(weight);
    await user.type(weight, '190');
    await user.click(within(edit).getByRole('button', { name: 'Save' }));

    // The API refuses a rest-pause stage at another weight than the set's.
    await waitFor(() =>
      expect(updateLiftRecord).toHaveBeenCalledWith(
        'non-cycle',
        'rp',
        { weight: 190, reps: 8, setStyle: 'rest_pause', stages: [{ weight: 190, reps: 3, restSeconds: 15 }] },
        'mc-non-cycle',
      ),
    );
  });
});
