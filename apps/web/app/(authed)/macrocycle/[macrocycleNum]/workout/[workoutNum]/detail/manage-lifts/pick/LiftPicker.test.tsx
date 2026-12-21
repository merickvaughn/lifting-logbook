import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LiftOverrideResponse } from '@lifting-logbook/types';
import { PICKER_LIFT_NAMES } from '@lifting-logbook/core';
import LiftPicker from './LiftPicker';
import { ApiClientError } from '@lifting-logbook/api-client';
import { upsertLiftOverride } from '@/lib/client-api';
import { browserNavigation } from '@/lib/macrocycleUrl';

// Before #783 this picker had no catch at all, so a failed write became a silent unhandled
// rejection: no log, no message, the user just stranded on the picker. These lock the fix.
const mockPush = jest.fn();
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));

jest.mock('@/lib/client-api', () => ({
  upsertLiftOverride: jest.fn(),
}));

const mockUpsert = upsertLiftOverride as jest.MockedFunction<typeof upsertLiftOverride>;

function renderPicker() {
  return render(
    <LiftPicker
      program="5-3-1"
      macrocycleNum={1}
      workoutNum={2}
      action="add"
      catalog={['Back Squat', 'Bench Press']}
      backHref="/back"
    />,
  );
}

describe('LiftPicker — mutation failure logging (#783)', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  it('logs the error and re-enables the control instead of leaving an unhandled rejection', async () => {
    const user = userEvent.setup();
    const failure = new Error('API 500 Internal Server Error for /lift-overrides');
    mockUpsert.mockRejectedValue(failure);

    renderPicker();
    await user.click(screen.getByRole('button', { name: 'Back Squat' }));

    await waitFor(() =>
      expect(errorSpy).toHaveBeenCalledWith(
        '[client-mutation] upsertLiftOverride failed',
        failure,
        expect.objectContaining({ action: 'add', lift: 'Back Squat' }),
      ),
    );
    // The failure path must not navigate away, and the button re-enables for a retry.
    expect(mockPush).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Back Squat' })).toBeEnabled(),
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to save Back Squat. Please try again.');
  });

  it("shows the API's message while an import holds the lock (#1198)", async () => {
    const user = userEvent.setup();
    const msg = 'An import is changing your macrocycles. Try again in a moment.';
    mockUpsert.mockRejectedValue(new ApiClientError(msg, 409, 'import-in-progress'));

    renderPicker();
    await user.click(screen.getByRole('button', { name: 'Back Squat' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(msg));
  });

  it('reloads at the new number instead of showing an error when the macrocycle moved (#1198)', async () => {
    const user = userEvent.setup();
    const assign = jest.spyOn(browserNavigation, 'assign').mockImplementation(() => {});
    window.history.pushState({}, '', '/macrocycle/1/workout/2/detail/manage-lifts/pick?action=add');
    mockUpsert.mockRejectedValue(new ApiClientError('moved', 409, 'macrocycle-moved', { macrocycleNum: 2 }));

    renderPicker();
    await user.click(screen.getByRole('button', { name: 'Back Squat' }));

    await waitFor(() => expect(assign).toHaveBeenCalledWith('/macrocycle/2/workout/2/detail/manage-lifts/pick?action=add'));
    expect(screen.queryByRole('alert')).toBeNull();
    assign.mockRestore();
  });

  it('navigates back on success without logging an error', async () => {
    const user = userEvent.setup();
    mockUpsert.mockResolvedValue({} as unknown as LiftOverrideResponse);

    renderPicker();
    await user.click(screen.getByRole('button', { name: 'Bench Press' }));

    // With the lift named, so Manage Lifts says it was added (#2555).
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/back?added=Bench%20Press'));
    expect(errorSpy).not.toHaveBeenCalled();
  });
});

describe('LiftPicker — naming the lift on the way back (#2555)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('names a swapped-in lift as swapped', async () => {
    const user = userEvent.setup();
    mockUpsert.mockResolvedValue({} as unknown as LiftOverrideResponse);
    render(
      <LiftPicker
        program="5-3-1"
        macrocycleNum={1}
        workoutNum={2}
        action="replace"
        replacing="Back Squat"
        catalog={['Back Squat', 'Bench Press']}
        backHref="/macrocycle/1/workout/2/detail/manage-lifts"
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Bench Press' }));

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith('/macrocycle/1/workout/2/detail/manage-lifts?swapped=Bench%20Press'),
    );
  });
});

describe('LiftPicker — swapping one occurrence of a lift the day lists twice (#1637)', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([
    [1, { action: 'replace', lift: 'Back Squat', replacedBy: 'Bench Press', occurrence: 1 }],
    [undefined, { action: 'replace', lift: 'Back Squat', replacedBy: 'Bench Press' }],
  ])('sends occurrence %p with the swap', async (replacingOccurrence, body) => {
    const user = userEvent.setup();
    mockUpsert.mockResolvedValue({} as unknown as LiftOverrideResponse);
    render(
      <LiftPicker
        program="5-3-1"
        macrocycleNum={1}
        workoutNum={2}
        action="replace"
        replacing="Back Squat"
        replacingOccurrence={replacingOccurrence}
        catalog={['Back Squat', 'Bench Press']}
        backHref="/back"
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Bench Press' }));

    await waitFor(() => expect(mockUpsert).toHaveBeenCalledWith('5-3-1', 1, 2, body, undefined, expect.any(String)));
  });
});

describe('LiftPicker — idempotency keys for a retried save (#1662)', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    sessionStorage.clear();
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  /** The logger's picker, which stays open after a save. */
  const renderStaying = (macrocycle: { macrocycleNum?: number; macrocycleId?: string } = {}) =>
    render(
      <LiftPicker
        program="5-3-1"
        macrocycleNum={macrocycle.macrocycleNum ?? 1}
        macrocycleId={macrocycle.macrocycleId}
        workoutNum={2}
        action="add"
        catalog={['Back Squat', 'Bench Press']}
        onSaved={() => {}}
      />,
    );
  const keys = () => mockUpsert.mock.calls.map((call) => call[5]);

  it('sends a retry after a failed save with the same key', async () => {
    const user = userEvent.setup();
    // The first save's response is lost; the retry succeeds.
    mockUpsert.mockRejectedValueOnce(new Error('network')).mockResolvedValue({} as unknown as LiftOverrideResponse);
    renderStaying();

    await user.click(screen.getByRole('button', { name: 'Back Squat' }));
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: 'Back Squat' }));

    await waitFor(() => expect(keys()).toHaveLength(2));
    expect(keys()[0]).toEqual(expect.any(String));
    expect(keys()[1]).toBe(keys()[0]);
  });

  it('sends the same key for a retry from a picker closed and opened again', async () => {
    const user = userEvent.setup();
    mockUpsert.mockRejectedValueOnce(new Error('network')).mockResolvedValue({} as unknown as LiftOverrideResponse);
    const first = renderStaying();

    await user.click(screen.getByRole('button', { name: 'Back Squat' }));
    await screen.findByRole('alert');
    first.unmount();
    renderStaying();
    await user.click(screen.getByRole('button', { name: 'Back Squat' }));

    await waitFor(() => expect(keys()).toHaveLength(2));
    expect(keys()[1]).toBe(keys()[0]);
  });

  it("sends the same key for a retry from the page at the macrocycle's new number", async () => {
    const user = userEvent.setup();
    mockUpsert.mockRejectedValueOnce(new Error('network')).mockResolvedValue({} as unknown as LiftOverrideResponse);
    const first = renderStaying({ macrocycleNum: 2, macrocycleId: 'mc-a' });

    await user.click(screen.getByRole('button', { name: 'Back Squat' }));
    await screen.findByRole('alert');
    // An earlier macrocycle was deleted, so the page reloads at this macrocycle's new number.
    first.unmount();
    renderStaying({ macrocycleNum: 1, macrocycleId: 'mc-a' });
    await user.click(screen.getByRole('button', { name: 'Back Squat' }));

    await waitFor(() => expect(keys()).toHaveLength(2));
    expect(keys()[1]).toBe(keys()[0]);
  });

  it('sends a new key for the same lift added again after a save that succeeded', async () => {
    const user = userEvent.setup();
    mockUpsert.mockResolvedValue({} as unknown as LiftOverrideResponse);
    renderStaying();

    await user.click(screen.getByRole('button', { name: 'Back Squat' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Back Squat' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Back Squat' }));

    await waitFor(() => expect(keys()).toHaveLength(2));
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it('sends a different key for a different lift picked after a failed save', async () => {
    const user = userEvent.setup();
    mockUpsert.mockRejectedValueOnce(new Error('network')).mockResolvedValue({} as unknown as LiftOverrideResponse);
    renderStaying();

    await user.click(screen.getByRole('button', { name: 'Back Squat' }));
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: 'Bench Press' }));

    await waitFor(() => expect(keys()).toHaveLength(2));
    expect(keys()[1]).not.toBe(keys()[0]);
  });
});

// The in-cycle Add a lift and Swap picker reads the same list as the + Workout form (#2117).
describe('LiftPicker — every catalog lift (#2117)', () => {
  const renderAll = () =>
    render(
      <LiftPicker program="5-3-1" macrocycleNum={1} workoutNum={2} action="add" catalog={[...PICKER_LIFT_NAMES]} onSaved={() => {}} />,
    );
  const offered = () => screen.getAllByRole('button').map((b) => b.textContent);

  it('lists every lift before anything is typed', () => {
    renderAll();
    expect(offered()).toEqual([...PICKER_LIFT_NAMES]);
  });

  it.each([
    ['Barbell Thruster', 'Thruster'],
    ['Clean & Press', 'Clean and Press'],
  ])('offers the lift an alias names: %s finds %s', async (typed, name) => {
    const user = userEvent.setup();
    renderAll();
    await user.click(screen.getByPlaceholderText('Search lifts…'));
    await user.paste(typed);
    expect(offered()).toContain(name);
  });
});

describe('LiftPicker — the equipment the lifter has (#2289)', () => {
  const CATALOG = ['Arnold Press', 'Back Squat', 'Lat Pulldown', 'Push-up', 'My Custom Lift'];
  const renderWith = (owned: readonly ('barbell' | 'rack')[] | undefined) =>
    render(<LiftPicker program="5-3-1" macrocycleNum={1} workoutNum={2} action="add" catalog={CATALOG} owned={owned} onSaved={() => {}} />);
  const offered = () => screen.getAllByRole('button').map((b) => b.textContent);

  it('lists the doable lifts first, keeps the rest, and says what each needs', () => {
    renderWith(['barbell', 'rack']);
    expect(offered()).toEqual([
      'Back Squat',
      'Push-up',
      'My Custom Lift',
      'Arnold PressNeeds dumbbells.',
      'Lat PulldownNeeds a cable stack or a lat pulldown machine.',
    ]);
  });

  it('lists only lifts with no equipment first for a list saved empty', () => {
    renderWith([]);
    expect(offered().slice(0, 2)).toEqual(['Push-up', 'My Custom Lift']);
    expect(offered()).toHaveLength(CATALOG.length);
    expect(offered()[2]).toMatch(/^Arnold PressNeeds /);
  });

  it('lists every lift as it comes, with no label, with no saved list', () => {
    renderWith(undefined);
    expect(offered()).toEqual(CATALOG);
  });

  it('keeps the order while searching', async () => {
    const user = userEvent.setup();
    renderWith(['barbell', 'rack']);
    await user.click(screen.getByPlaceholderText('Search lifts…'));
    await user.paste('u');
    expect(offered()).toEqual(['Back Squat', 'Push-up', 'My Custom Lift', 'Lat PulldownNeeds a cable stack or a lat pulldown machine.']);
  });
});
