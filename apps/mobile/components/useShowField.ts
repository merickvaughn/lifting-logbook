import { useCallback, useEffect, useRef } from 'react';
import type { View } from 'react-native';

import { useShowView } from './Screen';

/** The key of the view that holds a form's message about no one field. */
const FORM = '';

/**
 * Scrolls a refused save's message into sight: the field it names, or the form's own message.
 * The Save button is at the form's foot and a field such as the name at its head, so without this
 * a refusal looked like a tap that did nothing (#3181). Returns a ref for the view around each
 * field, keyed by the field names the error can carry; `refFor()` with no names is the form's own.
 */
export function useShowField(error: { message: string; field?: string } | null) {
  const views = useRef(new Map<string, View>());
  const showView = useShowView();

  useEffect(() => {
    if (error === null) return;
    const view = views.current.get(error.field ?? FORM);
    if (view) showView(view);
  }, [error, showView]);

  return useCallback(
    (...fields: string[]) =>
      (view: View | null) => {
        for (const field of fields.length > 0 ? fields : [FORM]) {
          if (view) views.current.set(field, view);
          else views.current.delete(field);
        }
      },
    [],
  );
}
