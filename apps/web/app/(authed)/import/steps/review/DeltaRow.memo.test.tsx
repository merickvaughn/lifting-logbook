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

const PREVIEW: ImportPreviewResponse = {
  classification: { type: 'lift-records', confidence: 0.92, bucket: 'high', reasons: [], alternatives: [] },
  destination: 'lift-records',
  columnMappings: HEADERS.map((sourceHeader, i) => ({ sourceHeader, destinationField: FIELDS[i] ?? '', confidence: 1, required: true })),
  preview: {
    creates: 3,
    updates: 0,
    skips: 0,
    unresolved: 2,
    deltas: [
      { key: '__ambiguous_1', label: 'Row 1: Drag Curls', kind: 'create', status: 'ambiguous', rowIndex: 1, originalLift: 'Drag Curls' },
      { key: '__ambiguous_2', label: 'Row 2: Zottman Curls', kind: 'create', status: 'ambiguous', rowIndex: 2, originalLift: 'Zottman Curls' },
      { key: 'a', label: 'Bench Press, set 1', kind: 'create', after: '100 × 5' },
      { key: 'b', label: 'Bench Press, set 2', kind: 'create', after: '100 × 5' },
      { key: 'c', label: 'Squat, set 1', kind: 'create', after: '140 × 5' },
    ],
  },
  errors: [],
};

const CSV = new File([`${HEADERS.join(',')}\n5-3-1,1,1,2026-01-01,Drag Curls,1,90,10`], 'lifts.csv', { type: 'text/csv' });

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
    for (const key of ['__ambiguous_2', 'a', 'b', 'c']) expect(renders.get(key)).toBe(before.get(key));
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
    await user.click(screen.getByRole('checkbox', { name: 'Select Squat, set 1' }));

    expect(screen.getByRole('checkbox', { name: 'Select Squat, set 1' })).toBeChecked();
    expect(renders.get('c')).toBeGreaterThan(before.get('c') ?? 0);
    expect(renders.get('a')).toBe(before.get('a'));
  });
});
