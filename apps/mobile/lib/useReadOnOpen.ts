import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Reads a History view's data when the view first opens, as the web reads it with its tab, and
 * again when the lifter comes back to the tab, so what was recorded on another screen shows: now if
 * the view is open, else when it next opens (#3361). The first focus needs no read: opening makes
 * it. The focus effect reads `active`, `asked` and `refresh` through a ref, so a change of view or
 * a new `refresh` doesn't re-run it, and a focus always calls the latest `refresh`.
 */
export function useReadOnOpen(active: boolean, refresh: () => void): void {
  const [asked, setAsked] = useState(false);

  useEffect(() => {
    if (active && !asked) {
      setAsked(true);
      refresh();
    }
  }, [active, asked, refresh]);

  const focused = useRef(false);
  const latest = useRef({ active, asked, refresh });
  useEffect(() => {
    latest.current = { active, asked, refresh };
  });
  useFocusEffect(
    useCallback(() => {
      const now = latest.current;
      if (focused.current && now.asked) {
        if (now.active) now.refresh();
        else setAsked(false);
      }
      focused.current = true;
    }, []),
  );
}
