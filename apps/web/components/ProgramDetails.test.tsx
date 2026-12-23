import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PROGRAMS } from '@lifting-logbook/view-models';
import ProgramDetails from './ProgramDetails';

const program = (id: string) => {
  const found = PROGRAMS.find((p) => p.id === id);
  if (!found) throw new Error(`Test setup: no program ${id}`);
  return found;
};

// #2096: a program's progression and deloads show one sentence; the rest is a tap away.
describe('ProgramDetails — explanations on demand', () => {
  it('shows the first sentence of the progression and keeps the rest behind "More about progression"', async () => {
    const user = userEvent.setup();
    render(<ProgramDetails program={program('javorek-complexes')} headingLevel="h4" />);

    expect(screen.getByText('Rounds build from 2 to 4 over the four weeks, as Javorek has a newcomer build up.')).toBeVisible();
    const rest = screen.getByText(/^The weight rises across a day’s rounds/);
    expect(rest).not.toBeVisible();

    await user.click(screen.getByText('More about progression'));
    expect(rest).toBeVisible();
    expect(rest).toHaveTextContent('Complex sets never change a training max.');
  });

  it('shows a one-sentence text whole, with no control', () => {
    render(<ProgramDetails program={program('javorek-complexes')} headingLevel="h4" />);
    expect(screen.getByText('None: the program is four weeks of light complexes.')).toBeVisible();
    expect(screen.queryByText('More about deloads')).not.toBeInTheDocument();
  });

  it('keeps the deloads detail behind its own control where there is more to say', async () => {
    const user = userEvent.setup();
    render(<ProgramDetails program={program('starting-strength')} headingLevel="h4" />);
    const rest = screen.getByText('Deloads are reactive — triggered by stall, not scheduled.');
    expect(rest).not.toBeVisible();
    await user.click(screen.getByText('More about deloads'));
    expect(rest).toBeVisible();
  });
});
