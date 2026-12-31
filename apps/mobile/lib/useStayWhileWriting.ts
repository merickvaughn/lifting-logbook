import { usePreventRemove } from '@react-navigation/native';
import { useEffect } from 'react';
import { Alert } from 'react-native';
import { router } from 'expo-router';

/**
 * Keeps a screen open while it writes, and goes back once the write is `done` (#3307). Leaving
 * mid-write (Back, a swipe or the header's arrow) would hide a failure the screen shows, so it asks
 * the lifter to wait instead. Going back waits for `busy` to clear, so the hold doesn't stop it.
 */
export function useStayWhileWriting(busy: boolean, done: boolean, message: string): void {
  usePreventRemove(busy, () => {
    Alert.alert('Wait a moment', message, [{ text: 'Wait', style: 'cancel' }]);
  });
  useEffect(() => {
    if (done && !busy) router.back();
  }, [done, busy]);
}
