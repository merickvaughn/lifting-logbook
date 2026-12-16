import { useEffect, useRef } from 'react';

/**
 * Catches keyboard focus when deleting a set takes its row off the page (#2483): an extra set
 * leaves the list, at once or with the page's refresh, and deleting a group's set can end the round
 * or the group. A row that stays keeps focus itself (`useRowFocus`).
 *
 * Give the returned function the deleted set's row. `onGone` runs once that row has left the page
 * and focus went with it. A lifter who has since gone on to something else is left there.
 */
export function useDeletedRow(onGone: () => void): (row: HTMLElement | null) => void {
  const deleted = useRef<HTMLElement | null>(null);

  // After every render, since the row can leave with any of them.
  useEffect(() => {
    const row = deleted.current;
    if (!row) return;
    const active = document.activeElement;
    const lost = !active || active === document.body;
    if (row.isConnected && (lost || row.contains(active))) return;
    deleted.current = null;
    if (lost) onGone();
  });

  return (row) => {
    deleted.current = row;
  };
}
