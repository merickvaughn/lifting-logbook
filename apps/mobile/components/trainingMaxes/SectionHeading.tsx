import type { ReactNode } from 'react';
import { Text } from 'react-native';

import { useTheme } from '../../theme';

/** A card's heading, announced as a heading so a screen reader can jump between the cards. */
export function SectionHeading({ children }: { children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '700', color: theme.colorTextHeading }}>
      {children}
    </Text>
  );
}
