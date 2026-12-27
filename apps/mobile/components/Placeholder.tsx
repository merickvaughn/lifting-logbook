import { StatusBar } from 'expo-status-bar';
import { Text, View } from 'react-native';

import { openWeb } from '../lib/openWeb';
import { sectionAt, type Section } from '../lib/sections';
import { useTheme } from '../theme';
import { Button } from './Button';
import { Card } from './Card';
import { Screen } from './Screen';

/**
 * A place the app doesn't have yet: says so, names the work that will build it, and opens the
 * same page on the web meanwhile.
 */
export function Placeholder({ path }: { path: Section['path'] }) {
  const { theme, scheme } = useTheme();
  const { title, stream } = sectionAt(path);
  return (
    <Screen testID={`placeholder${path.replace('/', '-')}`}>
      <Card>
        <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '600', color: theme.colorTextHeading }}>
          {title} isn’t in the app yet
        </Text>
        <Text style={{ fontSize: 16, color: theme.colorText }}>It’s coming with the app’s {stream} work. Until then, it’s on the web.</Text>
        <View>
          <Button label={`Open ${title} on the web`} variant="secondary" opensBrowser onPress={() => openWeb(path)} />
        </View>
      </Card>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}
