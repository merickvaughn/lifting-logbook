import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BarbellComplexResponse, CustomLiftResponse, CustomProgramResponse } from '@lifting-logbook/types';
import ProgramEditor from './ProgramEditor';
import { updateCustomProgram } from './actions';

jest.mock('./actions', () => ({
  createCustomProgram: jest.fn(),
  updateCustomProgram: jest.fn(),
  switchProgram: jest.fn(),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));

const DRAG_CURL: CustomLiftResponse = {
  id: 'custom-drag-curl',
  name: 'Drag Curl',
  classification: 'accessory',
  movementProfile: { patterns: [], jointActions: [], complexity: 'simple' },
  isBodyweightComponent: false,
  isCustom: true,
  createdAt: '2026-12-01T00:00:00.000Z',
};

const BEAR: BarbellComplexResponse = {
  id: 'c-bear',
  name: 'Bear',
  components: [{ lift: 'Deadlift', reps: 5, name: 'Deadlift' }],
  interval: null,
  trainingMax: null,
  createdAt: '2026-11-27T00:00:00.000Z',
};

// Each stored spelling, and the name the editor shows for it.
const ROWS: [stored: string, shown: string][] = [
  ['Bench P.', 'Bench Press'], // a DEFAULT_SLOT_MAP slot name, as an imported sheet stores it
  ['OH Press', 'Overhead Press'],
  ['CBL Curls', 'Cable Curl'],
  ['back-squat', 'Back Squat'], // a catalog id (#1993)
  ['custom-drag-curl', 'Drag Curl'], // a custom lift stored by its id
  ['Drag Curl', 'Drag Curl'], // a custom lift stored by its name
  ['complex:c-bear', 'Bear'],
];

const program: CustomProgramResponse = {
  id: 'p1', name: 'LG_Modified', description: null, baseTemplate: null, lengthWeeks: null, createdAt: '',
  specs: [1, 2, 3].flatMap((week) =>
    ROWS.map(([lift], i) => ({
      week, offset: 0, order: i + 1, lift, increment: 2.5, sets: 3, reps: 8, amrap: true,
      warmUpPct: '0.6', wtDecrementPct: 0.1, activation: '',
    })),
  ),
};

function renderEdit() {
  render(
    <ProgramEditor
      mode="edit"
      existing={program}
      activeProgram={null}
      defaultWeightIncrement={null}
      complexes={[BEAR]}
      volumeInputs={{ overrides: [], customLifts: [DRAG_CURL], overridesFailed: false, customLiftsFailed: false }}
      onSaved={() => {}}
      onCancel={() => {}}
    />,
  );
}

// spec: requirement-237
describe('ProgramEditor — a row is named by its lift, not its stored spelling (#2843)', () => {
  beforeEach(() => {
    jest.mocked(updateCustomProgram).mockReset();
    jest.mocked(updateCustomProgram).mockResolvedValue(program);
  });

  it('shows the catalog or custom name in each row heading and its controls’ names', () => {
    renderEdit();
    const headings = screen.getAllByText((_, el) => el?.tagName === 'STRONG' && ROWS.some(([, shown]) => el.textContent === shown));
    expect(headings.map((h) => h.textContent)).toEqual(ROWS.map(([, shown]) => shown));
    ROWS.forEach(([, shown], i) => {
      expect(screen.getByLabelText(`${shown} #${i + 1} Day 1 Week 1 sets`)).toBeInTheDocument();
    });
    for (const abbreviation of ['Bench P.', 'OH Press', 'CBL Curls', 'back-squat', 'custom-drag-curl']) {
      expect(screen.queryByText(abbreviation, { selector: 'strong' })).not.toBeInTheDocument();
    }
  });

  it('saves each row under its stored spelling', async () => {
    const user = userEvent.setup();
    renderEdit();
    await user.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(updateCustomProgram).toHaveBeenCalledTimes(1));
    const specs = jest.mocked(updateCustomProgram).mock.calls[0]?.[1].specs ?? [];
    expect(specs.filter((s) => s.week === 1).map((s) => s.lift)).toEqual(ROWS.map(([stored]) => stored));
  });
});
