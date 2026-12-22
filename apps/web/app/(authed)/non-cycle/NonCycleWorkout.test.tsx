import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@/lib/__tests__/fastUserEvent';
import type { LiftRecordResponse, NonCycleWorkoutResponse } from '@lifting-logbook/types';
import { liftDemoLink } from '@lifting-logbook/view-models';
import NonCycleWorkout from './NonCycleWorkout';
import {
  createLiftRecord,
  createNonCycleWorkout,
  deleteLiftRecord,
  deleteNonCycleWorkout,
  fetchNonCycleReference,
  updateLiftRecord,
} from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';

const mockPush = jest.fn();
const mockRefresh = jest.fn();
let mockPathname = '/non-cycle/new';
// One object, as Next's router is.
const mockRouter = { push: mockPush, refresh: mockRefresh };
jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => mockPathname,
}));

jest.mock('@/lib/client-api', () => ({
  createLiftRecord: jest.fn(),
  createNonCycleWorkout: jest.fn(),
  deleteLiftRecord: jest.fn(),
  deleteNonCycleWorkout: jest.fn(),
  fetchNonCycleReference: jest.fn(),
  updateLiftRecord: jest.fn(),
}));
// Finish workout's server action; NonCycleWorkout.finish.test.tsx covers it (#1719).
jest.mock('./actions', () => ({ readNonCycleMaxReset: jest.fn() }));

const set = (id: string, setNum: number, weight: number, reps: number): LiftRecordResponse => ({
  id,
  program: 'non-cycle',
  macrocycleNum: 1,
  workoutNum: 3,
  date: '2026-11-10',
  lift: 'Squat',
  setNum,
  weight,
  reps,
  notes: '',
});

const WORKOUT: NonCycleWorkoutResponse = {
  workoutNum: 3,
  date: '2026-11-10',
  macrocycleId: 'mc-non-cycle',
  records: [set('s1', 1, 225, 5)],
};

function renderWorkout(
  workout: NonCycleWorkoutResponse | null,
  unit: 'lbs' | 'kg' = 'lbs',
  customLifts: { id: string; name: string }[] = [],
  demoLinks: { lift: string; demoUrl: string | null }[] = [],
) {
  return render(
    <NonCycleWorkout
      program="5-3-1"
      catalog={['Squat', 'Bench Press']}
      complexes={[]}
      customLifts={customLifts}
      demoLinks={demoLinks}
      unit={unit}
      workout={workout}
    />,
  );
}

async function enterSet(user: ReturnType<typeof userEvent.setup>, weight: string, reps: string) {
  await user.clear(screen.getByLabelText('Weight (lbs)'));
  await user.type(screen.getByLabelText('Weight (lbs)'), weight);
  await user.clear(screen.getByLabelText('Reps'));
  await user.type(screen.getByLabelText('Reps'), reps);
  await user.click(screen.getByRole('button', { name: 'Save set' }));
}

describe('NonCycleWorkout (#1184)', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    mockPathname = '/non-cycle/new';
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    (fetchNonCycleReference as jest.Mock).mockResolvedValue({ lift: 'Squat', reference: null });
  });

  afterEach(() => errorSpy.mockRestore());

  it('starts the workout with its first set, then adds the next under its number and id', async () => {
    const user = userEvent.setup();
    (createNonCycleWorkout as jest.Mock).mockResolvedValue(WORKOUT);
    (createLiftRecord as jest.Mock).mockResolvedValue(set('s2', 2, 235, 3));
    const replaceState = jest.spyOn(window.history, 'replaceState');
    renderWorkout(null);

    const date = screen.getByLabelText('Date') as HTMLInputElement;
    await waitFor(() => expect(date.value).not.toBe(''));
    // No later than the lifter's own day.
    expect(date).toHaveAttribute('max', localToday());
    await user.clear(date);
    await user.type(date, '2026-11-10');
    await user.type(screen.getByLabelText('Lift'), 'Squat');
    await enterSet(user, '225', '5');

    expect(createNonCycleWorkout).toHaveBeenCalledWith({ date: '2026-11-10', lift: 'Squat', setNum: 1, weight: 225, reps: 5 });
    expect(await screen.findByRole('heading', { name: 'Non-cycle workout 3' })).toBeInTheDocument();
    expect(replaceState).toHaveBeenCalledWith(null, '', '/non-cycle/3');
    // The address moved under the page, which already holds the workout.
    mockPathname = '/non-cycle/3';
    expect(date).toBeDisabled();

    await enterSet(user, '235', '3');
    expect(createLiftRecord).toHaveBeenCalledWith(
      'non-cycle',
      { program: 'non-cycle', macrocycleNum: 1, workoutNum: 3, date: '2026-11-10', lift: 'Squat', setNum: 2, weight: 235, reps: 3 },
      'mc-non-cycle',
    );
    expect(await screen.findByText(/Squat set 2:/)).toHaveTextContent('Squat set 2: 235 lbs × 3');
    // The save is announced, and the single-set form has a heading (#1915).
    expect(screen.getByText(/^Logged Squat, set 2:/).closest('[aria-live]')).not.toBeNull();
    expect(screen.getByRole('heading', { name: 'Log a set' })).toBeInTheDocument();
    expect(mockRefresh).not.toHaveBeenCalled();
    replaceState.mockRestore();
  });

  it('keeps focus in the form on the cleared Reps field when the first set starts the workout (#1988)', async () => {
    const user = userEvent.setup();
    (createNonCycleWorkout as jest.Mock).mockResolvedValue(WORKOUT);
    const replaceState = jest.spyOn(window.history, 'replaceState').mockImplementation(() => undefined);
    renderWorkout(null);

    await user.type(screen.getByLabelText('Lift'), 'Squat');
    await enterSet(user, '225', '5');

    expect(await screen.findByRole('heading', { name: 'Non-cycle workout 3' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Reps')).toHaveFocus());
    replaceState.mockRestore();
  });

  it('keeps focus in the form on the cleared Reps field when a later set saves (#1988)', async () => {
    const user = userEvent.setup();
    mockPathname = '/non-cycle/3';
    (createLiftRecord as jest.Mock).mockResolvedValue(set('s2', 2, 235, 3));
    renderWorkout(WORKOUT);

    await enterSet(user, '235', '3');

    expect(await screen.findByText(/^Logged Squat, set 2:/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Reps')).toHaveFocus());
  });

  it('clears the carried weight when another lift is chosen, and keeps it for the same lift (#2138)', async () => {
    const user = userEvent.setup();
    mockPathname = '/non-cycle/3';
    (createLiftRecord as jest.Mock).mockResolvedValue(set('s2', 2, 235, 3));
    renderWorkout(WORKOUT);

    await enterSet(user, '235', '3');
    await screen.findByText(/^Logged Squat, set 2:/);
    // The next set of the same lift starts from its weight.
    expect(screen.getByLabelText('Weight (lbs)')).toHaveValue(235);

    await user.clear(screen.getByLabelText('Lift'));
    await user.type(screen.getByLabelText('Lift'), 'Bench Press');
    expect(screen.getByLabelText('Weight (lbs)')).toHaveValue(null);
  });

  it('keeps a weight the lifter typed after the save when the lift changes (#2138)', async () => {
    const user = userEvent.setup();
    mockPathname = '/non-cycle/3';
    (createLiftRecord as jest.Mock).mockResolvedValue(set('s2', 2, 235, 3));
    renderWorkout(WORKOUT);

    await enterSet(user, '235', '3');
    await screen.findByText(/^Logged Squat, set 2:/);
    await user.clear(screen.getByLabelText('Weight (lbs)'));
    await user.type(screen.getByLabelText('Weight (lbs)'), '95');
    await user.clear(screen.getByLabelText('Lift'));
    await user.type(screen.getByLabelText('Lift'), 'Bench Press');
    expect(screen.getByLabelText('Weight (lbs)')).toHaveValue(95);
  });

  it('keeps what is typed while a set saves, and leaves focus where it was put (#2138)', async () => {
    const user = userEvent.setup();
    mockPathname = '/non-cycle/3';
    let finish: (r: LiftRecordResponse) => void = () => undefined;
    (createLiftRecord as jest.Mock).mockReturnValue(new Promise<LiftRecordResponse>((resolve) => (finish = resolve)));
    renderWorkout(WORKOUT);

    await enterSet(user, '235', '3');
    expect(await screen.findByRole('button', { name: 'Saving…' })).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Lift'));
    await user.type(screen.getByLabelText('Lift'), 'Bench Press');
    await user.type(screen.getByLabelText('Reps'), '8');
    await user.click(screen.getByLabelText('Lift'));

    await act(async () => finish(set('s2', 2, 235, 3)));

    expect(await screen.findByText(/^Logged Squat, set 2:/)).toBeInTheDocument();
    expect(screen.getByLabelText('Lift')).toHaveValue('Bench Press');
    expect(screen.getByLabelText('Reps')).toHaveValue(8);
    expect(screen.getByLabelText('Lift')).toHaveFocus();
    // The weight belonged to the Squat set, so it doesn't go on to Bench Press.
    expect(screen.getByLabelText('Weight (lbs)')).toHaveValue(null);
  });

  it('keeps focus in the form after each of two later sets saves (#2138)', async () => {
    const user = userEvent.setup();
    mockPathname = '/non-cycle/3';
    (createLiftRecord as jest.Mock)
      .mockResolvedValueOnce(set('s2', 2, 235, 3))
      .mockResolvedValueOnce(set('s3', 3, 245, 3));
    renderWorkout(WORKOUT);

    await enterSet(user, '235', '3');
    await screen.findByText(/^Logged Squat, set 2:/);
    await waitFor(() => expect(screen.getByLabelText('Reps')).toHaveFocus());
    await enterSet(user, '245', '3');
    await screen.findByText(/^Logged Squat, set 3:/);
    await waitFor(() => expect(screen.getByLabelText('Reps')).toHaveFocus());
  });

  it('says what each save saved, as the set list words it (#2330)', async () => {
    const user = userEvent.setup();
    mockPathname = '/non-cycle/3';
    (createLiftRecord as jest.Mock).mockResolvedValueOnce({
      ...set('s2', 2, 235, 3),
      setStyle: 'drop',
      stages: [{ weight: 205, reps: 4 }],
    });
    renderWorkout(WORKOUT);

    await enterSet(user, '235', '3');
    expect(await screen.findByText('Logged Squat, set 2: 235 lbs × 3, then 205 lbs × 4.')).toBeInTheDocument();
  });

  it('draws a repeat save’s confirmation anew, highlighted, and announces only the newest (#2329)', async () => {
    const user = userEvent.setup();
    mockPathname = '/non-cycle/3';
    // The same lift, weight and reps twice: only the set number tells the two saves apart.
    (createLiftRecord as jest.Mock)
      .mockResolvedValueOnce(set('s2', 2, 235, 3))
      .mockResolvedValueOnce(set('s3', 3, 235, 3));
    renderWorkout(WORKOUT);

    await enterSet(user, '235', '3');
    const first = await screen.findByText('Logged Squat, set 2: 235 lbs × 3.');
    expect(first).toHaveClass('savedNew');
    await enterSet(user, '235', '3');
    const second = await screen.findByText('Logged Squat, set 3: 235 lbs × 3.');

    // A new element, so its highlight runs again, rather than the old one with a digit changed.
    expect(second).not.toBe(first);
    expect(first).not.toBeInTheDocument();
    expect(second).toHaveClass('savedNew');
    // The live region holds the newest message alone, so it is read once.
    expect(second.closest('[aria-live]')).toHaveTextContent(/^Logged Squat, set 3: 235 lbs × 3\.$/);
  });

  it('says what an edit left, not highlighted as a save, in place of the line it makes wrong (#2330)', async () => {
    const user = userEvent.setup();
    mockPathname = '/non-cycle/3';
    (createLiftRecord as jest.Mock).mockResolvedValueOnce(set('s2', 2, 235, 3));
    (updateLiftRecord as jest.Mock).mockResolvedValueOnce(set('s2', 2, 235, 5));
    renderWorkout(WORKOUT);

    await enterSet(user, '235', '3');
    await screen.findByText('Logged Squat, set 2: 235 lbs × 3.');
    await user.click(screen.getByRole('button', { name: 'Edit Squat set 2' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const updated = await screen.findByText('Updated Squat, set 2: 235 lbs × 5.');
    expect(updated.closest('[aria-live]')).not.toBeNull();
    expect(updated).not.toHaveClass('savedNew');
    expect(screen.queryByText(/^Logged Squat, set 2:/)).not.toBeInTheDocument();
  });

  it('shows the save confirmation in the form, under Save set, and clears it while the next set saves (#2138)', async () => {
    const user = userEvent.setup();
    mockPathname = '/non-cycle/3';
    let finish: (r: LiftRecordResponse) => void = () => undefined;
    (createLiftRecord as jest.Mock)
      .mockResolvedValueOnce(set('s2', 2, 235, 3))
      .mockReturnValueOnce(new Promise<LiftRecordResponse>((resolve) => (finish = resolve)));
    renderWorkout(WORKOUT);

    await enterSet(user, '235', '3');
    const saved = await screen.findByText(/^Logged Squat, set 2:/);
    expect(screen.getByRole('form', { name: 'Log a set' })).toContainElement(saved);

    await enterSet(user, '245', '3');
    await screen.findByRole('button', { name: 'Saving…' });
    expect(screen.queryByText(/^Logged Squat, set 2:/)).not.toBeInTheDocument();
    await act(async () => finish(set('s3', 3, 245, 3)));
    expect(await screen.findByText(/^Logged Squat, set 3:/)).toBeInTheDocument();
  });

  it('asks the server for the workout when back or forward brings back the empty new page at its number', () => {
    mockPathname = '/non-cycle/3';
    renderWorkout(null);
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    // A new workout's own address, or a workout page, doesn't.
    cleanup();
    mockRefresh.mockClear();
    mockPathname = '/non-cycle/new';
    renderWorkout(null);
    cleanup();
    mockPathname = '/non-cycle/3';
    renderWorkout(WORKOUT);
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('keeps a set and an edit saved at the same time', async () => {
    const user = userEvent.setup();
    let finishSet: (record: LiftRecordResponse) => void = () => {};
    (createLiftRecord as jest.Mock).mockReturnValue(new Promise((resolve) => (finishSet = resolve)));
    (updateLiftRecord as jest.Mock).mockResolvedValue(set('s1', 1, 225, 7));
    renderWorkout(WORKOUT);

    await enterSet(user, '235', '3');
    await user.click(screen.getByRole('button', { name: 'Edit Squat set 1' }));
    const reps = screen.getAllByLabelText('Reps').at(-1) as HTMLInputElement;
    await user.clear(reps);
    await user.type(reps, '7');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Squat set 1:/)).toHaveTextContent('225 lbs × 7');

    finishSet(set('s2', 2, 235, 3));
    expect(await screen.findByText(/Squat set 2:/)).toHaveTextContent('235 lbs × 3');
    expect(screen.getByText(/Squat set 1:/)).toHaveTextContent('225 lbs × 7');
  });

  it('opens each edit from the stored set, not one left unsaved', async () => {
    const user = userEvent.setup();
    renderWorkout(WORKOUT);

    await user.click(screen.getByRole('button', { name: 'Edit Squat set 1' }));
    const reps = () => screen.getAllByLabelText('Reps').at(-1) as HTMLInputElement;
    await user.clear(reps());
    await user.type(reps(), '9');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Edit Squat set 1' }));
    expect(reps()).toHaveValue(5);
  });

  it('looks the reference up for a catalog name or a finished one, not a partly typed name', async () => {
    const user = userEvent.setup();
    renderWorkout(null);
    const lift = screen.getByLabelText('Lift');

    await user.type(lift, 'Ben');
    // A pause in typing isn't enough to look a name up.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(fetchNonCycleReference).not.toHaveBeenCalled();
    await user.type(lift, 'ch Press');
    await waitFor(() => expect(fetchNonCycleReference).toHaveBeenCalledWith('5-3-1', 'Bench Press'));
    expect(fetchNonCycleReference).toHaveBeenCalledTimes(1);

    await user.clear(lift);
    await user.type(lift, 'Zercher squat');
    await user.tab();
    await waitFor(() => expect(fetchNonCycleReference).toHaveBeenCalledWith('5-3-1', 'Zercher squat'));
  });

  it('links a how-to video for the lift the field names, not a partly typed one (#2292)', async () => {
    const user = userEvent.setup();
    renderWorkout(null);
    const lift = screen.getByLabelText('Lift');
    expect(screen.queryByRole('link', { name: /^How to/ })).not.toBeInTheDocument();

    await user.type(lift, 'Ben');
    expect(screen.queryByRole('link', { name: /^How to/ })).not.toBeInTheDocument();
    await user.type(lift, 'ch Press');
    const link = await screen.findByRole('link', { name: liftDemoLink('Bench Press').accessibleName });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');

    await user.clear(lift);
    await user.type(lift, 'Zercher squat');
    await user.tab();
    expect(
      await screen.findByRole('link', { name: liftDemoLink('Zercher squat').accessibleName }),
    ).toHaveAttribute('href', liftDemoLink('Zercher squat').href);
  });

  it('links the lifter’s own video over the catalog’s, for the lift the field names (#2293)', async () => {
    const own = 'https://www.instagram.com/p/bench-form/';
    const user = userEvent.setup();
    renderWorkout(null, 'lbs', [{ id: 'custom-7', name: 'Landmine Press' }], [
      { lift: 'bench-press', demoUrl: own },
      { lift: 'custom-7', demoUrl: 'https://coach.example/landmine' },
      { lift: 'romanian-deadlift', demoUrl: 'https://coach.example/rdl' },
    ]);
    const lift = screen.getByLabelText('Lift');
    const shown = () => screen.findByRole('link', { name: /^How to/ });

    await user.type(lift, 'Bench Press');
    await user.tab();
    expect(await shown()).toHaveAttribute('href', own);
    expect(await shown()).toHaveAccessibleName(liftDemoLink('Bench Press', own).accessibleName);

    // Found by an alias too, while it is still being typed (#2381), and not for part of a name.
    await user.clear(lift);
    await user.type(lift, 'Romanian');
    expect(screen.queryByRole('link', { name: /^How to/ })).not.toBeInTheDocument();
    await user.clear(lift);
    await user.type(lift, 'RDL');
    expect(lift).toHaveFocus();
    expect(screen.getByRole('link', { name: /^How to/ })).toHaveAttribute('href', 'https://coach.example/rdl');
    await user.tab();
    expect(await shown()).toHaveFocus();

    // A custom lift's link is stored under its id; the field holds its name.
    await user.clear(lift);
    await user.type(lift, 'Landmine Press');
    await user.tab();
    expect(await shown()).toHaveAttribute('href', 'https://coach.example/landmine');

    // A lift with no link of the lifter's own keeps the catalog's.
    await user.clear(lift);
    await user.type(lift, 'Squat');
    await user.tab();
    expect(await shown()).toHaveAttribute('href', liftDemoLink('Squat').href);
  });

  it('links the how-to video for a lift’s alias or id while it is typed, not for part of a name (#2381)', async () => {
    const user = userEvent.setup();
    renderWorkout(null);
    const lift = screen.getByLabelText('Lift');

    await user.type(lift, 'Bench');
    expect(screen.queryByRole('link', { name: /^How to/ })).not.toBeInTheDocument();

    for (const spelling of ['RDL', 'bench-press']) {
      await user.clear(lift);
      await user.type(lift, spelling);
      expect(lift).toHaveFocus();
      expect(screen.getByRole('link', { name: liftDemoLink(spelling).accessibleName })).toBeInTheDocument();
    }
  });

  it('offers the catalog’s lifts as listbox options a screen reader can find (#1945)', async () => {
    const user = userEvent.setup();
    renderWorkout(null);
    const lift = screen.getByRole('combobox', { name: 'Lift' });
    expect(lift).toHaveAttribute('aria-expanded', 'false');

    await user.type(lift, 's');
    const options = within(screen.getByRole('listbox', { name: 'Catalog matches' })).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Bench Press', 'Squat']);
    expect(lift).toHaveAttribute('aria-expanded', 'true');

    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('option', { name: 'Bench Press' })).toHaveAttribute('aria-selected', 'true');
    expect(lift).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: 'Bench Press' }).id);
    await user.keyboard('{Enter}');
    expect(lift).toHaveValue('Bench Press');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    // A name outside the catalog can still be typed.
    await user.clear(lift);
    await user.type(lift, 'Zercher squat');
    expect(lift).toHaveValue('Zercher squat');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('has no empty status or paragraph for a screen reader to land on before anything happens (#1945)', () => {
    const { container } = renderWorkout(null);
    expect(screen.queryAllByRole('status')).toHaveLength(0);
    for (const p of container.querySelectorAll('p')) expect(p.outerHTML).not.toMatch(/^<p[^>]*><\/p>$/);
  });

  it('hides the reference line once the lift field names another lift', async () => {
    const user = userEvent.setup();
    (fetchNonCycleReference as jest.Mock).mockResolvedValue({ lift: 'Squat', reference: { trainingMax: 205, previous: null } });
    renderWorkout(null);
    const lift = screen.getByLabelText('Lift');

    await user.type(lift, 'Squat');
    expect(await screen.findByText('Your program’s training max: 205 lbs.')).toBeInTheDocument();
    await user.type(lift, ' jumps');
    expect(screen.queryByText('Your program’s training max: 205 lbs.')).not.toBeInTheDocument();
  });

  it('shows the reference line for the lift in the preferred unit', async () => {
    (fetchNonCycleReference as jest.Mock).mockResolvedValue({
      lift: 'Squat',
      reference: { trainingMax: 205, previous: { weight: 200, reps: 8 } },
    });
    renderWorkout(WORKOUT);
    // It says the max is the program's (#2183).
    expect(
      await screen.findByText('Your program’s training max: 205 lbs. At your previous max, 200 lbs, you last did 8 reps.'),
    ).toBeInTheDocument();
    expect(fetchNonCycleReference).toHaveBeenCalledWith('5-3-1', 'Squat');
  });

  describe('explains what a first-time lifter can’t tell from the page (#2183)', () => {
    it('says how the heading’s workout and each lift’s sets are numbered, only once there is a number', () => {
      renderWorkout({ ...WORKOUT, records: [set('s1', 1, 225, 5), { ...set('b1', 1, 135, 8), lift: 'Bench Press' }] });
      expect(screen.getByRole('heading', { level: 1, name: 'Non-cycle workout 3' })).toBeInTheDocument();
      // Two lifts, each from set 1, and the note under the sets' heading says why.
      expect(screen.getByText('Squat set 1: 225 lbs × 5')).toBeInTheDocument();
      expect(screen.getByText('Bench Press set 1: 135 lbs × 8')).toBeInTheDocument();
      const sets = screen.getByRole('region', { name: 'Sets on 2026-11-10' });
      expect(
        within(sets).getByText(
          'Non-cycle workouts are numbered in the order you start them, and each lift’s sets are numbered on their own, from 1.',
        ),
      ).toBeInTheDocument();
      cleanup();
      // A new workout has no number yet, so nothing to explain.
      renderWorkout(null);
      expect(screen.queryByText(/numbered in the order you start them/)).not.toBeInTheDocument();
    });

    it('describes the date’s default before the workout starts, and why it is locked after', () => {
      renderWorkout(null);
      expect(screen.getByLabelText('Date')).toHaveAccessibleDescription('Today by default. Locked once a set is saved.');
      cleanup();
      renderWorkout(WORKOUT);
      expect(screen.getByLabelText('Date')).toBeDisabled();
      expect(screen.getByLabelText('Date')).toHaveAccessibleDescription('Locked once the first set was saved.');
    });

    it('says what a drop and a rest-pause add, and names the lift’s set on the stage controls', async () => {
      const user = userEvent.setup();
      renderWorkout(WORKOUT);
      expect(
        screen.getByText(
          'Add a drop or a rest-pause to the set you’re logging: a drop is more reps at a lighter weight, a rest-pause more reps at the same weight after a short rest. A set takes drops or rest-pauses, not both. For a saved set, use its Edit.',
        ),
      ).toBeInTheDocument();
      // The form opens on the last lift, Squat, which has set 1, so its set is Squat's set 2, named
      // as a group card names its sets.
      expect(screen.getByLabelText('Lift')).toHaveValue('Squat');
      // A screen reader hears the hint with the stage controls, not only after Save set.
      expect(screen.getByRole('group', { name: 'Squat, set 2 stages' })).toHaveAccessibleDescription(
        'Add a drop or a rest-pause to the set you’re logging: a drop is more reps at a lighter weight, a rest-pause more reps at the same weight after a short rest. A set takes drops or rest-pauses, not both. For a saved set, use its Edit.',
      );
      expect(screen.getByRole('button', { name: 'Add a drop to Squat, set 2' })).toHaveTextContent('Add a drop');
      expect(screen.queryByRole('group', { name: /^Set \d+ stages$/ })).not.toBeInTheDocument();

      // With no lift named the controls keep their plain names.
      await user.clear(screen.getByLabelText('Lift'));
      expect(screen.getByRole('group', { name: 'Set 1 stages' })).toBeInTheDocument();
      await user.type(screen.getByLabelText('Lift'), 'Bench Press');
      expect(screen.getByRole('group', { name: 'Bench Press, set 1 stages' })).toBeInTheDocument();
    });
  });

  describe('bringing the save confirmation into view (#2253)', () => {
    const scrolled: { element: Element; options: unknown }[] = [];
    const original = Element.prototype.scrollIntoView;

    beforeEach(() => {
      scrolled.length = 0;
      Element.prototype.scrollIntoView = function (this: Element, options?: boolean | ScrollIntoViewOptions) {
        scrolled.push({ element: this, options });
      };
    });

    afterEach(() => {
      Element.prototype.scrollIntoView = original;
    });

    it('scrolls the least it can to show the message after each set the form saves', async () => {
      const user = userEvent.setup();
      mockPathname = '/non-cycle/3';
      (createLiftRecord as jest.Mock)
        .mockResolvedValueOnce(set('s2', 2, 235, 3))
        .mockResolvedValueOnce(set('s3', 3, 245, 3));
      renderWorkout(WORKOUT);

      await enterSet(user, '235', '3');
      const saved = await screen.findByText(/^Logged Squat, set 2:/);
      await waitFor(() => expect(scrolled).toHaveLength(1));
      expect(scrolled[0]?.element).toContainElement(saved);
      expect(scrolled[0]?.options).toEqual({ block: 'nearest' });

      await enterSet(user, '245', '3');
      const next = await screen.findByText(/^Logged Squat, set 3:/);
      await waitFor(() => expect(scrolled).toHaveLength(2));
      expect(scrolled[1]?.element).toContainElement(next);
    });

    it('scrolls nowhere when the set fails to save', async () => {
      const user = userEvent.setup();
      (createLiftRecord as jest.Mock).mockRejectedValueOnce(new Error('API 500'));
      renderWorkout(WORKOUT);

      await enterSet(user, '225', '5');
      await screen.findByRole('alert');
      expect(scrolled).toHaveLength(0);
    });
  });

  it('reports a failed save and says so', async () => {
    const user = userEvent.setup();
    const failure = new Error('API 500');
    (createLiftRecord as jest.Mock).mockRejectedValue(failure);
    renderWorkout(WORKOUT);

    await enterSet(user, '225', '5');

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save the set.');
    expect(errorSpy).toHaveBeenCalledWith(
      '[client-mutation] createLiftRecord failed',
      failure,
      expect.objectContaining({ program: 'non-cycle', workoutNum: 3 }),
    );
  });

  it('edits a set', async () => {
    const user = userEvent.setup();
    (updateLiftRecord as jest.Mock).mockResolvedValue(set('s1', 1, 225, 7));
    renderWorkout(WORKOUT);

    await user.click(screen.getByRole('button', { name: 'Edit Squat set 1' }));
    const reps = screen.getAllByLabelText('Reps').at(-1) as HTMLInputElement;
    await user.clear(reps);
    await user.type(reps, '7');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(updateLiftRecord).toHaveBeenCalledWith('non-cycle', 's1', { weight: 225, reps: 7 }, 'mc-non-cycle');
    expect(await screen.findByText(/Squat set 1:/)).toHaveTextContent('225 lbs × 7');
  });

  // Next.js serves Back and Forward from its cache of each page, which only a refresh clears (#1773).
  it('refreshes after a set saves on a workout opened at its number, so Back shows the set', async () => {
    const user = userEvent.setup();
    mockPathname = '/non-cycle/3';
    (createLiftRecord as jest.Mock).mockResolvedValue(set('s2', 2, 235, 3));
    renderWorkout(WORKOUT);

    await enterSet(user, '235', '3');

    expect(await screen.findByText(/Squat set 2:/)).toHaveTextContent('235 lbs × 3');
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('refreshes after an edit saves on a workout opened at its number', async () => {
    const user = userEvent.setup();
    mockPathname = '/non-cycle/3';
    (updateLiftRecord as jest.Mock).mockResolvedValue(set('s1', 1, 225, 7));
    renderWorkout(WORKOUT);

    await user.click(screen.getByRole('button', { name: 'Edit Squat set 1' }));
    const reps = screen.getAllByLabelText('Reps').at(-1) as HTMLInputElement;
    await user.clear(reps);
    await user.type(reps, '7');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText(/Squat set 1:/)).toHaveTextContent('225 lbs × 7');
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("doesn't refresh when a set fails to save on a workout opened at its number", async () => {
    const user = userEvent.setup();
    mockPathname = '/non-cycle/3';
    (createLiftRecord as jest.Mock).mockRejectedValue(new Error('network'));
    renderWorkout(WORKOUT);

    await enterSet(user, '235', '3');

    expect(await screen.findByText('Couldn’t save the set. Please try again.')).toBeInTheDocument();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('deletes the workout once confirmed, and goes to History', async () => {
    const user = userEvent.setup();
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    (deleteNonCycleWorkout as jest.Mock).mockResolvedValue(undefined);
    renderWorkout(WORKOUT);

    await user.click(screen.getByRole('button', { name: 'Delete workout' }));

    expect(deleteNonCycleWorkout).toHaveBeenCalledWith(3, 'mc-non-cycle');
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/history'));
    confirm.mockRestore();
  });

  it('reports a failed delete and stays', async () => {
    const user = userEvent.setup();
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    const failure = new Error('API 500');
    (deleteNonCycleWorkout as jest.Mock).mockRejectedValue(failure);
    renderWorkout(WORKOUT);

    await user.click(screen.getByRole('button', { name: 'Delete workout' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t delete the workout.');
    expect(errorSpy).toHaveBeenCalledWith('[client-mutation] deleteNonCycleWorkout failed', failure, { workoutNum: 3 });
    expect(mockPush).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  // #1996: one set at a time, the workout staying while it has others.
  it('deletes one set once confirmed, keeping the others', async () => {
    const user = userEvent.setup();
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    (deleteLiftRecord as jest.Mock).mockResolvedValue(undefined);
    renderWorkout({ ...WORKOUT, records: [set('s1', 1, 225, 5), set('s2', 2, 225, 4)] });

    await user.click(screen.getByRole('button', { name: 'Edit Squat set 1' }));
    await user.click(screen.getByRole('button', { name: 'Delete Squat set 1' }));

    expect(confirm).toHaveBeenCalledWith('Delete Squat set 1? This can’t be undone.');
    expect(deleteLiftRecord).toHaveBeenCalledWith('non-cycle', 's1', 'mc-non-cycle');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit Squat set 1' })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Edit Squat set 2' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Non-cycle workout 3' })).toBeInTheDocument();
    confirm.mockRestore();
  });

  it('sends nothing when the set delete is cancelled', async () => {
    const user = userEvent.setup();
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    renderWorkout(WORKOUT);

    await user.click(screen.getByRole('button', { name: 'Edit Squat set 1' }));
    await user.click(screen.getByRole('button', { name: 'Delete Squat set 1' }));

    expect(deleteLiftRecord).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    confirm.mockRestore();
  });

  it('goes back to a new workout once its last set is deleted', async () => {
    const user = userEvent.setup();
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    (deleteLiftRecord as jest.Mock).mockResolvedValue(undefined);
    renderWorkout(WORKOUT);

    await user.click(screen.getByRole('button', { name: 'Edit Squat set 1' }));
    await user.click(screen.getByRole('button', { name: 'Delete Squat set 1' }));

    expect(await screen.findByRole('heading', { name: 'New non-cycle workout' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete workout' })).not.toBeInTheDocument();
    confirm.mockRestore();
  });

  it('reports a failed set delete and keeps the set', async () => {
    const user = userEvent.setup();
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    const failure = new Error('API 500');
    (deleteLiftRecord as jest.Mock).mockRejectedValue(failure);
    renderWorkout(WORKOUT);

    await user.click(screen.getByRole('button', { name: 'Edit Squat set 1' }));
    await user.click(screen.getByRole('button', { name: 'Delete Squat set 1' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t delete the set.');
    expect(errorSpy).toHaveBeenCalledWith('[client-mutation] deleteLiftRecord failed', failure, { program: 'non-cycle', id: 's1' });
    expect(screen.getByRole('button', { name: 'Delete Squat set 1' })).toBeEnabled();
    confirm.mockRestore();
  });

  it('shows the phase tag it is given under the title, and none without one (#1564)', () => {
    const { unmount } = render(
      <NonCycleWorkout
        program="5-3-1"
        catalog={[]}
        complexes={[]}
        customLifts={[]}
        demoLinks={[]}
        unit="lbs"
        workout={WORKOUT}
        phaseTag={{
          text: 'Diet maintenance · Training maintenance',
          spoken: 'Diet phase Maintenance, Training phase Maintenance',
        }}
      />,
    );
    const tag = screen.getByTestId('phase-tag');
    expect(within(tag).getByText('Diet maintenance · Training maintenance')).toHaveAttribute('aria-hidden', 'true');
    expect(within(tag).getByText('Diet phase Maintenance, Training phase Maintenance')).toBeInTheDocument();
    unmount();

    renderWorkout(WORKOUT);
    expect(screen.queryByTestId('phase-tag')).not.toBeInTheDocument();
  });

  it('labels a set stored under a catalog or custom lift id by the lift’s name (#1718)', () => {
    renderWorkout(
      {
        ...WORKOUT,
        records: [
          { ...set('r1', 1, 65, 8), lift: 'barbell-row' },
          { ...set('c1', 1, 40, 12), lift: 'custom-lift-7' },
          { ...set('q1', 1, 225, 5), lift: 'Zercher Squat' },
        ],
      },
      'lbs',
      [{ id: 'custom-lift-7', name: 'Banded Pull-Apart' }],
    );

    expect(screen.getByText(/Barbell Row set 1:/)).toHaveTextContent('Barbell Row set 1: 65 lbs × 8');
    expect(screen.getByRole('button', { name: 'Edit Barbell Row set 1' })).toBeInTheDocument();
    expect(screen.getByText(/Banded Pull-Apart set 1:/)).toHaveTextContent('Banded Pull-Apart set 1: 40 lbs × 12');
    expect(screen.getByRole('button', { name: 'Edit Zercher Squat set 1' })).toBeInTheDocument();
    expect(screen.queryByText(/barbell-row|custom-lift-7/)).not.toBeInTheDocument();
  });

  it('fills the Lift field with the last set’s lift by name, not its stored id (#1737)', async () => {
    const { unmount } = renderWorkout({ ...WORKOUT, records: [{ ...set('r1', 1, 65, 8), lift: 'barbell-row' }] });
    expect(screen.getByLabelText('Lift')).toHaveValue('Barbell Row');
    await waitFor(() => expect(fetchNonCycleReference).toHaveBeenCalledWith('5-3-1', 'Barbell Row'));
    unmount();

    renderWorkout({ ...WORKOUT, records: [{ ...set('c1', 1, 40, 12), lift: 'custom-lift-7' }] }, 'lbs', [
      { id: 'custom-lift-7', name: 'Banded Pull-Apart' },
    ]);
    expect(screen.getByLabelText('Lift')).toHaveValue('Banded Pull-Apart');
  });

  it('numbers a set after the lift’s sets stored under its id (#1737)', async () => {
    const user = userEvent.setup();
    (createLiftRecord as jest.Mock).mockResolvedValue({ ...set('r3', 3, 75, 8), lift: 'Barbell Row' });
    renderWorkout({
      ...WORKOUT,
      records: [
        { ...set('r1', 1, 65, 8), lift: 'barbell-row' },
        { ...set('r2', 2, 70, 8), lift: 'barbell-row' },
      ],
    });

    await enterSet(user, '75', '8');

    expect(createLiftRecord).toHaveBeenCalledWith(
      'non-cycle',
      expect.objectContaining({ lift: 'Barbell Row', setNum: 3 }),
      'mc-non-cycle',
    );
  });
});
