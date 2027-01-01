import { useNavigation, usePreventRemove } from '@react-navigation/native';
import { useCallback, useEffect, useRef } from 'react';
import { Alert, Platform } from 'react-native';

type Run = (task: () => Promise<void>) => Promise<boolean>;

/**
 * Keeps a screen open while it writes (#3307). Leaving mid-write (Back or the header's arrow)
 * would hide a failure the screen shows, so it asks the lifter to wait instead. Pass the screen's
 * `useSingleFlight` `run` and `busy`; run each task through the returned `run`, which marks the
 * write as it starts, before `busy` reaches the next render. `leave` goes back once a write is
 * done, and the hold lets that one through.
 *
 * On Android the hold is a plain `beforeRemove` listener, which Back and the header arrow both
 * reach. `usePreventRemove` there switched the native stack's prevent-dismiss option as the screen
 * closed, which crashed react-native-screens ("ScreenStackFragment added into a non-stack
 * container") on the emulator. On iOS the header back button pops natively, past any listener, so
 * `usePreventRemove` is kept there: it is what tells the native stack to hold.
 */
export function useStayWhileWriting(runOnce: Run, busy: boolean, message: string): { run: Run; leave: () => void } {
  const navigation = useNavigation();
  const writing = useRef(false);
  const leaving = useRef(false);
  const wait = useCallback(() => Alert.alert('Wait a moment', message, [{ text: 'Wait', style: 'cancel' }]), [message]);

  usePreventRemove(Platform.OS === 'ios' && busy, ({ data }) => {
    if (leaving.current) return navigation.dispatch(data.action);
    wait();
  });
  useEffect(() => {
    if (Platform.OS === 'ios') return undefined;
    return navigation.addListener('beforeRemove', (e) => {
      if (leaving.current || !writing.current) return;
      e.preventDefault();
      wait();
    });
  }, [navigation, wait]);

  const run = useCallback<Run>(
    (task) =>
      runOnce(async () => {
        writing.current = true;
        try {
          await task();
        } finally {
          writing.current = false;
        }
      }),
    [runOnce],
  );
  return {
    run,
    leave: () => {
      leaving.current = true;
      // This screen's own navigation, so a screen pushed on top meanwhile isn't the one closed.
      // There is always a screen under it: the signed-in stack's anchor is the tabs.
      navigation.goBack();
    },
  };
}
