/**
 * How far a screen keeps a view it shows clear of its bottom edge: room for Android's navigation
 * bar, which the app draws under (#2528). The app has no safe-area provider, so this is fixed.
 */
export const SHOW_BOTTOM_GAP = 48;

/**
 * The scroll offset that brings a view fully into sight, or null when nothing needs to move: the
 * least scroll that shows its bottom `gap` clear of the edge, but never so far that its top goes
 * off the top (#2528). A view above the visible part is scrolled to its top.
 *
 * `top` and `height` are the view's place in the scrolled content; `offset` is how far the content
 * is scrolled and `viewport` the visible height, all in dp.
 */
export function offsetToShow({
  top,
  height,
  offset,
  viewport,
  gap = SHOW_BOTTOM_GAP,
}: {
  top: number;
  height: number;
  offset: number;
  viewport: number;
  gap?: number;
}): number | null {
  if (top < offset) return top;
  const target = Math.min(top + height - (viewport - gap), top);
  return target > offset ? target : null;
}
