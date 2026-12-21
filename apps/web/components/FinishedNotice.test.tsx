import { render, screen } from '@testing-library/react';
import { finishedHref, finishedWorkoutNum } from '@/lib/finishedFlag';
import FinishedNotice from './FinishedNotice';

describe('finishedFlag (#2198)', () => {
  it('builds the URL Finish workout goes to', () => {
    expect(finishedHref('/history', 3)).toBe('/history?finished=3');
    expect(finishedHref('/macrocycle/2', 14)).toBe('/macrocycle/2?finished=14');
  });

  it('reads a positive whole workout number, and nothing else', () => {
    expect(finishedWorkoutNum('3')).toBe(3);
    expect(finishedWorkoutNum('14')).toBe(14);
    for (const value of [undefined, '', '0', '-1', '1.5', '03', 'abc', '<b>1</b>', ['1', '2']]) {
      expect(finishedWorkoutNum(value)).toBeNull();
    }
  });
});

describe('FinishedNotice (#2198)', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('says the workout finished in a status message that takes focus', () => {
    window.history.replaceState(null, '', '/macrocycle/1?finished=4');
    render(<FinishedNotice message="Workout 4 finished." />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Workout 4 finished.');
    expect(status).toHaveFocus();
  });

  it('says nothing when the URL no longer has the flag, as on Back to a cached page', () => {
    window.history.replaceState(null, '', '/macrocycle/1');
    const { container } = render(<FinishedNotice message="Workout 4 finished." />);
    expect(container).toBeEmptyDOMElement();
    expect(document.body).toHaveFocus();
  });

  it('keeps the message when the page refreshes without the flag, so nothing under it moves (#2416)', () => {
    window.history.replaceState(null, '', '/macrocycle/1/workout/1?saved=squat');
    const { rerender } = render(<FinishedNotice flag="saved" message="Saved Squat’s settings." />);
    expect(window.location.search).toBe('');
    rerender(<FinishedNotice flag="saved" message={null} />);
    expect(screen.getByRole('status')).toHaveTextContent('Saved Squat’s settings.');
  });

  it('takes the flag off the URL, keeping the rest, so a reload doesn’t say it again', () => {
    window.history.replaceState(null, '', '/history?program=p1&finished=4#lifts');
    render(<FinishedNotice message="Non-cycle workout 4 finished." />);
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe('/history?program=p1#lifts');
  });

  it('says a lift was added on Manage Lifts, in a status message that takes focus (#2555)', () => {
    window.history.replaceState(null, '', '/macrocycle/1/workout/2/detail/manage-lifts?added=Push-up');
    render(<FinishedNotice flag="added" message="Added Push-up." />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Added Push-up.');
    expect(document.activeElement).toBe(status);
    expect(window.location.search).toBe('');
  });

  it('renders nothing, and leaves focus and the URL alone, with no message', () => {
    window.history.replaceState(null, '', '/history?finished=x');
    const { container } = render(<FinishedNotice message={null} />);
    expect(container).toBeEmptyDOMElement();
    expect(document.body).toHaveFocus();
    expect(window.location.search).toBe('?finished=x');
  });
});
