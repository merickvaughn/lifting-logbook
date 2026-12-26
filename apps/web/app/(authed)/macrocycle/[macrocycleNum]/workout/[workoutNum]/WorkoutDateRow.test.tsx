import { fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import WorkoutDateRow, { earliestTodayAnywhere } from './WorkoutDateRow';

// #3039: the prompt appeared only after mount, so the sets below it moved down on hydration (#2484).
describe('before mount (the server render)', () => {
  it('names a date already past in every time zone', () => {
    const html = renderToStaticMarkup(<WorkoutDateRow date="2025-01-06" error={null} onChange={() => {}} offerToday />);
    expect(html).toContain('Training today?');
  });

  it('leaves out a date that may still be today somewhere, until the lifter’s day is known', () => {
    const today = new Date().toISOString().slice(0, 10);
    const html = renderToStaticMarkup(<WorkoutDateRow date={today} error={null} onChange={() => {}} offerToday />);
    expect(html).not.toContain('Training today?');
  });

  it('leaves it out when a change no longer moves the workout', () => {
    const html = renderToStaticMarkup(<WorkoutDateRow date="2025-01-06" error={null} onChange={() => {}} />);
    expect(html).not.toContain('Training today?');
  });
});

describe('earliestTodayAnywhere', () => {
  it('is the day at UTC−12', () => {
    expect(earliestTodayAnywhere(Date.UTC(2026, 11, 26, 11, 59))).toBe('2026-12-25');
    expect(earliestTodayAnywhere(Date.UTC(2026, 11, 26, 12, 0))).toBe('2026-12-26');
  });
});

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
