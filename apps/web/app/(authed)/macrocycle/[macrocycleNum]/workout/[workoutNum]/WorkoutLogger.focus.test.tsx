import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@lifting-logbook/api-client';
import type { LiftRecordResponse } from '@lifting-logbook/types';
import { createLiftRecord, deleteLiftRecord, fetchLiftModificationsByLift, updateLiftRecord } from '@/lib/client-api';
import type { WorkingSetData, WorkoutLoggerProps } from './types';
import WorkoutLogger from './WorkoutLogger';

// Where keyboard focus goes once the button that had it is gone (#2483).

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock('@/lib/client-api', () => ({
  endWorkout: jest.fn(() => Promise.resolve()),
  createLiftRecord: jest.fn(),
  updateLiftRecord: jest.fn(),
  deleteLiftRecord: jest.fn(),
  fetchLiftModifications: jest.fn(),
  fetchLiftModificationsByLift: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const record = (setNum: number, reps = 5): LiftRecordResponse => ({
  id: `rec-${setNum}`,
  program: '5-3-1',
  macrocycleNum: 1,
  workoutNum: 1,
  date: '2026-07-08',
  lift: 'Back Squat',
  setNum,
  weight: 225,
  reps,
  notes: '',
});

const planned = (setNum: number): WorkingSetData => ({ setNum, totalLoad: 225, reps: 5, amrap: false });
const logged = (setNum: number): WorkingSetData => ({
  ...planned(setNum),
  existing: { id: `rec-${setNum}`, weight: 225, reps: 5, notes: '' },
});

const props = (workingSets: WorkingSetData[]): WorkoutLoggerProps => ({
  program: '5-3-1',
  macrocycleNum: 1,
  workoutNum: 1,
  date: '2026-07-08',
  lifts: [{ lift: 'Back Squat', isBodyweightComponent: false, warmUpSets: [], workingSets }],
  hasBodyweightComponent: false,
  isReadOnly: false,
  initialBodyWeight: null,
  unit: 'lbs',
  ownMaxes: {},
  modifications: { 'Back Squat': [] },
});

/** Presses a button as a keyboard user does: focus on it, then Enter. */
async function press(name: string) {
  const button = screen.getByRole('button', { name });
  act(() => button.focus());
  await userEvent.keyboard('{Enter}');
}

let confirmSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({});
  window.localStorage.clear();
  confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => confirmSpy.mockRestore());

describe('WorkoutLogger — keyboard focus after a set’s button is pressed (#2483)', () => {
  it('goes to the logged set’s Edit button after Log, which opens no on-screen keyboard', async () => {
    jest.mocked(createLiftRecord).mockResolvedValue(record(1));
    render(<WorkoutLogger {...props([planned(1), planned(2)])} />);

    await press('Log set 1');

    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit set 1' })).toHaveFocus());
  });

  it('goes to the weight after Edit, and back to Edit after Cancel and after Save', async () => {
    jest.mocked(updateLiftRecord).mockResolvedValue(record(1, 6));
    render(<WorkoutLogger {...props([logged(1), planned(2)])} />);

    await press('Edit set 1');
    expect(screen.getByRole('spinbutton', { name: 'Set 1 weight in lbs' })).toHaveFocus();
    await press('Cancel editing set 1');
    expect(screen.getByRole('button', { name: 'Edit set 1' })).toHaveFocus();

    await press('Edit set 1');
    await press('Save set 1');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit set 1' })).toHaveFocus());
    expect(updateLiftRecord).toHaveBeenCalledTimes(1);
  });

  it('goes to the set’s Log button after Delete', async () => {
    jest.mocked(deleteLiftRecord).mockResolvedValue(undefined);
    render(<WorkoutLogger {...props([logged(1), planned(2)])} />);

    await press('Edit set 1');
    await press('Delete set 1');

    await waitFor(() => expect(screen.getByRole('button', { name: 'Log set 1' })).toHaveFocus());
  });

  it('goes to the lift’s heading when a deleted extra set leaves the list', async () => {
    jest.mocked(deleteLiftRecord).mockResolvedValue(undefined);
    const { rerender } = render(<WorkoutLogger {...props([planned(1), logged(2)])} />);
    await press('Edit set 2');
    await press('Delete set 2');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Log set 2' })).toHaveFocus());

    // The refresh, whose plan has no second set.
    rerender(<WorkoutLogger {...props([planned(1)])} />);

    expect(screen.queryByRole('button', { name: 'Log set 2' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Back Squat' })).toHaveFocus();
  });

  it('goes to Undo after Skip, and back to Skip after Undo', async () => {
    render(<WorkoutLogger {...props([planned(1), planned(2)])} />);

    await press('Skip set 2 today');
    expect(screen.getByRole('button', { name: 'Undo skipping set 2' })).toHaveFocus();
    await press('Undo skipping set 2');
    expect(screen.getByRole('button', { name: 'Skip set 2 today' })).toHaveFocus();
  });

  it.each([
    ['Log set 1', createLiftRecord],
    ['Save set 2', updateLiftRecord],
    ['Delete set 2', deleteLiftRecord],
  ])('returns to %s when its write fails', async (name, write) => {
    let fail: (err: Error) => void = () => undefined;
    (write as jest.Mock).mockReturnValue(new Promise((_, reject) => (fail = reject)));
    render(<WorkoutLogger {...props([planned(1), logged(2)])} />);
    if (name !== 'Log set 1') await press('Edit set 2');
    await press(name);
    // A browser drops focus from the button once it is disabled; jsdom leaves it there, and won't
    // blur a disabled button, so focus goes to the body by way of another control.
    const other = screen.getByRole('button', { name: /^Overview/ });
    act(() => {
      other.focus();
      other.blur();
    });
    expect(document.body).toHaveFocus();

    // A refusal: a Log that fails for want of a connection is kept to send later instead (#2878).
    await act(async () => fail(new ApiClientError('Bad request', 400)));

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name })).toHaveFocus();
  });

  it('leaves a form opened on another set open, and focus in it, when an earlier save ends', async () => {
    let save: (r: LiftRecordResponse) => void = () => undefined;
    jest.mocked(createLiftRecord).mockReturnValue(new Promise((resolve) => (save = resolve)));
    render(<WorkoutLogger {...props([logged(1), planned(2)])} />);
    await press('Log set 2');
    await press('Edit set 1');

    await act(async () => save(record(2)));

    expect(screen.getByRole('button', { name: 'Edit set 2' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Set 1 weight in lbs' })).toHaveFocus();
  });

  it('goes to the next lift’s heading after Next, also when that lift is the last', async () => {
    const lift = (name: string) => ({ lift: name, isBodyweightComponent: false, warmUpSets: [], workingSets: [planned(1)] });
    render(<WorkoutLogger {...props([])} lifts={['Squat', 'Bench Press', 'Deadlift'].map(lift)} />);

    await press('Skip set 1 today');
    expect(screen.getByText('Skipped Squat, set 1, for today.')).toBeInTheDocument();

    await press('Next: Bench Press');
    expect(screen.queryByText('Skipped Squat, set 1, for today.')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Bench Press' })).toHaveFocus();

    await press('Next: Deadlift');
    expect(screen.getByRole('heading', { name: 'Deadlift' })).toHaveFocus();
  });

  it('goes to the previous lift’s heading after Previous, clearing the status line (#2880)', async () => {
    const lift = (name: string) => ({ lift: name, isBodyweightComponent: false, warmUpSets: [], workingSets: [planned(1)] });
    render(<WorkoutLogger {...props([])} lifts={['Squat', 'Bench Press', 'Deadlift'].map(lift)} />);

    await press('Next: Bench Press');
    await press('Next: Deadlift');
    await press('Skip set 1 today');
    expect(screen.getByText('Skipped Deadlift, set 1, for today.')).toBeInTheDocument();

    await press('Previous: Bench Press');
    expect(screen.queryByText('Skipped Deadlift, set 1, for today.')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Bench Press' })).toHaveFocus();

    await press('Previous: Squat');
    expect(screen.getByRole('heading', { name: 'Squat' })).toHaveFocus();
  });

  it('goes into the overview, back to its button, and to the lift chosen there (#2512)', async () => {
    const lift = (name: string) => ({ lift: name, isBodyweightComponent: false, warmUpSets: [], workingSets: [planned(1)] });
    render(<WorkoutLogger {...props([])} lifts={['Squat', 'Bench Press'].map(lift)} />);
    expect(document.body).toHaveFocus();

    await press('Overview');
    expect(screen.getByRole('button', { name: 'Switch to per-lift view' })).toHaveFocus();
    await press('Switch to per-lift view');
    expect(screen.getByRole('button', { name: 'Overview' })).toHaveFocus();

    await press('Overview');
    const goTo = screen.getAllByRole('button', { name: 'Go to' })[1] as HTMLElement;
    act(() => goTo.focus());
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('heading', { name: 'Bench Press' })).toHaveFocus();
  });

  it('opens Edit as the set was logged after a cancelled edit, with no old error (#2516)', async () => {
    render(<WorkoutLogger {...props([logged(1)])} />);
    const reps = () => screen.getByRole('spinbutton', { name: 'Set 1 reps' });
    await press('Edit set 1');
    await userEvent.type(screen.getByRole('textbox', { name: 'Set 1 notes (optional)' }), 'slow');
    await userEvent.clear(reps());
    await press('Save set 1');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await press('Cancel editing set 1');

    await press('Edit set 1');
    expect(reps()).toHaveValue(5);
    expect(screen.getByRole('textbox', { name: 'Set 1 notes (optional)' })).toHaveValue('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // A saved edit opens with what was saved.
    jest.mocked(updateLiftRecord).mockResolvedValue(record(1, 6));
    await userEvent.clear(reps());
    await userEvent.type(reps(), '6');
    await press('Save set 1');
    await press('Edit set 1');
    expect(reps()).toHaveValue(6);
  });

  describe('Escape in a logged set’s edit form (#2510)', () => {
    it('closes it as Cancel does when nothing was changed', async () => {
      render(<WorkoutLogger {...props([logged(1)])} />);
      await press('Edit set 1');

      await userEvent.keyboard('{Escape}');

      expect(screen.getByRole('button', { name: 'Edit set 1' })).toHaveFocus();
      expect(updateLiftRecord).not.toHaveBeenCalled();
    });

    it('goes to Cancel, keeping what was typed, when something was changed', async () => {
      render(<WorkoutLogger {...props([logged(1)])} />);
      await press('Edit set 1');
      const reps = screen.getByRole('spinbutton', { name: 'Set 1 reps' });
      await userEvent.clear(reps);
      await userEvent.type(reps, '8');

      await userEvent.keyboard('{Escape}{Escape}');

      expect(screen.getByRole('button', { name: 'Cancel editing set 1' })).toHaveFocus();
      expect(reps).toHaveValue(8);

      // Opened again, the form is as the set was logged, so Escape closes it.
      await userEvent.keyboard('{Enter}');
      await press('Edit set 1');
      expect(screen.getByRole('spinbutton', { name: 'Set 1 reps' })).toHaveValue(5);
      await userEvent.keyboard('{Escape}');
      expect(screen.getByRole('button', { name: 'Edit set 1' })).toHaveFocus();
    });

    it('closes only the AMRAP explanation from its badge', async () => {
      const set = { ...logged(1), amrap: true };
      render(<WorkoutLogger {...props([set])} />);
      await press('Edit set 1');
      await press('AMRAP, as many reps as possible, set 1');

      await userEvent.keyboard('{Escape}');

      expect(screen.getByRole('button', { name: /^AMRAP/ })).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByRole('button', { name: 'Cancel editing set 1' })).toBeInTheDocument();
    });

    it('closes an open AMRAP explanation first from any field', async () => {
      render(<WorkoutLogger {...props([{ ...logged(1), amrap: true }])} />);
      await press('Edit set 1');
      await press('AMRAP, as many reps as possible, set 1');
      act(() => screen.getByRole('spinbutton', { name: 'Set 1 reps' }).focus());

      await userEvent.keyboard('{Escape}');
      expect(screen.getByRole('button', { name: /^AMRAP/ })).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByRole('spinbutton', { name: 'Set 1 reps' })).toHaveFocus();

      await userEvent.keyboard('{Escape}');
      expect(screen.getByRole('button', { name: 'Edit set 1' })).toHaveFocus();
    });

    it('does nothing in the form of a set not logged yet', async () => {
      render(<WorkoutLogger {...props([planned(1)])} />);
      const weight = screen.getByRole('spinbutton', { name: 'Set 1 weight in lbs' });
      act(() => weight.focus());
      await userEvent.keyboard('{Escape}');
      expect(weight).toHaveFocus();
    });
  });

  it('says a set was skipped, and brought back', async () => {
    render(<WorkoutLogger {...props([planned(1), planned(2)])} />);

    await press('Skip set 2 today');
    expect(screen.getByText('Skipped Back Squat, set 2, for today.').closest('[aria-live]')).not.toBeNull();

    await press('Undo skipping set 2');
    expect(screen.getByText('Brought back Back Squat, set 2.').closest('[aria-live]')).not.toBeNull();
  });

  it('goes to the lift’s heading when the delete ends its group', async () => {
    jest.mocked(deleteLiftRecord).mockResolvedValue(undefined);
    const grouped = (lift: string) => ({
      lift,
      isBodyweightComponent: false,
      warmUpSets: [],
      workingSets: [{ ...planned(1), existing: { id: `rec-${lift}`, weight: 225, reps: 5, notes: '', setGroup: 'A' } }, planned(2)],
    });
    render(
      <WorkoutLogger
        {...props([])}
        lifts={[grouped('Bench Press'), grouped('Barbell Row')]}
        modifications={{ 'Bench Press': [], 'Barbell Row': [] }}
      />,
    );

    await press('Edit Barbell Row set 1');
    await press('Delete Barbell Row set 1');

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Barbell Row' })).toHaveFocus());
    expect(screen.queryByRole('heading', { name: 'Superset A' })).not.toBeInTheDocument();
  });

  it('stays with a lifter who went on to the next set while the first was saving', async () => {
    let save: (r: LiftRecordResponse) => void = () => undefined;
    jest.mocked(createLiftRecord).mockReturnValue(new Promise((resolve) => (save = resolve)));
    render(<WorkoutLogger {...props([planned(1), planned(2)])} />);
    await press('Log set 1');
    const next = screen.getByRole('spinbutton', { name: 'Set 2 reps' });
    await userEvent.click(next);

    await act(async () => save(record(1)));

    expect(screen.getByRole('button', { name: 'Edit set 1' })).toBeInTheDocument();
    expect(next).toHaveFocus();
  });
});

describe('WorkoutLogger — a saved edit is confirmed at its set (#2485)', () => {
  const row = (setNum: number) => screen.getByRole('button', { name: `Edit set ${setNum}` }).closest('li') as HTMLElement;

  it('marks the set just saved until the lifter does something else, and a screen reader hears it once', async () => {
    jest.mocked(updateLiftRecord).mockResolvedValue(record(1, 6));
    render(<WorkoutLogger {...props([logged(1), logged(2)])} />);

    await press('Edit set 1');
    await press('Save set 1');

    await waitFor(() => expect(within(row(1)).getByText('Saved')).toBeVisible());
    expect(within(row(2)).queryByText('Saved')).not.toBeInTheDocument();
    // The status line says it; the mark on the row is for the eye.
    expect(screen.getAllByText(/^Saved/).filter((el) => !el.closest('[aria-hidden="true"]'))).toHaveLength(1);

    await press('Edit set 2');
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  });

  it('marks nothing when the edit is cancelled', async () => {
    render(<WorkoutLogger {...props([logged(1), planned(2)])} />);

    await press('Edit set 1');
    await press('Cancel editing set 1');

    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  });
});

describe('WorkoutLogger — the bar at the bottom names the lift shown (#2504)', () => {
  const bar = () => within(screen.getByRole('contentinfo'));

  it('names each lift, and says what is next or that it is the last', async () => {
    const base = props([planned(1)]);
    const lifts = ['Back Squat', 'Deadlift'].map((lift) => ({ ...base.lifts[0], lift }) as (typeof base.lifts)[number]);
    render(<WorkoutLogger {...base} lifts={lifts} />);

    expect(bar().getByText('Back Squat')).toBeVisible();
    expect(bar().getByText(/^Next:/)).toHaveTextContent('Next: Deadlift');
    await press('Next: Deadlift');
    expect(bar().getByText('Deadlift')).toBeVisible();
    expect(bar().getByText('Last lift')).toBeVisible();
  });
});
