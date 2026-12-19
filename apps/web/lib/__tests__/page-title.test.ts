import { pageTitle } from '../page-title';

describe('pageTitle (#2523)', () => {
  it("puts the page's name first and the app last", () => {
    expect(pageTitle('Timer', 'Workout 3')).toBe('Timer — Workout 3 — Lifting Logbook');
    expect(pageTitle('Programs')).toBe('Programs — Lifting Logbook');
  });
});
