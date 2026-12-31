import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LiftingProgramSpecResponse, LiftModificationResponse, LiftRecordResponse } from '@lifting-logbook/types';
import { liftDemoLink } from '@lifting-logbook/view-models';
import WorkoutLogger from './WorkoutLogger';
import type { LiftData, WorkoutLoggerProps } from './types';
import {
  createLiftModification,
  createLiftRecord,
  fetchLiftCatalog,
  fetchLiftModificationsByLift,
  fetchMissingTrainingMaxes,
  upsertLiftOverride,
} from '@/lib/client-api';

// A program row can store its lift under a custom lift's id (#1291) or a catalog id (#1118). The
// logger shows the lift's name and writes the stored `lift`, which the API matches on (#1760).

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
  fetchEquipment: () => Promise.resolve({ equipment: null }),
  fetchBarbellComplexes: jest.fn(),
}));

jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const CUSTOM_ID = 'custom-lift-7';
const CUSTOM_LIFTS = [{ id: CUSTOM_ID, name: 'Landmine Press' }];

function makeLift(lift: string): LiftData {
  return {
    lift,
    isBodyweightComponent: false,
    warmUpSets: [{ totalLoad: 95, reps: 5 }],
    workingSets: [{ setNum: 1, totalLoad: 135, reps: 5, amrap: false }],
  };
}

function makeProps(overrides: Partial<WorkoutLoggerProps> = {}): WorkoutLoggerProps {
  return {
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-12-06',
    lifts: [makeLift('Back Squat')],
    hasBodyweightComponent: false,
    isReadOnly: false,
    initialBodyWeight: null,
    unit: 'lbs',
    ownMaxes: {},
    ...overrides,
  };
}

function modification(lift: string): LiftModificationResponse {
  return { id: 'm-paused', lift, name: 'Paused', description: '', maxMode: 'none', takesAmount: false, defaultAmount: null, createdAt: '2026-11-01T00:00:00.000Z' };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({});
  jest.mocked(fetchMissingTrainingMaxes).mockResolvedValue([]);
  jest.mocked(upsertLiftOverride).mockResolvedValue({ action: 'replace', lift: 'x' });
  window.localStorage.clear();
});

describe.each([
  { stored: CUSTOM_ID, name: 'Landmine Press', kind: "a custom lift's id" },
  { stored: 'barbell-row', name: 'Barbell Row', kind: 'a catalog id' },
])('WorkoutLogger — a program row stored under $kind (#1760)', ({ stored, name }) => {
  it('shows the lift by its name on its card, its day controls and its modifications', async () => {
    jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({ [stored]: [modification(stored)] });
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift(stored)] })} customLifts={CUSTOM_LIFTS} />);

    expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: `Change ${name} today` })).toBeInTheDocument();
    expect(await screen.findByRole('group', { name: `${name} modifications` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Go to ${name}` })).toBeInTheDocument();
    expect(screen.queryByText(stored)).not.toBeInTheDocument();
  });

  it('links a how-to video for it by its name, in a new tab (#2292)', () => {
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift(stored)] })} customLifts={CUSTOM_LIFTS} />);

    const link = screen.getByRole('link', { name: new RegExp(`^How to: ${name}, .* opens in a new tab$`) });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveAccessibleName(liftDemoLink(name).accessibleName);
  });

  it('names it as the next lift and in the overview', async () => {
    const user = userEvent.setup();
    render(
      <WorkoutLogger {...makeProps({ lifts: [makeLift('Back Squat'), makeLift(stored)] })} customLifts={CUSTOM_LIFTS} />,
    );

    expect(within(screen.getByRole('contentinfo')).getByText(name)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Overview/ }));
    const overview = within(screen.getByRole('list'));
    expect(overview.getByText(name)).toBeInTheDocument();
    expect(overview.queryByText(stored)).not.toBeInTheDocument();
  });

  it('names it in the note an own-max modification shows', async () => {
    const user = userEvent.setup();
    const own = { ...modification(stored), id: 'm-wide', name: 'Wide grip', maxMode: 'own' as const };
    jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({ [stored]: [own] });
    const spec = {
      week: 1,
      lift: stored,
      order: 1,
      offset: 0,
      increment: 5,
      sets: 1,
      reps: 5,
      amrap: false,
      warmUpPct: '0.5',
      wtDecrementPct: 0,
      activation: '',
    } satisfies LiftingProgramSpecResponse;
    const lift = { ...makeLift(stored), plan: { spec, liftMax: 135 } };
    render(<WorkoutLogger {...makeProps({ lifts: [lift], ownMaxes: {} })} customLifts={CUSTOM_LIFTS} />);

    await user.click(await screen.findByRole('button', { name: 'Wide grip', pressed: false }));

    expect(screen.getByText(new RegExp(`so this plans from ${name}'s\\.`))).toBeInTheDocument();
  });

  it('names it when removing it fails', async () => {
    const user = userEvent.setup();
    jest.mocked(upsertLiftOverride).mockRejectedValue(new Error('network'));
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift(stored)] })} customLifts={CUSTOM_LIFTS} />);

    await user.click(screen.getByRole('button', { name: 'Remove from today' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(`Failed to remove ${name}. Try again.`);
    expect(upsertLiftOverride).toHaveBeenCalledWith('5-3-1', 1, 1, { action: 'remove', lift: stored }, undefined);
  });

  it('logs its sets, swaps it and adds a modification under the stored lift', async () => {
    const user = userEvent.setup();
    jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({ [stored]: [] });
    jest.mocked(createLiftModification).mockResolvedValue({ ok: true, data: modification(stored) });
    jest.mocked(createLiftRecord).mockResolvedValue({
      id: 'rec-1',
      program: '5-3-1',
      macrocycleNum: 1,
      workoutNum: 1,
      date: '2026-12-06',
      lift: stored,
      setNum: 1,
      weight: 135,
      reps: 5,
      notes: '',
    } satisfies LiftRecordResponse);
    jest.mocked(fetchLiftCatalog).mockResolvedValue(['Front Squat']);
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift(stored)] })} customLifts={CUSTOM_LIFTS} />);

    await user.click(await screen.findByRole('button', { name: 'Add modification' }));
    await user.click(screen.getByLabelText('Modification name'));
    await user.paste('Paused');
    await user.click(screen.getByRole('button', { name: 'Save modification' }));
    expect(createLiftModification).toHaveBeenCalledWith({ lift: stored, name: 'Paused' });

    await user.click(screen.getByRole('button', { name: /^Log set \d+$/ }));
    await waitFor(() =>
      expect(createLiftRecord).toHaveBeenCalledWith('5-3-1', expect.objectContaining({ lift: stored, setNum: 1 }), undefined, expect.any(String)),
    );
    // Its only set opened the overview and finish view (#3393): back to the lift.
    await user.click(await screen.findByRole('button', { name: 'Switch to per-lift view' }));

    await user.click(screen.getByRole('button', { name: 'Swap' }));
    const picker = within(screen.getByRole('region', { name: `Swap ${name}` }));
    await user.click(await picker.findByRole('button', { name: 'Front Squat' }));
    await waitFor(() =>
      expect(upsertLiftOverride).toHaveBeenCalledWith(
        '5-3-1',
        1,
        1,
        { action: 'replace', lift: stored, replacedBy: 'Front Squat' },
        undefined,
        expect.any(String),
      ),
    );
  });
});

describe('WorkoutLogger — the lifter’s own how-to video link (#2293)', () => {
  const OWN = 'https://www.instagram.com/p/squat-form/';

  it('wins over the catalog’s video', () => {
    // Back Squat has a catalog video, so this link is chosen over one.
    expect(liftDemoLink('Back Squat').kind).toBe('curated');
    render(<WorkoutLogger {...makeProps({ lifts: [{ ...makeLift('Back Squat'), demoUrl: OWN }] })} />);

    const link = screen.getByRole('link', { name: /^How to/ });
    expect(link).toHaveAttribute('href', OWN);
    expect(link).toHaveAccessibleName(liftDemoLink('Back Squat', OWN).accessibleName);
  });
});

describe('WorkoutLogger — Change, beside the how-to link (#2293)', () => {
  const change = () => screen.getByRole('link', { name: /^Change the how-to link/ });
  const EDIT = '/macrocycle/1/workout/1/detail/manage-lifts/edit';

  it.each([
    { stored: CUSTOM_ID, name: 'Landmine Press', path: CUSTOM_ID, kind: 'a custom lift' },
    { stored: 'Back Squat', name: 'Back Squat', path: 'Back%20Squat', kind: 'a name of several words' },
  ])('names $kind and opens its settings by the stored lift', ({ stored, name, path }) => {
    render(<WorkoutLogger {...makeProps({ lifts: [makeLift(stored)] })} customLifts={CUSTOM_LIFTS} />);

    expect(change()).toHaveAccessibleName(`Change the how-to link for ${name}`);
    expect(change()).toHaveTextContent(/^Change$/);
    expect(change()).toHaveAttribute('href', `${EDIT}/${path}?from=workout`);
    // Next to the pill, after it.
    expect(screen.getByRole('link', { name: /^How to/ }).nextElementSibling).toBe(change());
  });

  it('names the lift swapped in, not the one it replaced', () => {
    render(<WorkoutLogger {...makeProps({ lifts: [{ ...makeLift('Front Squat'), replaces: 'Back Squat' }] })} />);
    expect(change()).toHaveAttribute('href', `${EDIT}/Front%20Squat?from=workout`);
  });

  // The lift's settings page answers 404 for a lift the workout doesn't plan.
  it('is not shown on focus work, whose How to link stays', () => {
    const lift = { ...makeLift('Lateral Raise'), focus: { area: 'Shoulders' as const, summary: '3 sets' } };
    render(<WorkoutLogger {...makeProps({ lifts: [lift] })} />);

    expect(screen.getByRole('link', { name: /^How to/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Change the how-to link/ })).not.toBeInTheDocument();
  });

  it('is on each lift of a superset', () => {
    const group = 'A';
    const lifts = ['Bench Press', 'Barbell Row'].map((lift) => ({ ...makeLift(lift), group }));
    render(<WorkoutLogger {...makeProps({ lifts })} />);

    expect(screen.getAllByRole('link', { name: /^Change the how-to link/ }).map((a) => a.getAttribute('href'))).toEqual([
      `${EDIT}/Bench%20Press?from=workout`,
      `${EDIT}/Barbell%20Row?from=workout`,
    ]);
  });

  it('opens on the lift whose link was changed, and on the first for one the workout lacks', () => {
    const lifts = [makeLift('Back Squat'), makeLift('Deadlift')];
    const { unmount } = render(<WorkoutLogger {...makeProps({ lifts, openLift: 'Deadlift' })} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Deadlift' })).toBeInTheDocument();
    unmount();

    render(<WorkoutLogger {...makeProps({ lifts, openLift: 'Zercher Carry' })} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Back Squat' })).toBeInTheDocument();
  });
});

// spec: requirement-275
// A reload opens on the lift that was shown (#3013): the address keeps it as `?lift=`, which the
// page opens on, without adding a history entry.
describe('the lift a reload opens on', () => {
  const lifts = [makeLift('Back Squat'), makeLift('Deadlift')];
  const reloadedLift = () => new URLSearchParams(window.location.search).get('lift') ?? undefined;
  // Next's router keeps its own history state (`__NA` and its tree); start with some, as in the app.
  beforeEach(() => window.history.replaceState({ __NA: true }, '', '/macrocycle/1/workout/1'));

  it('keeps Next’s history state when a move writes the lift into the address', async () => {
    const user = userEvent.setup();
    const replace = jest.spyOn(window.history, 'replaceState');
    render(<WorkoutLogger {...makeProps({ lifts })} />);
    await user.click(screen.getByRole('button', { name: 'Next: Deadlift' }));
    expect(reloadedLift()).toBe('Deadlift');
    expect(replace).toHaveBeenCalled();
    for (const [state] of replace.mock.calls) expect(state).toEqual({ __NA: true });
    replace.mockRestore();
  });

  it('opens on the lift shown before the reload', async () => {
    const user = userEvent.setup();
    const length = window.history.length;
    const { unmount } = render(<WorkoutLogger {...makeProps({ lifts })} />);
    await user.click(screen.getByRole('button', { name: 'Next: Deadlift' }));
    expect(window.location.pathname).toBe('/macrocycle/1/workout/1');
    expect(window.history.length).toBe(length);
    unmount();

    render(<WorkoutLogger {...makeProps({ lifts, ...(reloadedLift() && { openLift: reloadedLift() }) })} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Deadlift' })).toBeInTheDocument();
  });

  it('opens on the address’s lift when Back brings back a page rendered for the address before it', () => {
    // Next's router reuses the server render it cached for the address the page was opened at,
    // which had no `?lift=`, so the prop is stale and the address is current.
    window.history.replaceState(null, '', '/macrocycle/1/workout/1?lift=Deadlift');
    render(<WorkoutLogger {...makeProps({ lifts, openLift: 'Back Squat' })} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Deadlift' })).toBeInTheDocument();
  });

  // After Back, Next's router holds the address with `?lift=` but the page rendered without it, and
  // the next refresh would remount the logger. `null` state is how the router is told an address.
  it('gives Next’s router the address its page was rendered for after Back, then puts the lift back', async () => {
    window.history.replaceState(null, '', '/macrocycle/1/workout/1?lift=Deadlift');
    const writes = jest.spyOn(window.history, 'replaceState');
    const { rerender } = render(<WorkoutLogger {...makeProps({ lifts, openLift: 'Back Squat' })} />);

    expect(writes).toHaveBeenCalledWith(null, '', expect.objectContaining({ search: '?lift=Back+Squat' }));
    await waitFor(() => expect(reloadedLift()).toBe('Deadlift'));
    // Next writes the router's address, and the lift goes back after it.
    window.history.replaceState(window.history.state, '', '/macrocycle/1/workout/1?lift=Back+Squat');
    rerender(<WorkoutLogger {...makeProps({ lifts: [...lifts], openLift: 'Back Squat' })} />);
    expect(reloadedLift()).toBe('Deadlift');
    writes.mockRestore();
  });

  it('gives the router the address without a lift when the page was rendered without one', () => {
    window.history.replaceState(null, '', '/macrocycle/1/workout/1?lift=Deadlift');
    const writes = jest.spyOn(window.history, 'replaceState');
    render(<WorkoutLogger {...makeProps({ lifts })} />);
    expect(writes).toHaveBeenCalledWith(null, '', expect.objectContaining({ search: '' }));
    writes.mockRestore();
  });

  it('leaves the router alone when the page was rendered for the address, or on a first visit', () => {
    window.history.replaceState(null, '', '/macrocycle/1/workout/1?lift=Deadlift');
    const writes = jest.spyOn(window.history, 'replaceState');
    const { unmount } = render(<WorkoutLogger {...makeProps({ lifts, openLift: 'Deadlift' })} />);
    unmount();
    window.history.replaceState(window.history.state, '', '/macrocycle/1/workout/1');
    writes.mockClear();
    render(<WorkoutLogger {...makeProps({ lifts })} />);
    expect(writes).not.toHaveBeenCalled();
    writes.mockRestore();
  });

  it('gives the router its page’s address when the page comes back from the browser’s page cache', async () => {
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps({ lifts })} />);
    await user.click(screen.getByRole('button', { name: 'Next: Deadlift' }));
    const writes = jest.spyOn(window.history, 'replaceState');
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    // A task later, so Next's own `pageshow` handler, which restores the router, has run first.
    expect(writes).not.toHaveBeenCalledWith(null, '', expect.anything());
    await waitFor(() => expect(writes).toHaveBeenCalledWith(null, '', expect.objectContaining({ search: '' })));
    await waitFor(() => expect(reloadedLift()).toBe('Deadlift'));
    writes.mockRestore();
  });

  // A logged set refreshes the page, and Next writes its own address back, without `?lift=`.
  it('puts the lift back when a refresh writes the address without it', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<WorkoutLogger {...makeProps({ lifts })} />);
    await user.click(screen.getByRole('button', { name: 'Next: Deadlift' }));
    expect(reloadedLift()).toBe('Deadlift');

    window.history.replaceState(window.history.state, '', '/macrocycle/1/workout/1');
    rerender(<WorkoutLogger {...makeProps({ lifts: [...lifts] })} />);
    expect(reloadedLift()).toBe('Deadlift');
  });

  it('keeps the lift that takes a removed lift’s place', async () => {
    const three = [makeLift('Back Squat'), makeLift('Deadlift'), makeLift('Bench Press')];
    const user = userEvent.setup();
    const { rerender } = render(<WorkoutLogger {...makeProps({ lifts: three })} />);
    await user.click(screen.getByRole('button', { name: 'Next: Deadlift' }));
    expect(reloadedLift()).toBe('Deadlift');

    // The page's data comes back without Deadlift, and Bench Press is shown in its place.
    rerender(<WorkoutLogger {...makeProps({ lifts: [three[0]!, three[2]!] })} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Bench Press' })).toBeInTheDocument();
    expect(reloadedLift()).toBe('Bench Press');
  });

  it('ignores a repeated lift in the address, as the server does', () => {
    window.history.replaceState(null, '', '/macrocycle/1/workout/1?lift=Deadlift&lift=Back+Squat');
    render(<WorkoutLogger {...makeProps({ lifts })} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Back Squat' })).toBeInTheDocument();
  });

  it('opens a first visit on the first lift, and leaves its address alone', () => {
    render(<WorkoutLogger {...makeProps({ lifts })} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Back Squat' })).toBeInTheDocument();
    expect(window.location.search).toBe('');
  });

  it('opens on a superset shown before the reload, by its first lift', async () => {
    const grouped = [makeLift('Back Squat'), { ...makeLift('Bench Press'), group: 'A' }, { ...makeLift('Row'), group: 'A' }];
    const user = userEvent.setup();
    const { unmount } = render(<WorkoutLogger {...makeProps({ lifts: grouped })} />);
    await user.click(screen.getByRole('button', { name: /^Next: Superset A/ }));
    expect(reloadedLift()).toBe('Bench Press');
    unmount();

    render(<WorkoutLogger {...makeProps({ lifts: grouped, ...(reloadedLift() && { openLift: reloadedLift() }) })} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Superset A' })).toBeInTheDocument();
  });

  it('keeps the address’s other parameters', async () => {
    window.history.replaceState(null, '', '/macrocycle/1/workout/1?tab=log');
    const user = userEvent.setup();
    render(<WorkoutLogger {...makeProps({ lifts })} />);
    await user.click(screen.getByRole('button', { name: 'Next: Deadlift' }));
    expect(new URLSearchParams(window.location.search).get('tab')).toBe('log');
    expect(reloadedLift()).toBe('Deadlift');
  });
});

// A set says which slot its page showed the lift swapped into, so the workout's first set keeps a
// standing swap taken away since the page loaded (#2533).
describe('the slot a set is logged in', () => {
  const record = (lift: string): LiftRecordResponse => ({
    id: 'rec-1',
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-12-06',
    lift,
    setNum: 1,
    weight: 135,
    reps: 5,
    notes: '',
  });

  it.each([
    ['a swapped-in lift sends the slot it took', { replaces: 'Back Squat' }],
    ["a lift in a second occurrence's slot sends that occurrence", { replaces: 'Back Squat', replacesOccurrence: 1 }],
  ])('%s', async (_name, swap) => {
    const user = userEvent.setup();
    jest.mocked(createLiftRecord).mockResolvedValue(record('Goblet Squat'));
    render(<WorkoutLogger {...makeProps({ lifts: [{ ...makeLift('Goblet Squat'), ...swap }] })} />);

    await user.click(await screen.findByRole('button', { name: /^Log set 1/ }));
    await waitFor(() =>
      expect(createLiftRecord).toHaveBeenCalledWith(
        '5-3-1',
        expect.objectContaining({ lift: 'Goblet Squat', setNum: 1, ...swap }),
        undefined,
        expect.any(String),
      ),
    );
  });

  it('a lift in its own slot sends none', async () => {
    const user = userEvent.setup();
    jest.mocked(createLiftRecord).mockResolvedValue(record('Back Squat'));
    render(<WorkoutLogger {...makeProps()} />);

    await user.click(await screen.findByRole('button', { name: /^Log set 1/ }));
    await waitFor(() => expect(createLiftRecord).toHaveBeenCalled());
    const request = jest.mocked(createLiftRecord).mock.calls[0]?.[1];
    expect(request).not.toHaveProperty('replaces');
    expect(request).not.toHaveProperty('replacesOccurrence');
  });
});
