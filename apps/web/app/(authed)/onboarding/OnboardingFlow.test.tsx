import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OnboardingFlow } from './OnboardingFlow';
import { PROGRAMS } from '@lifting-logbook/view-models';
import { PRESET_BASE_SPECS } from '@lifting-logbook/core';
import { getSeedLifts } from '@lifting-logbook/view-models/onboarding';
import { createFirstMacrocycle } from './actions';
import { putEquipment } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

jest.mock('./actions', () => ({
  createFirstMacrocycle: jest.fn(async () => undefined),
}));
jest.mock('@/lib/client-api', () => ({ putEquipment: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

/** Leaves the Method step, and skips the equipment step after it (#2287), for the Program step. */
async function toProgram(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /next/i }));
  await user.click(screen.getByRole('button', { name: 'Skip' }));
}

/** A lift's weight input; a dumbbell lift's label adds that it is one dumbbell (#1859). */
const weightInput = (lift: string) =>
  screen.getByLabelText(new RegExp(`^${lift.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} weight(, one dumbbell)?$`));

/**
 * Enters a value by clicking the field and pasting. Typing 9 lifts' values key by key timed out at
 * 15 s under a loaded full web run (#1680); these tests are about the values, not typing.
 */
async function enter(user: ReturnType<typeof userEvent.setup>, field: HTMLElement, value: string) {
  await user.click(field);
  await user.paste(value);
}

const mockCreateFirstMacrocycle = createFirstMacrocycle as jest.MockedFunction<
  typeof createFirstMacrocycle
>;

const CATALOG = ['Bench Press', 'Squat', 'Deadlift', 'Overhead Press'];

// RPT is the available intermediate program used for most flow tests.
const RPT_LIFTS = getSeedLifts(PRESET_BASE_SPECS['rpt']).map((r) => r.lift);
if (!RPT_LIFTS.length) throw new Error("Test setup: rpt spec is empty — check PRESET_BASE_SPECS['rpt']");

/** Navigate to the program step, select RPT in the detail view. */
async function selectRpt(user: ReturnType<typeof userEvent.setup>) {
  const rpt = PROGRAMS.find((p) => p.id === 'rpt');
  if (!rpt) throw new Error('Test setup: rpt missing from PROGRAMS catalog');
  await user.click(screen.getByRole('tab', { name: new RegExp(rpt.experience, 'i') }));
  await user.click(screen.getByText(rpt.name));
  await user.click(screen.getByRole('button', { name: /choose this program/i }));
}

describe('OnboardingFlow — persistence of confirmed maxes', () => {
  beforeEach(() => {
    mockCreateFirstMacrocycle.mockClear();
  });

  it('passes the computed maxes to createFirstMacrocycle on completion (estimate method)', async () => {
    const user = userEvent.setup({ delay: null });
    const rpt = PROGRAMS.find((p) => p.id === 'rpt');
    if (!rpt) throw new Error('Test setup: rpt missing from PROGRAMS catalog');

    render(<OnboardingFlow catalog={CATALOG} equipment={null} />);

    // Method → Program
    await toProgram(user);

    // Program: choose RPT → seeds 9 lifts → Enter Lifts
    await selectRpt(user);

    // Enter Lifts: fill each seeded lift with 200 × 5 → Brzycki 1RM 225 → TM 202.5
    // (floored to the nearest 2.5, not rounded — 225 * 0.9 = 202.5 exactly)
    for (const lift of RPT_LIFTS) {
      await enter(user, weightInput(lift), '200');
      await enter(user, screen.getByLabelText(`${lift} reps`), '5');
    }

    // Enter Lifts → Confirm
    await user.click(screen.getByRole('button', { name: /next/i }));

    // Confirm: submit
    await user.click(screen.getByRole('button', { name: /start my program/i }));

    expect(mockCreateFirstMacrocycle).toHaveBeenCalledTimes(1);
    expect(mockCreateFirstMacrocycle).toHaveBeenCalledWith(
      rpt.id,
      RPT_LIFTS.map((lift) => ({ lift, trainingMax: 202.5 })),
    );
  });

  it('persists entered training maxes as-is when the "tm" method is used (no 90% derivation)', async () => {
    const user = userEvent.setup({ delay: null });
    const rpt = PROGRAMS.find((p) => p.id === 'rpt');
    if (!rpt) throw new Error('Test setup: rpt missing from PROGRAMS catalog');

    render(<OnboardingFlow catalog={CATALOG} equipment={null} />);

    // Method: pick the "Enter training maxes" method, then advance.
    await user.click(screen.getByRole('button', { name: /enter training maxes/i }));
    await toProgram(user);

    // Program: choose RPT → seeds 9 lifts → Enter Lifts
    await selectRpt(user);

    // Weight-only rows (no reps input) — enter 315 for each, except the first
    // lift gets a decimal value to prove full precision is preserved (2.5/1.25
    // plate increments), not just whole numbers.
    const [decimalLift, ...wholeLifts] = RPT_LIFTS;
    if (!decimalLift) throw new Error('Test setup: RPT_LIFTS is empty');
    for (const lift of RPT_LIFTS) {
      expect(screen.queryByLabelText(`${lift} reps`)).not.toBeInTheDocument();
      await enter(user, weightInput(lift), lift === decimalLift ? '316.25' : '315');
    }

    await user.click(screen.getByRole('button', { name: /next/i }));
    await user.click(screen.getByRole('button', { name: /start my program/i }));

    // Entered as-is → persisted as-is (not 283 which would be 90% of 315 rounded).
    expect(mockCreateFirstMacrocycle).toHaveBeenCalledTimes(1);
    expect(mockCreateFirstMacrocycle).toHaveBeenCalledWith(rpt.id, [
      { lift: decimalLift, trainingMax: 316.25 },
      ...wholeLifts.map((lift) => ({ lift, trainingMax: 315 })),
    ]);
  });

  it('persists imported training maxes as-is when the "import" method is used (not seeded rows)', async () => {
    const user = userEvent.setup();
    const rpt = PROGRAMS.find((p) => p.id === 'rpt');
    if (!rpt) throw new Error('Test setup: rpt missing from PROGRAMS catalog');

    render(<OnboardingFlow catalog={CATALOG} equipment={null} />);

    // Method: pick "Import from a file", then advance.
    await user.click(screen.getByRole('button', { name: /import from a file/i }));
    await toProgram(user);

    // Program: choose RPT → seeds RPT lifts into state (not visible on import step)
    // → Import
    await selectRpt(user);

    // Import: Upload a training-maxes CSV — Squat has history, so the latest
    // (316.25, a 2.5/1.25-increment decimal) wins.
    const csv = [
      'Date Updated,Lift,Weight',
      '2026-01-01,Squat,300',
      '2026-02-01,Squat,316.25',
      '2026-01-01,Bench Press,225',
    ].join('\n');
    await user.upload(
      screen.getByLabelText(/training-maxes csv/i),
      new File([csv], 'maxes.csv', { type: 'text/csv' }),
    );
    await waitFor(() =>
      expect(screen.getByText(/loaded 2 training maxes/i)).toBeInTheDocument(),
    );

    // Import → Confirm → submit
    await user.click(screen.getByRole('button', { name: /next/i }));
    await user.click(screen.getByRole('button', { name: /start my program/i }));

    // Imported TMs persist verbatim (latest per lift, full precision); the 9
    // seeded RPT rows are overwritten by the import, not passed to createFirstMacrocycle.
    expect(mockCreateFirstMacrocycle).toHaveBeenCalledTimes(1);
    expect(mockCreateFirstMacrocycle).toHaveBeenCalledWith(rpt.id, [
      { lift: 'Squat', trainingMax: 316.25 },
      { lift: 'Bench Press', trainingMax: 225 },
    ]);
  });

  it('floors both the entered 1RM and the 90%-derived training max to the nearest 2.5 when the "manual" method is used', async () => {
    const user = userEvent.setup({ delay: null });
    const rpt = PROGRAMS.find((p) => p.id === 'rpt');
    if (!rpt) throw new Error('Test setup: rpt missing from PROGRAMS catalog');

    render(<OnboardingFlow catalog={CATALOG} equipment={null} />);

    // Method: pick "Enter manually" (1RM), then advance.
    await user.click(screen.getByRole('button', { name: /enter manually/i }));
    await toProgram(user);

    // Program: choose RPT → seeds 9 lifts → Enter Lifts
    await selectRpt(user);

    // 203 floors to 202.5 (not rounds to 203); 202.5 * 0.9 = 182.25, which
    // floors to 180.
    for (const lift of RPT_LIFTS) {
      expect(screen.queryByLabelText(`${lift} reps`)).not.toBeInTheDocument();
      await enter(user, weightInput(lift), '203');
    }

    await user.click(screen.getByRole('button', { name: /next/i }));
    await user.click(screen.getByRole('button', { name: /start my program/i }));

    expect(mockCreateFirstMacrocycle).toHaveBeenCalledTimes(1);
    expect(mockCreateFirstMacrocycle).toHaveBeenCalledWith(
      rpt.id,
      RPT_LIFTS.map((lift) => ({ lift, trainingMax: 180 })),
    );
  });
});

// spec: requirement-341
describe('OnboardingFlow — undo a removal, and check an implausible entry (#3322)', () => {
  /** The lifts step's rows, in order, by their weight inputs' labels. */
  const rowOrder = () =>
    screen.getAllByLabelText(/ weight(, one dumbbell)?$/).map((el) => el.getAttribute('aria-label'));

  it('puts a removed lift back in its place with its entries, and focuses Undo', async () => {
    const user = userEvent.setup({ delay: null });
    render(<OnboardingFlow catalog={CATALOG} equipment={null} />);
    await toProgram(user);
    await selectRpt(user);

    const lift = RPT_LIFTS[1];
    await enter(user, weightInput(lift), '315');
    await enter(user, screen.getByLabelText(`${lift} reps`), '3');
    const before = rowOrder();
    // The status region is there, empty, before anything is removed, so the removal is announced.
    const status = screen.getByRole('status');
    expect(status).toBeEmptyDOMElement();

    await user.click(screen.getByRole('button', { name: `Remove ${lift}` }));
    expect(screen.queryByLabelText(`${lift} reps`)).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toBe(status);
    expect(status).toHaveTextContent(`Removed ${lift}.`);
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(rowOrder()).toEqual(before);
    expect(weightInput(lift)).toHaveValue(315);
    expect(weightInput(lift)).toHaveFocus();
    expect(screen.getByLabelText(`${lift} reps`)).toHaveValue(3);
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('keeps Undo only until the next change', async () => {
    const user = userEvent.setup({ delay: null });
    render(<OnboardingFlow catalog={CATALOG} equipment={null} />);
    await toProgram(user);
    await selectRpt(user);

    await user.click(screen.getByRole('button', { name: `Remove ${RPT_LIFTS[1]}` }));
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    await enter(user, weightInput(RPT_LIFTS[0]), '200');
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('asks the lifter to check an implausible weight, and still lets them go on', async () => {
    const user = userEvent.setup({ delay: null });
    render(<OnboardingFlow catalog={CATALOG} equipment={null} />);
    await toProgram(user);
    await selectRpt(user);

    for (const lift of RPT_LIFTS) {
      await enter(user, weightInput(lift), '200');
      await enter(user, screen.getByLabelText(`${lift} reps`), '5');
    }
    const lift = RPT_LIFTS[0];
    await user.clear(weightInput(lift));
    // The polite region is there before the note, so a screen reader announces the note's text.
    const live = document.querySelector('.srOnly[aria-live="polite"]');
    expect(live).toBeEmptyDOMElement();
    await enter(user, weightInput(lift), '2255');
    const note = 'Check this weight: 2255 lb is more than almost anyone lifts.';
    expect(screen.getAllByText(note)).toHaveLength(2);
    expect(weightInput(lift)).toHaveAccessibleDescription(note);
    expect(document.querySelector('.srOnly[aria-live="polite"]')).toBe(live);
    expect(live).toHaveTextContent(note);
    expect(screen.getByRole('button', { name: /next/i })).toBeEnabled();
  });
});

describe('OnboardingFlow — lift seeding', () => {
  beforeEach(() => {
    mockCreateFirstMacrocycle.mockClear();
  });

  it('(a) seeds lifts from PRESET_BASE_SPECS when a mapped program is selected', async () => {
    const user = userEvent.setup();
    const leangains = PROGRAMS.find((p) => p.id === 'leangains');
    if (!leangains) throw new Error('Test setup: leangains missing from PROGRAMS catalog');
    const leangainsLifts = getSeedLifts(PRESET_BASE_SPECS['leangains']).map((r) => r.lift);
    if (!leangainsLifts.length) throw new Error("Test setup: leangains spec is empty");

    render(<OnboardingFlow catalog={CATALOG} equipment={null} />);

    // Method → Program
    await toProgram(user);

    // Program: select Leangains (intermediate) → "Choose This Program"
    await user.click(screen.getByRole('tab', { name: new RegExp(leangains.experience, 'i') }));
    await user.click(screen.getByText(leangains.name));
    await user.click(screen.getByRole('button', { name: /choose this program/i }));

    // Enter Lifts should show all Leangains lifts pre-seeded
    for (const lift of leangainsLifts) {
      expect(weightInput(lift)).toBeInTheDocument();
    }
  });

  it('(b) does not overwrite lifts when lifts are already non-empty (program switch)', async () => {
    const user = userEvent.setup();
    const leangains = PROGRAMS.find((p) => p.id === 'leangains');
    if (!leangains) throw new Error('Test setup: leangains missing from PROGRAMS catalog');
    const rpt = PROGRAMS.find((p) => p.id === 'rpt');
    if (!rpt) throw new Error('Test setup: rpt missing from PROGRAMS catalog');
    const leangainsLifts = getSeedLifts(PRESET_BASE_SPECS['leangains']).map((r) => r.lift);
    if (!leangainsLifts.length) throw new Error("Test setup: leangains spec is empty");

    render(<OnboardingFlow catalog={CATALOG} equipment={null} />);

    // Method → Program
    await toProgram(user);

    // Program: select Leangains → seeds 12 lifts → Enter Lifts
    await user.click(screen.getByRole('tab', { name: new RegExp(leangains.experience, 'i') }));
    await user.click(screen.getByText(leangains.name));
    await user.click(screen.getByRole('button', { name: /choose this program/i }));

    // Verify seeded: a Leangains-only lift is visible
    expect(screen.getByLabelText('Incline DB Press weight, one dumbbell')).toBeInTheDocument();

    // Go back to Program
    await user.click(screen.getByRole('button', { name: /back/i }));

    // Re-select: switch to RPT (lifts.length > 0, so no re-seeding should fire)
    await user.click(screen.getByText(rpt.name));
    await user.click(screen.getByRole('button', { name: /choose this program/i }));

    // Enter Lifts: still shows all 12 Leangains lifts — not replaced by RPT's 9
    for (const lift of leangainsLifts) {
      expect(weightInput(lift)).toBeInTheDocument();
    }

    // RPT-only lift is absent (Barbell Row is in RPT but not Leangains)
    expect(screen.queryByLabelText('Barbell Row weight')).not.toBeInTheDocument();
  });

  it('(d) import path overwrites seeded rows — imported lifts are used for createFirstMacrocycle', async () => {
    const user = userEvent.setup();
    const rpt = PROGRAMS.find((p) => p.id === 'rpt');
    if (!rpt) throw new Error('Test setup: rpt missing from PROGRAMS catalog');

    render(<OnboardingFlow catalog={CATALOG} equipment={null} />);

    // Method: import
    await user.click(screen.getByRole('button', { name: /import from a file/i }));
    await toProgram(user);

    // Program: choose RPT (seeds RPT lifts into state, invisible on import step)
    await selectRpt(user);

    // Import: upload CSV with only 2 lifts
    const csv = ['Date Updated,Lift,Weight', '2026-01-01,Squat,315', '2026-01-01,Bench Press,225'].join('\n');
    await user.upload(
      screen.getByLabelText(/training-maxes csv/i),
      new File([csv], 'maxes.csv', { type: 'text/csv' }),
    );
    await waitFor(() =>
      expect(screen.getByText(/loaded 2 training maxes/i)).toBeInTheDocument(),
    );

    await user.click(screen.getByRole('button', { name: /next/i }));
    await user.click(screen.getByRole('button', { name: /start my program/i }));

    // Only the 2 imported lifts reach createFirstMacrocycle — the 9 seeded RPT rows are gone
    expect(mockCreateFirstMacrocycle).toHaveBeenCalledWith(rpt.id, [
      { lift: 'Squat', trainingMax: 315 },
      { lift: 'Bench Press', trainingMax: 225 },
    ]);
  });
});

describe('OnboardingFlow — equipment step (#2287)', () => {
  const mockPut = jest.mocked(putEquipment);
  beforeEach(() => {
    mockPut.mockReset();
    mockRefresh.mockClear();
    mockPut.mockImplementation(async (body) => ({ equipment: body.equipment }));
  });

  async function toEquipment(equipment: Parameters<typeof OnboardingFlow>[0]['equipment']) {
    const user = userEvent.setup();
    render(<OnboardingFlow catalog={CATALOG} equipment={equipment} />);
    await user.click(screen.getByRole('button', { name: /next/i }));
    return user;
  }
  const onProgram = () => screen.findByRole('tab', { name: /intermediate/i });

  it('saves what is ticked and goes on', async () => {
    const user = await toEquipment(null);
    await user.click(screen.getByRole('radio', { name: 'Only what I tick' }));
    await user.click(screen.getByRole('checkbox', { name: 'Dumbbells' }));
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await onProgram()).toBeInTheDocument();
    expect(mockPut).toHaveBeenCalledWith({ equipment: ['dumbbells'] });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('skips without saving', async () => {
    const user = await toEquipment(null);
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(await onProgram()).toBeInTheDocument();
    expect(mockPut).not.toHaveBeenCalled();
  });

  it('opens on a list saved before', async () => {
    await toEquipment(['rack']);
    expect(screen.getByRole('checkbox', { name: 'Squat or power rack' })).toBeChecked();
  });

  it('stays on the step when the save fails, says so, and can still be skipped', async () => {
    const failure = new Error('API 503');
    mockPut.mockRejectedValue(failure);
    const user = await toEquipment(null);
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save your equipment.');
    expect(logClientError).toHaveBeenCalledWith('putEquipment', failure);
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(await onProgram()).toBeInTheDocument();
  });

  it('has no equipment step when the saved list could not be read', async () => {
    await toEquipment(undefined);
    expect(await onProgram()).toBeInTheDocument();
    expect(screen.getByText(/^Step 2 of 4/)).toBeInTheDocument();
  });
});

describe('OnboardingFlow — navigation', () => {
  beforeEach(() => {
    mockCreateFirstMacrocycle.mockClear();
  });

  // #1859: Beginner had no available programs, so the step opened on an empty list.
  it('opens the program step on a tier with an available program', async () => {
    const user = userEvent.setup();
    render(<OnboardingFlow catalog={CATALOG} equipment={null} />);
    await toProgram(user);

    const tier = screen.getByRole('tab', { selected: true });
    const level = (tier.textContent ?? '').toLowerCase();
    expect(PROGRAMS.some((p) => p.experience === level && p.available)).toBe(true);
    expect(screen.queryByText(/No available programs match this filter/)).not.toBeInTheDocument();
  });

  it('announces each step change through a polite live region (#1860)', async () => {
    const user = userEvent.setup();
    render(<OnboardingFlow catalog={CATALOG} equipment={null} />);
    const stepLine = screen.getByText(/^Step 1 of \d+/);
    expect(stepLine).toHaveAttribute('aria-live', 'polite');

    await user.click(screen.getByRole('button', { name: /next/i }));

    // The same region now names the new step, so a screen reader hears it.
    expect(stepLine).toHaveTextContent(/^Step 2 of \d+/);
  });

  it('Back button is present on Your Equipment and navigates back to Choose Method', async () => {
    const user = userEvent.setup();
    render(<OnboardingFlow catalog={CATALOG} equipment={null} />);

    await user.click(screen.getByRole('button', { name: /next/i }));

    // The step after Method must show a Back button (this was missing before the bug fix)
    const backBtn = screen.getByRole('button', { name: /back/i });
    expect(backBtn).toBeInTheDocument();

    // Press Back → should return to Method, which shows Next again
    await user.click(backBtn);
    expect(screen.getByRole('button', { name: /next/i })).toBeInTheDocument();
    // Method has no Back button
    expect(screen.queryByRole('button', { name: /back/i })).not.toBeInTheDocument();
  });

  it('Back button on Confirm Maxes navigates back to Enter Lifts', async () => {
    const user = userEvent.setup({ delay: null });
    render(<OnboardingFlow catalog={CATALOG} equipment={null} />);

    // Navigate all the way to Confirm
    await toProgram(user);
    await selectRpt(user);
    for (const lift of RPT_LIFTS) {
      await enter(user, weightInput(lift), '200');
      await enter(user, screen.getByLabelText(`${lift} reps`), '5');
    }
    await user.click(screen.getByRole('button', { name: /next/i }));

    // On Confirm — press Back
    await user.click(screen.getByRole('button', { name: /back/i }));

    // Should be back on Enter Lifts: a lift weight input is visible
    const firstLift = RPT_LIFTS[0];
    if (!firstLift) throw new Error('Test setup: RPT_LIFTS is empty');
    expect(screen.getByLabelText(`${firstLift} weight`)).toBeInTheDocument();
  });

  it('Next button is disabled on the import step before a file is uploaded', async () => {
    const user = userEvent.setup();
    render(<OnboardingFlow catalog={CATALOG} equipment={null} />);

    // Method: pick import
    await user.click(screen.getByRole('button', { name: /import from a file/i }));
    await toProgram(user);

    // Program: choose RPT → Import
    await selectRpt(user);

    // On Import with no file uploaded, Next should be disabled
    expect(screen.getByRole('button', { name: /next/i })).toBeDisabled();
  });
});
