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
    render(<ComplianceSection detail={complianceDetail(response(), [])} />);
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
          [],
        )}
      />,
    );
    // Says what "(legitimate)" means where it's used (the usability test, #3466).
    expect(
      screen.getByText('Injury, excessive fatigue and illness are legitimate reasons. Workouts skipped for them still count as missed.'),
    ).toBeInTheDocument();
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Injury (legitimate)3 workouts');
    expect(items[0]).toHaveTextContent('Injury has come up in 2 macrocycles. This can point at training intensity and volume.');
    expect(items[1]).toHaveTextContent('Other1 workout');
    expect(items[1]).not.toHaveTextContent('legitimate');
  });

  it('shows no figure, only that nothing was due, for an empty quarter', () => {
    render(<ComplianceSection detail={complianceDetail(response({ due: 0, done: 0, missed: 0, percent: null }), [])} />);
    expect(screen.queryByText(/of workouts done/)).toBeNull();
    expect(screen.getByText('No workouts were due in the last 91 days, in all your programs.')).toBeInTheDocument();
  });

  // spec: requirement-353
  it('lists each missed workout by date and program, linking the ones a workout page can show', () => {
    const missedWorkouts = [
      { date: '2026-12-28', program: 'stronglifts', macrocycleNum: 2, workoutNum: 4, skipReason: null, skipped: false, current: true },
      { date: '2026-11-04', program: 'rpt', macrocycleNum: 1, workoutNum: 2, skipReason: 'travel' as const, skipped: true, current: false },
    ];
    render(
      <ComplianceSection
        detail={complianceDetail(response({ done: 8, missed: 2, percent: 80, missedWorkouts }), [{ id: 'rpt', name: 'My RPT' }])}
      />,
    );
    expect(screen.getByText('8 of 10 due workouts done in the last 91 days, in all your programs. 2 workouts missed.')).toBeInTheDocument();
    const list = screen.getByRole('heading', { name: 'Missed workouts' }).nextElementSibling as HTMLElement;
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Mon, Dec 28StrongLifts 5×5 · macrocycle 2, workout 4Not logged');
    expect(within(items[0]).getByRole('link', { name: 'StrongLifts 5×5 · macrocycle 2, workout 4' })).toHaveAttribute('href', '/macrocycle/2/workout/4');
    // An older macrocycle's workout has no page to open.
    expect(items[1]).toHaveTextContent('Wed, Nov 4My RPT · macrocycle 1, workout 2Skipped: Travel');
    expect(within(items[1]).queryByRole('link')).toBeNull();
    expect(screen.getByText('Only your current macrocycle’s workouts can be opened.')).toBeInTheDocument();
  });

  it('says so when compliance could not be read', () => {
    render(<ComplianceSection detail={null} />);
    expect(screen.getByRole('status')).toHaveTextContent('We couldn’t load your compliance just now.');
  });
});
