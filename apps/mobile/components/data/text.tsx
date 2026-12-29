import type { ReactNode } from 'react';
import { Text } from 'react-native';

import { useTheme } from '../../theme';

/** A card's heading, which a screen reader can jump between. */
export function Heading({ children }: { children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: theme.colorTextHeading }}>
      {children}
    </Text>
  );
}

/** A paragraph of a card. */
export function Body({ children, muted = false }: { children: ReactNode; muted?: boolean }) {
  const { theme } = useTheme();
  return <Text style={{ fontSize: 16, lineHeight: 22, color: muted ? theme.colorTextMuted : theme.colorText }}>{children}</Text>;
}

/** A file name or other literal, set apart from the words around it. */
export function Code({ children }: { children: ReactNode }) {
  return <Text style={{ fontFamily: 'monospace' }}>{children}</Text>;
}

/** A result: a failure as an alert, read out at once; anything else as a polite announcement. */
export function Message({ alert, children }: { alert: boolean; children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <Text
      accessibilityRole={alert ? 'alert' : undefined}
      accessibilityLiveRegion={alert ? 'assertive' : 'polite'}
      style={{ fontSize: 14, color: alert ? theme.colorErrorText : theme.colorText }}
    >
      {children}
    </Text>
  );
}
