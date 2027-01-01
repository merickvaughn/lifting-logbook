import { Text } from 'react-native';

import { useTheme } from '../theme';

/** A failure message, in the error color and announced as an alert; nothing when there is none. */
export function ErrorText({ text }: { text: string | undefined }) {
  const { theme } = useTheme();
  return text === undefined ? null : (
      <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
        {text}
      </Text>
    );
}
