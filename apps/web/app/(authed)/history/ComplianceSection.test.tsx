import { render, screen, within } from '@testing-library/react';
import { complianceDetail } from '@lifting-logbook/view-models';
import type { ComplianceResponse } from '@lifting-logbook/types';
import ComplianceSection from './ComplianceSection';

const response = (over: Partial<ComplianceResponse> = {}): ComplianceResponse => ({
  windowStart: '2026-10-02',
  windowEnd: '2026-12-31',
  due: 10,
  done: 9,
  missed: 1,
  legitimateMisses: 0,
  percent: 90,
  goal: 90,
  reasons: [],
  ...over,
});

describe('ComplianceSection (#3339)', () => {
  // spec: requirement-323
  it('names the section, says it meets the goal, and links to change the goal', () => {
    render(<ComplianceSection detail={complianceDetail(response())} />);
    const section = screen.getByRole('region', { name: 'Program compliance' });
    expect(within(section).getByText('90% of workouts done · goal 90%')).toBeInTheDocument();
    expect(within(section).getByText('Meets your goal')).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: 'Change your goal' })).toHaveAttribute('href', '/settings/schedule#goal');
    // No skips, so no list of reasons.
    expect(within(section).queryByRole('list')).toBeNull();
  });

  // spec: requirement-324
  it('lists each reason with its count, marks the legitimate ones, and notes one that recurs', () => {
    render(
      <ComplianceSection
        detail={complianceDetail(
          response({
            reasons: [
              { reason: 'injury', count: 3, macrocycles: 2, recurring: true },
              { reason: 'other', count: 1, macrocycles: 1, recurring: false },
            ],
          }),
        )}
      />,
    );
    // Says what "(legitimate)" means where it's used (the usability test, #3466).
    expect(
      screen.getByText('Injury, excessive fatigue and illness are legitimate reasons: they still count as missed, but are shown apart.'),
    ).toBeInTheDocument();
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Injury (legitimate)3 workouts');
    expect(items[0]).toHaveTextContent('Injury has come up in 2 macrocycles. This can point at training intensity and volume.');
    expect(items[1]).toHaveTextContent('Other1 workout');
    expect(items[1]).not.toHaveTextContent('legitimate');
  });

  it('shows no figure, only that nothing was due, for an empty quarter', () => {
    render(<ComplianceSection detail={complianceDetail(response({ due: 0, done: 0, missed: 0, percent: null }))} />);
    expect(screen.queryByText(/of workouts done/)).toBeNull();
    expect(screen.getByText('No workouts were due in the last 91 days.')).toBeInTheDocument();
  });

  it('says so when compliance could not be read', () => {
    render(<ComplianceSection detail={null} />);
    expect(screen.getByRole('status')).toHaveTextContent('We couldn’t load your compliance just now.');
  });
});
