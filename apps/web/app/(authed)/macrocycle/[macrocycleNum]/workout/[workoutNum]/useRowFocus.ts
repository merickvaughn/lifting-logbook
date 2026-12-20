import { useEffect, useRef } from 'react';

/** A control of a set's row that can take focus, marked with `data-row-focus`. */
export type RowControl = 'edit' | 'weight' | 'submit' | 'delete' | 'drop' | 'undo';

/**
 * Keeps keyboard focus in a set's row (#2483). Logging, editing, saving, deleting or dropping a set
 * replaces the button that was pressed, or disables it while the write runs, and focus would fall
 * to the page. `moveTo` names the control to take it, once the row shows that control.
 *
 * Focus moves only from nowhere or from within the row, so a lifter who went on to another set
 * while this one was saving isn't pulled back.
 */
export function useRowFocus() {
  const row = useRef<HTMLLIElement>(null);
  const next = useRef<RowControl | null>(null);

  // After every render: the write's own render and the parent's both lead here.
  useEffect(() => {
    if (next.current === null) return;
    const target = row.current?.querySelector<HTMLElement>(`[data-row-focus="${next.current}"]:enabled`);
    if (!target) return;
    const toEdit = next.current === 'edit';
    next.current = null;
    const active = document.activeElement;
    if (active && active !== document.body && !row.current?.contains(active)) return;
    // Edit takes the place of the button just pressed: a lifter who scrolled on while the set was
    // saving isn't scrolled back to it.
    target.focus({ preventScroll: toEdit });
  });

  return {
    row,
    moveTo(control: RowControl) {
      next.current = control;
    },
  };
}
