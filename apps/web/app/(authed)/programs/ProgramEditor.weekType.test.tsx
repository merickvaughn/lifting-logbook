import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CustomProgramResponse, CustomProgramSpecRow } from '@lifting-logbook/types';
import ProgramEditor from './ProgramEditor';
import { updateCustomProgram } from './actions';
import { savedWeekType } from '@lifting-logbook/view-models/programEditor';

// Stubbed as in ProgramEditor.group.test.tsx, so Save resolves without a network call.
jest.mock('./actions', () => ({
  createCustomProgram: jest.fn(),
  updateCustomProgram: jest.fn(),
  switchProgram: jest.fn(),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));

// A row stored before #1187 checked the value can hold any week type, which the API now refuses
// (#1685). Saving the program maps one that matches a week type and drops any other.
describe('ProgramEditor — a stored row with a legacy week type (#1685)', () => {
  const program: CustomProgramResponse = {
    id: 'p1', name: 'Mine', description: null, baseTemplate: null, lengthWeeks: null, createdAt: '',
    specs: [1, 2, 3].map((week) => ({
      week, offset: 0, order: 1, lift: 'Bench Press', increment: 5, sets: 3, reps: 10, amrap: false,
      warmUpPct: '0.5', wtDecrementPct: 0, activation: '',
      weekType: { 1: 'Training', 2: 'tset', 3: ' Deload ' }[week],
    })),
  };

  beforeEach(() => {
    jest.mocked(updateCustomProgram).mockReset();
    jest.mocked(updateCustomProgram).mockResolvedValue(program);
  });

  it('saves a matching value as its week type and leaves an unknown one out', async () => {
    const user = userEvent.setup();
    render(
      <ProgramEditor mode="edit" existing={program} activeProgram={null} defaultWeightIncrement={null}
        onSaved={() => {}} onCancel={() => {}} />,
    );
    await user.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(updateCustomProgram).toHaveBeenCalledTimes(1));

    const specs = jest.mocked(updateCustomProgram).mock.calls[0]?.[1].specs ?? [];
    expect(specs.map((s) => [s.week, s.weekType])).toEqual([
      [1, 'training'],
      [2, undefined],
      [3, 'deload'],
    ]);
  });
});

describe('savedWeekType', () => {
  it.each([
    ['test', 'test'],
    ['Test', 'test'],
    [' DE LOAD ', 'deload'],
    ['tset', undefined],
    ['', undefined],
    [undefined, undefined],
  ])('%j -> %j', (stored, expected) => expect(savedWeekType(stored)).toBe(expected));
});

// A request row's week type is a WeekType (#1685): a typo fails `npm run typecheck`.
export const typoRow: CustomProgramSpecRow = {
  week: 1, offset: 0, order: 1, lift: 'Bench Press', increment: 5, sets: 3, reps: 10, amrap: false,
  warmUpPct: '0.5', wtDecrementPct: 0, activation: '',
  // @ts-expect-error 'tset' is not a WeekType
  weekType: 'tset',
};
