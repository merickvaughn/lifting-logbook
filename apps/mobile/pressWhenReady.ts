import { fireEvent, waitFor } from '@testing-library/react-native';

type Element = Parameters<typeof fireEvent.press>[0];

/**
 * Presses the button `find` returns once it takes a press (#3262).
 *
 * A button disabled while a write was on its way, such as a set's Retry, is enabled again by the
 * render that shows the write's answer, but it still refuses a press until that render's effects
 * have run: React Native's Pressable applies `disabled` in an effect (`usePressability`), and
 * `fireEvent.press` drops a press the button's touch handler refuses, without an error. On a
 * loaded runner a test can go on to the press before those effects run.
 */
export async function pressWhenReady(find: () => Element): Promise<void> {
  // A boolean, not the element: a failed check of an element prints its whole React fiber (#3262).
  await waitFor(() => expect(find().props.onStartShouldSetResponder?.() === true).toBe(true));
  fireEvent.press(find());
}
