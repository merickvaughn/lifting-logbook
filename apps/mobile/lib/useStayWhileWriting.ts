import { useNavigation } from '@react-navigation/native';
import { useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import { router } from 'expo-router';

/**
 * Keeps a screen open while it writes (#3307). Leaving mid-write (Back or the header's arrow)
 * would hide a failure the screen shows, so it asks the lifter to wait instead. `leave` goes
 * back once a write is done, and the hold lets that one through.
 *
 * This listens for `beforeRemove` itself rather than using `usePreventRemove`. That hook turns
 * the native stack's prevent-dismiss option on while the write runs and off as the screen goes
 * back, and updating the closing screen's header crashed react-native-screens on Android
 * ("ScreenStackFragment added into a non-stack container") on the emulator. The screens using
 * this turn off the swipe-back gesture instead, the one way back a listener can't stop.
 */
export function useStayWhileWriting(busy: boolean, message: string): { leave: () => void } {
  const navigation = useNavigation();
  const busyNow = useRef(busy);
  busyNow.current = busy;
  const leaving = useRef(false);
  useEffect(
    () =>
      navigation.addListener('beforeRemove', (e) => {
        if (leaving.current || !busyNow.current) return;
        e.preventDefault();
        Alert.alert('Wait a moment', message, [{ text: 'Wait', style: 'cancel' }]);
      }),
    [navigation, message],
  );
  return {
    leave: () => {
      leaving.current = true;
      router.back();
    },
  };
}
