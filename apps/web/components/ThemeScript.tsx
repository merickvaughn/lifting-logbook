'use client';

import { useLayoutEffect } from 'react';
import { ensureThemeScript } from '@/lib/color-mode';

/**
 * Applies the stored theme on a page whose `<head>` theme script never ran: the error shell Next
 * sends when server rendering fails, which the browser then renders in full (#2120). Runs before
 * paint, so that page doesn't flash light either. Renders nothing.
 */
export function ThemeScript() {
  useLayoutEffect(ensureThemeScript, []);
  return null;
}
