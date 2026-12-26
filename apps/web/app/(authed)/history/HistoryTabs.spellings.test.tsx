import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TrainingMaxHistoryEntryResponse } from '@lifting-logbook/types';
import HistoryTabs from './HistoryTabs';
import type { EnrichedRecord } from './page';
// MeasurementsTab saves the length unit through a server action, which Jest can't load (#1866).
jest.mock('../settings/units/actions', () => ({ saveLengthUnit: jest.fn() }));
// The Lift History tab reads its list again once waiting sets are sent (#2891).
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

const record = (id: string, lift: string, weight: number): EnrichedRecord => ({
  id,
  program: '5-3-1',
  macrocycleNum: 1,
  workoutNum: 1,
  date: '2026-06-01',
  lift,
  setNum: 1,
  weight,
  reps: 5,
  notes: '',
  tmAtTime: null,
  tmUnit: null,
  tmPercent: null,
  isPR: false,
});

const tmEntry = (id: string, lift: string, weight: number): TrainingMaxHistoryEntryResponse => ({
  id,
  lift,
  weight,
  unit: 'lbs',
  date: '2026-06-01',
  isPR: false,
  source: 'program',
  goalMet: false,
});

function liftOptions(): string[] {
  return within(screen.getByRole('combobox', { name: /lift/i }))
    .getAllByRole('option')
    .map((option) => option.textContent ?? '');
}

// #1135: rows stored under a catalog id are the same lift as rows under its name.
describe('HistoryTabs across stored spellings', () => {
  it('lists Bench Press once, and filters to its bench-press rows too', async () => {
    const user = userEvent.setup();
    render(
      <HistoryTabs
        records={[record('a', 'Bench Press', 200), record('b', 'bench-press', 210), record('c', 'Back Squat', 300)]}
        tmEntries={[]}
        macrocycles={[]}
        unit="lbs"
      />,
    );

    expect(liftOptions().filter((option) => /bench/i.test(option))).toEqual(['Bench Press']);

    await user.selectOptions(screen.getByRole('combobox', { name: /lift/i }), 'Bench Press');
    expect(screen.getByText(/200 lbs × 5/)).toBeInTheDocument();
    expect(screen.getByText(/210 lbs × 5/)).toBeInTheDocument();
    expect(screen.queryByText(/300 lbs × 5/)).not.toBeInTheDocument();
  });

  it.each(['bench press', 'bench-press'])('finds both spellings when searching for %s', async (search) => {
    const user = userEvent.setup();
    render(
      <HistoryTabs
        records={[record('a', 'Bench Press', 200), record('b', 'bench-press', 210), record('c', 'Back Squat', 300)]}
        tmEntries={[]}
        macrocycles={[]}
        unit="lbs"
      />,
    );
    await user.type(screen.getByPlaceholderText(/search/i), search);
    expect(screen.getByText(/200 lbs × 5/)).toBeInTheDocument();
    expect(screen.getByText(/210 lbs × 5/)).toBeInTheDocument();
    expect(screen.queryByText(/300 lbs × 5/)).not.toBeInTheDocument();
  });

  // #1500: import stores built-in lifts by catalog id, so some lifts have no named rows at all.
  it('lists every lift by its name, and one lift stored both ways once, filtering to all of its sets', async () => {
    const user = userEvent.setup();
    render(
      <HistoryTabs
        records={[
          record('a', 'barbell-row', 135),
          record('b', 'Back Squat', 300),
          record('c', 'bench-press', 210),
          record('d', 'Bench Press', 200),
        ]}
        tmEntries={[]}
        macrocycles={[]}
        unit="lbs"
      />,
    );

    expect(liftOptions()).toEqual(['All Lifts', 'Back Squat', 'Barbell Row', 'Bench Press']);

    await user.selectOptions(screen.getByRole('combobox', { name: /lift/i }), 'Barbell Row');
    expect(screen.getByText(/135 lbs × 5/)).toBeInTheDocument();
    expect(screen.queryByText(/300 lbs × 5/)).not.toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: /lift/i }), 'Bench Press');
    expect(screen.getByText(/200 lbs × 5/)).toBeInTheDocument();
    expect(screen.getByText(/210 lbs × 5/)).toBeInTheDocument();
    expect(screen.queryByText(/135 lbs × 5/)).not.toBeInTheDocument();
  });

  it('keeps two names for one lift as two options', () => {
    render(
      <HistoryTabs
        records={[record('a', 'Lateral Raises', 20), record('b', 'Lateral Raise', 40)]}
        tmEntries={[]}
        macrocycles={[]}
        unit="lbs"
      />,
    );
    expect(liftOptions()).toEqual(expect.arrayContaining(['Lateral Raises', 'Lateral Raise']));
  });

  it('groups bench-press timeline entries under Bench Press', async () => {
    const user = userEvent.setup();
    render(
      <HistoryTabs
        records={[]}
        tmEntries={[tmEntry('a', 'Bench Press', 200), tmEntry('b', 'bench-press', 210)]}
        macrocycles={[]}
        unit="lbs"
      />,
    );

    await user.click(screen.getByRole('tab', { name: 'TM Timeline' }));
    expect(liftOptions().filter((option) => /bench/i.test(option))).toEqual(['Bench Press']);
    expect(screen.queryByRole('heading', { name: 'bench-press' })).not.toBeInTheDocument();
    expect(screen.getByText('200 lbs')).toBeInTheDocument();
    expect(screen.getByText('210 lbs')).toBeInTheDocument();
  });

  // #1503: import stores a custom lift under its id.
  it('names a custom lift stored by its id on the TM Timeline', async () => {
    const user = userEvent.setup();
    render(
      <HistoryTabs
        records={[]}
        tmEntries={[tmEntry('a', 'custom-zercher-id', 185)]}
        macrocycles={[]}
        customLifts={[{ id: 'custom-zercher-id', name: 'Zercher Squat' }]}
        unit="lbs"
      />,
    );

    await user.click(screen.getByRole('tab', { name: 'TM Timeline' }));
    expect(liftOptions()).toEqual(['All Lifts', 'Zercher Squat']);
    expect(screen.getByRole('heading', { name: 'Zercher Squat' })).toBeInTheDocument();
    expect(screen.queryByText('custom-zercher-id')).not.toBeInTheDocument();
  });
});
