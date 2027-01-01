import { useNavigation, usePreventRemove } from '@react-navigation/native';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

/**
 * Asks before the screen is left while `hold()` is true (#3459). `ask` shows the question and
 * calls `leave` if the lifter goes anyway. `hold` is read when the lifter leaves as well as on each
 * render, so a save that ends in the same tick as its own `router.back()` goes without asking.
 *
 * On Android the hold is a plain `beforeRemove` listener, which Back and the header arrow both
 * reach. `usePreventRemove` there switches the native stack's prevent-dismiss option, and the
 * switch as the screen closed crashed react-native-screens ("ScreenStackFragment added into a
 * non-stack container") on the emulator (#3428). On iOS the header back button and the swipe pop
 * natively, past any listener, so `usePreventRemove` is kept there: it is what tells the native
 * stack to hold. `useStayWhileWriting` splits the same way.
 */
export function useAskBeforeLeaving(hold: () => boolean, ask: (leave: () => void) => void): void {
  const navigation = useNavigation();
  const latest = useRef({ hold, ask });
  latest.current = { hold, ask };
  const leaving = useRef(false);

  usePreventRemove(Platform.OS === 'ios' && hold(), ({ data }) => {
    if (!latest.current.hold()) return navigation.dispatch(data.action);
    latest.current.ask(() => navigation.dispatch(data.action));
  });
  useEffect(() => {
    if (Platform.OS === 'ios') return undefined;
    return navigation.addListener('beforeRemove', (e) => {
      if (leaving.current || !latest.current.hold()) return;
      e.preventDefault();
      latest.current.ask(() => {
        leaving.current = true;
        navigation.dispatch(e.data.action);
      });
    });
  }, [navigation]);
}
