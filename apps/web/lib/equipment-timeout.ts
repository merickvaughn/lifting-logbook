import { withTimeout } from '@/lib/with-timeout';

/**
 * How long a screen waits for the lifter's equipment before going on without it: the workout
 * page's marks (#2288), and the focus pools and Add Lift order (#2289), on the server and in the
 * browser. At 1.5 s a busy server dropped the marks in the usability test (#2288).
 */
export const EQUIPMENT_TIMEOUT_MS = 3000;

/**
 * An equipment read that can't hold a screen up or break it (#2289): a failed read reports and
 * gives `fallback`, and one slower than `EQUIPMENT_TIMEOUT_MS` warns and gives it too. The
 * equipment only narrows what a screen offers, so the fallback is everything it offered before.
 */
export function withEquipmentFallback<T>(
  read: Promise<T>,
  fallback: T,
  onFailed: (err: unknown) => void,
  onSlow: () => void,
): Promise<T> {
  // fallback-covered-by: apps/web/lib/__tests__/loadOwnedEquipment.test.ts
  const settled = read.catch((err: unknown) => {
    onFailed(err);
    return fallback;
  });
  return withTimeout(settled, EQUIPMENT_TIMEOUT_MS, fallback, onSlow);
}
