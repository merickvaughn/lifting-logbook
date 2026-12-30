import { useCallback, useEffect, useRef } from 'react';
import { Keyboard, type FlatList } from 'react-native';

/**
 * Brings the row being edited to the top of a list when the keyboard opens: the screen shrinks
 * above the keyboard, but a FlatList doesn't follow the focused field (#3267). Give the returned
 * `listRef` and `onScrollToIndexFailed` to the FlatList. Used by Lift History and by weigh-ins in
 * Measurements (#3284).
 */
export function useScrollToEditedRow<T>(rows: readonly T[], editedKey: string | undefined, keyOf: (row: T) => string) {
  const listRef = useRef<FlatList<T>>(null);
  const latest = useRef({ rows, editedKey, keyOf });
  useEffect(() => {
    latest.current = { rows, editedKey, keyOf };
  });
  // Read when called, not when scheduled, so a list that changed since can't be scrolled out of range.
  const scrollToEdit = useCallback(() => {
    const { rows: now, editedKey: key, keyOf: keyOfNow } = latest.current;
    const index = key === undefined ? -1 : now.findIndex((row) => keyOfNow(row) === key);
    if (index >= 0) listRef.current?.scrollToIndex({ index, viewPosition: 0 });
  }, []);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', scrollToEdit);
    return () => shown.remove();
  }, [scrollToEdit]);
  // A row not yet measured can't be scrolled to: scroll near it, then to it once drawn.
  const onScrollToIndexFailed = useCallback(
    ({ index, averageItemLength }: { index: number; averageItemLength: number }) => {
      listRef.current?.scrollToOffset({ offset: index * averageItemLength });
      setTimeout(scrollToEdit, 100);
    },
    [scrollToEdit],
  );
  return { listRef, onScrollToIndexFailed };
}
