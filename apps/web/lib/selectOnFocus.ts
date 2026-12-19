import type { FocusEvent } from 'react';

/**
 * For a set's filled-in number fields: focusing one selects its number, so typing replaces it
 * rather than adding to it (#2466). A click in a field that already has focus still places the
 * cursor, to change one digit.
 */
export function selectOnFocus(e: FocusEvent<HTMLInputElement>) {
  e.currentTarget.select();
}
