import { offsetToShow } from './showInScroll';

// #2528: the screen scrolls just enough to show a chosen area's answer, clear of Android's
// navigation bar, and never so far that the area's button goes off the top.
describe('offsetToShow', () => {
  const viewport = 700;
  const gap = 48;

  it('scrolls a view below the bottom edge up until its bottom is the gap above the edge', () => {
    expect(offsetToShow({ top: 800, height: 100, offset: 0, viewport, gap })).toBe(800 + 100 - (viewport - gap));
  });

  it('counts a view under the gap, though inside the edge, as below it', () => {
    expect(offsetToShow({ top: 560, height: 100, offset: 0, viewport, gap })).toBe(8);
    // With no gap the same view fits.
    expect(offsetToShow({ top: 560, height: 100, offset: 0, viewport, gap: 0 })).toBeNull();
  });

  it('leaves a view already in sight where it is', () => {
    expect(offsetToShow({ top: 300, height: 100, offset: 0, viewport, gap })).toBeNull();
    expect(offsetToShow({ top: 1000, height: 100, offset: 600, viewport, gap })).toBeNull();
  });

  it('brings a view taller than the screen to its top, not past it', () => {
    expect(offsetToShow({ top: 900, height: 1200, offset: 0, viewport, gap })).toBe(900);
    // Already at the top: nothing to do.
    expect(offsetToShow({ top: 900, height: 1200, offset: 900, viewport, gap })).toBeNull();
  });

  it('scrolls back to a view above the part in sight', () => {
    expect(offsetToShow({ top: 100, height: 50, offset: 400, viewport, gap })).toBe(100);
  });
});
