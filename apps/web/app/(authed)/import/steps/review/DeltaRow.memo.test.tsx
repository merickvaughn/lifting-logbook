import { importErrorList } from '@lifting-logbook/core';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@/lib/__tests__/fastUserEvent';
import type { CustomProgramSummaryResponse, ImportPreviewResponse } from '@lifting-logbook/types';
import { dryRunImport, fetchMissingTrainingMaxes, previewImport } from '@/lib/client-api';
import { ImportWizard } from '../../ImportWizard';

// Counts each row's renders by its key, around the real row, which stays memoized (#916).
jest.mock('./DeltaRow', () => {
  const actual = jest.requireActual('./DeltaRow');
  const { memo } = jest.requireActual('react');
  const renders = new Map<string, number>();
  const Row = actual.DeltaRow.type;
  return {
    ...actual,
    renders,
    DeltaRow: memo((props: { d: { key: string } }) => {
      renders.set(props.d.key, (renders.get(props.d.key) ?? 0) + 1);
      return Row(props);
    }, actual.DeltaRow.compare),
  };
});

jest.mock('@/lib/client-api', () => ({
  previewImport: jest.fn(),
  dryRunImport: jest.fn(),
  fetchCustomLifts: jest.fn(),
  fetchMissingTrainingMaxes: jest.fn(),
}));

const { renders } = jest.requireMock('./DeltaRow') as { renders: Map<string, number> };

const PROGRAMS: CustomProgramSummaryResponse[] = [
  { id: 'prog-1', name: 'My Program', description: null, baseTemplate: null, createdAt: '2026-01-01' },
];

const FIELDS = ['program', 'macrocycleNum', 'workoutNum', 'date', 'lift', 'setNum', 'weight', 'reps'];
const HEADERS = ['Program', 'Cycle #', 'Workout #', 'Date', 'Lift', 'Set #', 'Weight', 'Reps'];

// A large import: 400 rows, every other one a lift name the app doesn't know.
const ROWS = 400;
const PREVIEW: ImportPreviewResponse = {
  classification: { type: 'lift-records', confidence: 0.92, bucket: 'high', reasons: [], alternatives: [] },
  destination: 'lift-records',
  columnMappings: HEADERS.map((sourceHeader, i) => ({ sourceHeader, destinationField: FIELDS[i] ?? '', confidence: 1, required: true })),
  preview: {
    creates: ROWS / 2,
    updates: 0,
    skips: 0,
    unresolved: ROWS / 2,
    deltas: Array.from({ length: ROWS }, (_, i) =>
      i % 2 === 0
        ? { key: `__ambiguous_${i + 1}`, label: `Row ${i + 1}: Drag Curls`, kind: 'create' as const, status: 'ambiguous' as const, rowIndex: i + 1, originalLift: 'Drag Curls' }
        : { key: `set-${i + 1}`, label: `Squat, set ${i + 1}`, kind: 'create' as const, after: '140 × 5' },
    ),
  },
  ...importErrorList([]),
};

const CSV = new File([`${HEADERS.join(',')}\n5-3-1,1,1,2026-01-01,Drag Curls,1,90,10`], 'lifts.csv', { type: 'text/csv' });

jest.setTimeout(60000);

describe('Review table rows (#916)', () => {
  beforeEach(() => {
    (previewImport as jest.Mock).mockResolvedValue(PREVIEW);
    (dryRunImport as jest.Mock).mockResolvedValue({ ok: true, data: { destination: 'lift-records', created: 0, updated: 0, skipped: 0 } });
    (fetchMissingTrainingMaxes as jest.Mock).mockResolvedValue([]);
  });

  it('re-renders only the row being typed in', async () => {
    const user = userEvent.setup();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await user.upload(screen.getByLabelText('CSV file'), CSV);
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    await waitFor(() => expect(screen.getByText('Lift History')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    const input = screen.getByLabelText('Lift name for row 1');

    const before = new Map(renders);
    await user.type(input, 'x');

    expect(input).toHaveValue('Drag Curlsx');
    expect(renders.get('__ambiguous_1')).toBeGreaterThan(before.get('__ambiguous_1') ?? 0);
    const others = [...before.keys()].filter((key) => key !== '__ambiguous_1');
    expect(others).toHaveLength(ROWS - 1);
    expect(others.filter((key) => renders.get(key) !== before.get(key))).toEqual([]);
  });

  it("still re-renders a row when its own value changes, as ticking it does", async () => {
    const user = userEvent.setup();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await user.upload(screen.getByLabelText('CSV file'), CSV);
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    await waitFor(() => expect(screen.getByText('Lift History')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));

    const before = new Map(renders);
    await user.click(screen.getByRole('checkbox', { name: 'Select Squat, set 2' }));

    expect(screen.getByRole('checkbox', { name: 'Select Squat, set 2' })).toBeChecked();
    expect(renders.get('set-2')).toBeGreaterThan(before.get('set-2') ?? 0);
    expect(renders.get('set-4')).toBe(before.get('set-4'));
  });

  // The row's select handler keeps one identity, so it must read the rows shown at the click,
  // not those of its first render: a range over hidden rows would tick rows out of sight (#2309).
  it('shift-selects over the rows shown when clicked, after the filter changed', async () => {
    const user = userEvent.setup();
    render(<ImportWizard programs={PROGRAMS} customLifts={[]} />);
    await user.upload(screen.getByLabelText('CSV file'), CSV);
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    await waitFor(() => expect(screen.getByText('Lift History')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await user.click(screen.getByRole('button', { name: 'Ambiguous' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Row 1: Drag Curls' }));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('checkbox', { name: 'Select Row 5: Drag Curls' }));
    await user.keyboard('{/Shift}');
    await user.click(screen.getByRole('button', { name: 'All' }));

    for (const row of [1, 3, 5]) expect(screen.getByRole('checkbox', { name: `Select Row ${row}: Drag Curls` })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Select Squat, set 2' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Select Squat, set 4' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Select Row 7: Drag Curls' })).not.toBeChecked();
  });
});
