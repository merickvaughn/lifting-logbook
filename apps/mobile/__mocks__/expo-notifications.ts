/**
 * A stand-in for expo-notifications (#3440), whose own module needs a native side jest-expo doesn't
 * mock completely: its `useLastNotificationResponse` throws on render. Scheduling, cancelling and
 * the permission are spies that resolve; the permission is granted unless `setPermission` says
 * otherwise, and no notification was tapped unless `setLastResponse` gives one.
 * `resetNotifications()` puts all of it back.
 */
type Status = 'granted' | 'denied' | 'undetermined';

let permission: Status = 'granted';
let lastResponse: unknown = null;

export const AndroidImportance = { DEFAULT: 3, HIGH: 4 };
export const SchedulableTriggerInputTypes = { DATE: 'date' };

export const setNotificationChannelAsync = jest.fn(() => Promise.resolve(null));
export const scheduleNotificationAsync = jest.fn((request: { identifier?: string }) => Promise.resolve(request.identifier ?? ''));
export const cancelScheduledNotificationAsync = jest.fn((_id: string) => Promise.resolve());
export const dismissNotificationAsync = jest.fn((_id: string) => Promise.resolve());
// A string, as a test can answer a status outside the three the app knows.
export const getPermissionsAsync = jest.fn((): Promise<{ status: string }> => Promise.resolve({ status: permission }));
export const requestPermissionsAsync = jest.fn(() => {
  if (permission === 'undetermined') permission = 'granted';
  return Promise.resolve({ status: permission });
});
export const setNotificationHandler = jest.fn((_handler: import('expo-notifications').NotificationHandler | null) => undefined);
export const useLastNotificationResponse = jest.fn(() => lastResponse);
export const clearLastNotificationResponse = jest.fn(() => {
  lastResponse = null;
});

export function setPermission(next: Status) {
  permission = next;
}

/** A tap on the notification with this identifier. */
export function setLastResponse(identifier: string | null) {
  lastResponse = identifier === null ? null : { notification: { request: { identifier } } };
}

export function resetNotifications() {
  permission = 'granted';
  lastResponse = null;
  for (const spy of [
    setNotificationChannelAsync,
    scheduleNotificationAsync,
    cancelScheduledNotificationAsync,
    dismissNotificationAsync,
    getPermissionsAsync,
    requestPermissionsAsync,
    setNotificationHandler,
    useLastNotificationResponse,
    clearLastNotificationResponse,
  ]) {
    spy.mockClear();
  }
}
