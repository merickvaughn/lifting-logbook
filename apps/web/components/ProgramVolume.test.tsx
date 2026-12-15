import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PRESET_BASE_SPECS } from '@lifting-logbook/core';
import type { LiftMetadataResponse } from '@lifting-logbook/types';
import ProgramVolume from './ProgramVolume';
import type { VolumeResolverInputs } from '@/lib/volumeResolvers';

const inputs = (over: Partial<VolumeResolverInputs> = {}): VolumeResolverInputs => ({
  overrides: [],
  customLifts: [],
  overridesFailed: false,
  customLiftsFailed: false,
  ...over,
});

// The cells after a row's header, as a screen reader reads the row across.
const cells = (name: string) => {
  const row = screen.getByRole('rowheader', { name }).closest('tr');
  if (!row) throw new Error(`no row for ${name}`);
  return Array.from(row.querySelectorAll('td'), (td) => td.textContent);
};

describe('ProgramVolume (#1018)', () => {
  it("counts Leangains's weekly sets as the proposal's worked example, in one column", () => {
    render(<ProgramVolume specs={PRESET_BASE_SPECS.leangains} />);
    const table = screen.getByRole('table', { name: 'Weekly working sets by muscle group' });
    // Every Leangains week is the same, so the weeks collapse into one column.
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Muscle', 'Sets / week']);
    expect(cells('Chest')).toEqual(['9']);
    expect(cells('Front Delts')).toEqual(['7.5']);
    expect(cells('Triceps')).toEqual(['7.5']);
    expect(cells('Hamstrings')).toEqual(['7']);
  });

  it("counts a built-in complex's rounds toward its lifts' muscles, not as an uncounted id (#1818)", () => {
    render(<ProgramVolume specs={PRESET_BASE_SPECS['javorek-complexes']} />);
    expect(screen.queryByText(/complex:/)).not.toBeInTheDocument();
    expect(screen.queryByText('No muscle assigned, so not in the totals above')).not.toBeInTheDocument();
    // Upright Row, High-pull Snatch and Barbell Row all train the traps.
    expect(screen.getByRole('rowheader', { name: 'Traps' })).toBeInTheDocument();
  });

  it('switches to movement patterns', async () => {
    const user = userEvent.setup();
    render(<ProgramVolume specs={PRESET_BASE_SPECS.leangains} />);
    await user.click(screen.getByRole('button', { name: 'Patterns' }));
    expect(screen.getByRole('table', { name: 'Weekly working sets by movement pattern' })).toBeInTheDocument();
  });

  it("counts a lift by the lifter's muscle override", () => {
    const override: LiftMetadataResponse = {
      lift: 'Bench Press',
      muscleGroups: ['Lats'],
      secondaryMuscleGroups: [],
      substitutions: [],
      foundational: false,
      progression: null,
      progressionIncrement: null,
      repsLow: null,
      repsHigh: null,
      demoUrl: null,
    };
    render(
      <ProgramVolume
        specs={[{ week: 1, lift: 'Bench Press', sets: 3 }]}
        inputs={inputs({ overrides: [override] })}
      />,
    );
    expect(cells('Lats')).toEqual(['3']);
    expect(screen.queryByRole('rowheader', { name: 'Chest' })).not.toBeInTheDocument();
  });

  it('labels weeks that differ, and ignores a set count still being typed', () => {
    render(
      <ProgramVolume
        specs={[
          { week: 1, lift: 'Bench Press', sets: 3 },
          { week: 2, lift: 'Bench Press', sets: 4 },
          { week: 3, lift: 'Bench Press', sets: Number.NaN },
        ]}
      />,
    );
    const table = screen.getByRole('table', { name: 'Weekly working sets by muscle group' });
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      'Muscle',
      'Week 1',
      'Week 2',
      'Week 3',
    ]);
    expect(cells('Chest')).toEqual(['3', '4', '0']);
  });

  it("says what's missing when the lifter's data didn't load", () => {
    render(
      <ProgramVolume
        specs={PRESET_BASE_SPECS.leangains}
        inputs={inputs({ overridesFailed: true, customLiftsFailed: true })}
      />,
    );
    expect(screen.getByText(/muscle settings didn’t load/)).toBeInTheDocument();
    expect(screen.getByText(/custom lifts didn’t load/)).toBeInTheDocument();
  });

  it('renders nothing for a program with no sets', () => {
    const { container } = render(<ProgramVolume specs={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
