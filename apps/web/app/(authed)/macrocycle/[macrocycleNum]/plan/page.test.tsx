import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

jest.mock('@/lib/api', () => ({
  fetchMacrocycleDashboard: jest.fn(),
  fetchProgramSpec: jest.fn(),
}));

jest.mock('@/lib/active-program', () => ({
  // Not in PROGRAM_LENGTHS, so the plan reads it as a repeating program.
  getActiveProgram: jest.fn().mockResolvedValue('my-repeating-program'),
}));

jest.mock('@/lib/userToday', () => ({
  getUserToday: jest.fn().mockResolvedValue('2026-01-05'),
}));

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NOT_FOUND');
  }),
  redirect: jest.fn(() => {
    throw new Error('REDIRECT');
  }),
}));

import { fetchMacrocycleDashboard, fetchProgramSpec } from '@/lib/api';
import ProgramPlanPage from './page';

describe('ProgramPlanPage', () => {
  // A one-week repeating program, as both tests read it.
  beforeEach(() => {
    (fetchMacrocycleDashboard as unknown as jest.Mock).mockResolvedValue({
      program: 'my-repeating-program',
      macrocycleNum: 1,
      macrocycleStartDate: '2026-01-05',
      weeks: [],
    });
    (fetchProgramSpec as unknown as jest.Mock).mockResolvedValue([
      {
        week: 1,
        offset: 0,
        lift: 'Bench Press',
        order: 1,
        increment: 5,
        sets: 1,
        reps: 5,
        amrap: false,
        warmUpPct: '',
        wtDecrementPct: 0,
        activation: '',
      },
    ]);
  });

  // "Phase" now means a diet or training phase on screen (#1562), so a repeating program's list of
  // spans is headed "Weeks" and links to the week (microcycle) glossary entry.
  it('heads a repeating program’s list "Weeks", not "Phases"', async () => {
    const html = renderToStaticMarkup(
      (await ProgramPlanPage({ params: Promise.resolve({ macrocycleNum: '1' }) })) as ReactElement,
    );
    expect(html).toMatch(/<h2[^>]*>Weeks<\/h2>/);
    expect(html).not.toContain('Phases');
    expect(html).toContain('/glossary#microcycle');
  });

  // #1868: the status was a mark and a shade on screen, with the words only for screen readers.
  it('shows each span’s status as visible text, read once', async () => {
    const html = renderToStaticMarkup(
      (await ProgramPlanPage({ params: Promise.resolve({ macrocycleNum: '1' }) })) as ReactElement,
    );
    expect(html).toMatch(/<span aria-hidden="true">◆<\/span> In progress<\/span>/);
    expect(html).not.toContain('title="In progress"');
    expect(html.match(/In progress/g)).toHaveLength(1);
  });
});
