import { render, screen } from '@testing-library/react';
import { PROGRAMS } from '@lifting-logbook/view-models';
import ProgramDetails from './ProgramDetails';

const program = (id: string) => {
  const p = PROGRAMS.find((entry) => entry.id === id);
  if (!p) throw new Error(`Test setup: no program ${id}`);
  return p;
};

describe('ProgramDetails — weekly sets (#3241)', () => {
  it("shows 5/3/1's weekly sets, though its catalog id differs from its preset id (#976)", () => {
    render(<ProgramDetails program={program('531')} headingLevel="h4" />);
    expect(screen.getByRole('heading', { name: 'Sets per week' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Weekly working sets by muscle group' })).toBeInTheDocument();
  });

  it('leaves the section out for a program with no preset rows', () => {
    const comingSoon = PROGRAMS.find((p) => !p.available);
    if (!comingSoon) throw new Error('Test setup: no coming-soon program');
    render(<ProgramDetails program={comingSoon} headingLevel="h4" />);
    expect(screen.queryByRole('heading', { name: 'Sets per week' })).not.toBeInTheDocument();
  });
});
