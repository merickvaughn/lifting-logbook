import { useCallback, useRef } from 'react';

/**
 * Idempotency keys for a component's writes (#1662), one per write it means to make. A failed
 * save keeps its key, so trying the same write again sends it again and the API answers with the
 * first response if that save in fact reached it. Once a save succeeds, `done` drops its key, so
 * the same write made on purpose again gets a new one.
 */
export function useIdempotencyKeys(): { keyFor: (write: string) => string; done: (write: string) => void } {
  const keys = useRef(new Map<string, string>());
  const keyFor = useCallback((write: string) => {
    let key = keys.current.get(write);
    if (key === undefined) {
      key = crypto.randomUUID();
      keys.current.set(write, key);
    }
    return key;
  }, []);
  const done = useCallback((write: string) => {
    keys.current.delete(write);
  }, []);
  return { keyFor, done };
}
