/**
 * A stand-in for expo-notifications (#3440), whose own module needs a native side jest-expo doesn't
 * mock completely: its `useLastNotificationResponse` throws on render. Scheduling and cancelling
 * are spies that resolve; no notification was ever tapped. `workoutReminders.test.tsx` and
 * `reminders.test.tsx` replace it with their own to check what was scheduled.
 */
export const AndroidImportance = { DEFAULT: 3, HIGH: 4 };
export const SchedulableTriggerInputTypes = { DATE: 'date' };

export const setNotificationChannelAsync = jest.fn(() => Promise.resolve(null));
export const scheduleNotificationAsync = jest.fn((request: { identifier?: string }) => Promise.resolve(request.identifier ?? ''));
export const cancelScheduledNotificationAsync = jest.fn(() => Promise.resolve());
export const dismissNotificationAsync = jest.fn(() => Promise.resolve());
export const useLastNotificationResponse = jest.fn(() => undefined);
export const clearLastNotificationResponse = jest.fn();
