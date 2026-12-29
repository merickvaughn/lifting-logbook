import { Text } from 'react-native';

/**
 * A stand-in for Clerk's native sign-in view (#3104). The real one is a native Android view that
 * Jest can't draw. This one shows the props the screen passed, so a test can check them.
 */
export const AuthView = (props: { mode?: string; isDismissible?: boolean; preferredEmailStrategy?: string }) => (
  <Text testID="clerk-auth-view">
    {JSON.stringify({
      mode: props.mode,
      isDismissible: props.isDismissible,
      preferredEmailStrategy: props.preferredEmailStrategy,
    })}
  </Text>
);
