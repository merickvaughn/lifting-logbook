/**
 * How far above the bottom edge a screen keeps a view it shows, on top of the device's own bottom
 * inset (its navigation bar or home indicator, which the edge-to-edge app draws under) (#2528).
 */
export const SHOW_MARGIN = 16;

/** How far below the top edge a screen puts a view a child asks to scroll to (#3302). */
export const TOP_MARGIN = 16;

/**
 * The scroll offset that brings a view fully into sight, or null when nothing needs to move: the
 * least scroll that shows its bottom `gap` clear of the edge, but never so far that its top goes
 * off the top (#2528). A view above the visible part is scrolled to its top.
 *
 * `top` and `height` are the view's place in the scrolled content; `offset` is how far the content
 * is scrolled, `viewport` the visible height and `gap` the room kept under the view, all in dp.
 */
export function offsetToShow({
  top,
  height,
  offset,
  viewport,
  gap,
}: {
  top: number;
  height: number;
  offset: number;
  viewport: number;
  gap: number;
}): number | null {
  if (top < offset) return top;
  const target = Math.min(top + height - (viewport - gap), top);
  return target > offset ? target : null;
}
