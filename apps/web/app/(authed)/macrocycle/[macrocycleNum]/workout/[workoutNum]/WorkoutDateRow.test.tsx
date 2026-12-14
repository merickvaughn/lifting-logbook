import { render, screen } from '@testing-library/react';
import WorkoutDateRow from './WorkoutDateRow';

// #2226: a failed date change is announced, not only shown.
describe('WorkoutDateRow', () => {
  it('announces why the last date change failed', () => {
    render(<WorkoutDateRow date="2026-12-13" error="Couldn't save the date." onChange={() => {}} />);
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't save the date.");
  });

  it('has no alert when nothing failed', () => {
    render(<WorkoutDateRow date="2026-12-13" error={null} onChange={() => {}} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
