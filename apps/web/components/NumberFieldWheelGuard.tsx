'use client';

import { useEffect } from 'react';

/**
 * Stops the mouse wheel from changing a focused number field (#2394). A browser may step a focused
 * `type="number"` input when the wheel turns over it, so scrolling the page just after a save could
 * leave a stray number in Reps. A read-only field isn't stepped, and the page scrolls instead, so
 * the field is read-only for that one event. Blurring the field would lose the lifter's place in
 * the form, and cancelling the event would stop the page scrolling.
 *
 * One listener in the root layout, so it covers every number field in the app.
 */
export function NumberFieldWheelGuard() {
  useEffect(() => {
    function onWheel({ target }: WheelEvent) {
      if (!(target instanceof HTMLInputElement) || target.type !== 'number') return;
      if (target !== document.activeElement || target.readOnly) return;
      target.readOnly = true;
      // The browser acts on the event after every listener has run, so undo it in a later task.
      setTimeout(() => {
        target.readOnly = false;
      }, 0);
    }
    const options = { capture: true, passive: true };
    window.addEventListener('wheel', onWheel, options);
    return () => window.removeEventListener('wheel', onWheel, options);
  }, []);
  return null;
}
