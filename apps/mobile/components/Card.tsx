import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '../theme';

type Props = {
  children: ReactNode;
  testID?: string;
  /** Added after the card's own style, for a screen's spacing (a margin, a minimum height). */
  style?: StyleProp<ViewStyle>;
};

/** A bordered panel on the surface color, the web's card: 16 dp padding, its children 12 dp apart. */
export function Card({ children, testID, style }: Props) {
  const { theme } = useTheme();
  return (
    <View
      testID={testID}
      style={[
        {
          backgroundColor: theme.colorSurface,
          borderColor: theme.colorBorderStrong,
          borderWidth: 1,
          borderRadius: 8,
          padding: 16,
          gap: 12,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
