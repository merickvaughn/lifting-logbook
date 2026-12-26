import { fireEvent, render, screen } from '@testing-library/react';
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

  // #2940 review: today was read once on mount, so a page left open past midnight offered yesterday.
  describe('across midnight', () => {
    afterEach(() => jest.useRealTimers());

    it('offers the new day, and moves to it', () => {
      jest.useFakeTimers({ now: new Date(2026, 11, 25, 23, 58) });
      const onChange = jest.fn();
      const { rerender } = render(<WorkoutDateRow date="2026-12-25" error={null} onChange={onChange} offerToday />);
      expect(screen.queryByRole('button', { name: 'Move workout to today' })).not.toBeInTheDocument();

      jest.setSystemTime(new Date(2026, 11, 26, 0, 5));
      rerender(<WorkoutDateRow date="2026-12-25" error={null} onChange={onChange} offerToday />);
      fireEvent.click(screen.getByRole('button', { name: 'Move workout to today' }));
      expect(onChange).toHaveBeenCalledWith('2026-12-26');
    });
  });
});
