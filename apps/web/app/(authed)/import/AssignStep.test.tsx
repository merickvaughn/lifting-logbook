import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@/lib/__tests__/fastUserEvent';
import type { AssignStretch, ImportAssignResponse } from '@lifting-logbook/types';
import { initialDraft, type AssignDraft } from '@lifting-logbook/view-models/import';
import AssignStep from './AssignStep';

// Setting every macrocycle's program and status at once at Assign (#1492).
// spec: requirement-264

function stretch(dates: string[], over: Partial<AssignStretch> = {}): AssignStretch {
  return {
    program: 'rpt',
    matched: true,
    liftsOutsideProgram: [],
    candidateProgram: null,
    fileMacrocycleNum: null,
    fileGroup: null,
    stored: { kind: 'new' },
    startDate: dates[0]!,
    endDate: dates[dates.length - 1]!,
    sessions: dates.map((date) => ({ date, workoutNum: null, lifts: ['Squat'], sets: 3 })),
    completedWorkouts: dates.length,
    expectedWorkouts: 24,
    status: 'completed',
    fileStatus: null,
    reasons: {
      start: { kind: 'first-session' },
      program: { kind: 'lifts', tiedWith: [], bySetOrder: false },
      status: { kind: 'all-workouts-done' },
    },
    ...over,
  };
}

function assignRes(over: Partial<ImportAssignResponse> = {}): ImportAssignResponse {
  return {
    importDate: '2026-11-13',
    sessions: 4,
    stretches: [
      // Settled: a suggestion with a status, so its card starts collapsed.
      stretch(['2026-01-01', '2026-01-03']),
      // Unsettled: no status yet, so its card is open.
      stretch(['2026-02-01', '2026-02-03'], { status: null }),
    ],
    lone: [],
    nonCycle: [],
    unnumbered: [],
    conflicts: [],
    undatedRows: 0,
    exported: false,
    // Custom programs, so the names don't depend on the built-in catalog's wording.
    programs: [
      { id: 'rpt', name: 'RPT', workouts: 24, weeks: 8 },
      { id: 'lg', name: 'LG Modified', workouts: 0, weeks: 0 },
    ],
    lifts: [{ name: 'Squat', metadataLift: 'Squat', programs: ['rpt', 'lg'], progression: 'linear' }],
    suggestions: null,
    continue: null,
    ...over,
  };
}

function renderStep(res: ImportAssignResponse) {
  const changes: AssignDraft[] = [];
  function Harness() {
    const [draft, setDraft] = useState(() => initialDraft(res));
    return (
      <AssignStep
        res={res}
        draft={draft}
        onChange={(next) => {
          changes.push(next);
          setDraft(next);
        }}
        onConfirmLift={jest.fn()}
        liftSaves={new Map()}
        failedLiftSaves={new Set()}
        onSaveLift={jest.fn()}
        overwriteCounts={{ loadScopes: jest.fn(), loadRange: jest.fn(), scopes: null, range: null }}
      />
    );
  }
  render(<Harness />);
  return { last: () => changes[changes.length - 1]! };
}

const panel = () => screen.getByRole('region', { name: 'EVERY MACROCYCLE' });

describe('AssignStep: every macrocycle at once (#1492)', () => {
  it('files every stretch under one program, the collapsed one included', async () => {
    const user = userEvent.setup();
    const { last } = renderStep(assignRes());
    // The settled stretch is collapsed, so its own Program picker isn't on the page.
    expect(screen.queryByRole('combobox', { name: 'Program for RPT from Jan 1, 2026' })).not.toBeInTheDocument();

    const apply = within(panel()).getByRole('button', { name: 'Apply program to all' });
    // Nothing is chosen yet, so the button changes nothing and says why.
    expect(apply).toHaveAttribute('aria-disabled', 'true');
    await user.click(apply);
    expect(within(panel()).getByRole('status')).toHaveTextContent('Choose a program first.');
    const select = within(panel()).getByRole('combobox', { name: 'Program for every macrocycle' });
    await user.selectOptions(select, 'lg');
    await user.click(apply);

    expect(last().stretches.map((s) => s.program)).toEqual(['lg', 'lg']);
    expect(within(panel()).getByRole('status')).toHaveTextContent('Filed all 2 macrocycles under LG Modified.');
    // The select goes back to its prompt, so it doesn't claim every macrocycle still has it later.
    expect(select).toHaveValue('');

    // Applying what every macrocycle already has isn't reported as a change.
    await user.selectOptions(select, 'lg');
    await user.click(apply);
    expect(within(panel()).getByRole('status')).toHaveTextContent('All 2 macrocycles are already under LG Modified.');
  });

  it('gives every stretch one status, the collapsed one included', async () => {
    const user = userEvent.setup();
    const { last } = renderStep(assignRes());
    await user.selectOptions(within(panel()).getByRole('combobox', { name: 'Status for every macrocycle' }), 'abandoned');
    await user.click(within(panel()).getByRole('button', { name: 'Apply status to all' }));

    expect(last().stretches.map((s) => [s.status, s.statusChosen])).toEqual([
      ['abandoned', true],
      ['abandoned', true],
    ]);
    expect(within(panel()).getByRole('status')).toHaveTextContent('Gave 2 macrocycles the status Unfinished.');
    expect(screen.getByTestId('assign-decisions')).toHaveTextContent('Nothing left to decide.');
  });

  it('leaves the run continued as the current macrocycle in progress', async () => {
    const user = userEvent.setup();
    const res = assignRes({
      stretches: [
        stretch(['2026-01-01', '2026-01-03']),
        stretch(['2026-02-01', '2026-02-03'], { status: null }),
        stretch(['2026-03-01', '2026-03-03'], { status: 'in-progress' }),
      ],
      continue: { stretch: 2, live: null, maxes: [{ lift: 'Squat', name: 'Squat', current: 200, computed: 210 }] },
    });
    const { last } = renderStep(res);
    await user.click(screen.getByRole('checkbox', { name: 'Continue RPT from Mar 1, 2026 as my current macrocycle' }));
    expect(within(panel()).getByText(/RPT from Mar 1, 2026 continues as your current macrocycle/)).toBeInTheDocument();

    await user.selectOptions(within(panel()).getByRole('combobox', { name: 'Status for every macrocycle' }), 'completed');
    await user.click(within(panel()).getByRole('button', { name: 'Apply status to all' }));

    expect(last().stretches.map((s) => s.status)).toEqual(['completed', 'completed', 'in-progress']);
    expect(last().continued).not.toBeNull();
    expect(within(panel()).getByRole('status')).toHaveTextContent(
      'Gave 1 of 2 macrocycles the status Completed; the others already had it.',
    );
  });

  it('isn’t offered for a single macrocycle', () => {
    renderStep(assignRes({ stretches: [stretch(['2026-01-01'])] }));
    expect(screen.queryByRole('region', { name: 'EVERY MACROCYCLE' })).not.toBeInTheDocument();
  });
});
