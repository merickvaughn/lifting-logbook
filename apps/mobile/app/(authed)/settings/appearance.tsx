import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Text } from 'react-native';

import { Card } from '../../../components/Card';
import { Screen } from '../../../components/Screen';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { FieldLabel } from '../../../components/SettingsForm';
import { chooseColorMode, readColorMode, type ColorMode } from '../../../lib/colorMode';
import { useTheme } from '../../../theme';

const OPTIONS: readonly { value: ColorMode; label: string; hint: string }[] = [
  { value: 'auto', label: 'Auto', hint: 'Follows this phone’s light or dark setting.' },
  { value: 'light', label: 'Light', hint: 'Always light.' },
  { value: 'dark', label: 'Dark', hint: 'Always dark.' },
];

/**
 * Settings → Appearance on a phone (#3179), the web's `/settings/appearance`: Auto, Light or Dark,
 * applied at once and kept on this phone only, as the web keeps it in the browser.
 */
export default function AppearanceScreen() {
  const { theme, scheme } = useTheme();
  const [mode, setMode] = useState<ColorMode>(readColorMode);
  const [kept, setKept] = useState(true);
  const hint = OPTIONS.find((o) => o.value === mode)?.hint;

  return (
    <Screen testID="settings-appearance" align="start">
      <Stack.Screen options={{ title: 'Appearance' }} />
      <Card>
        <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '600', color: theme.colorTextHeading }}>
          Appearance
        </Text>
        <Text style={{ fontSize: 16, color: theme.colorText }}>Applies at once, and is kept on this phone only.</Text>
        <FieldLabel>Color mode</FieldLabel>
        <SegmentedControl
          label="Color mode"
          options={OPTIONS}
          value={mode}
          onChange={(next) => {
            setMode(next);
            setKept(chooseColorMode(next));
          }}
        />
        <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{hint}</Text>
        {kept ? null : (
          <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
            This phone couldn’t keep the choice, so it will be lost when the app restarts.
          </Text>
        )}
      </Card>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}
