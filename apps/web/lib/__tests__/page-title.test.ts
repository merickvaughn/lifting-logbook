import { notFound } from 'next/navigation';
import { pageTitle, titleNumber } from '../page-title';

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

describe('pageTitle (#2523)', () => {
  it("puts the page's name first and the app last", () => {
    expect(pageTitle('Timer', 'Workout 3')).toBe('Timer — Workout 3 — Lifting Logbook');
    expect(pageTitle('Programs')).toBe('Programs — Lifting Logbook');
  });
});

describe('titleNumber (#2523)', () => {
  it('reads a whole number from 1', () => {
    expect(titleNumber('12')).toBe(12);
    expect(notFound).not.toHaveBeenCalled();
  });

  it.each(['abc', '0', '-1', '1.5', ''])('answers "not found" for %p, as its page does, rather than titling it NaN', (param) => {
    expect(() => titleNumber(param)).toThrow('NEXT_NOT_FOUND');
  });
});
