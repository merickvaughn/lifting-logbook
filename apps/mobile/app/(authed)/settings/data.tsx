import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';

import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { DownloadAllCard } from '../../../components/data/DownloadAllCard';
import { SetsExportCard } from '../../../components/data/SetsExportCard';
import { Body, Heading } from '../../../components/data/text';
import { Screen } from '../../../components/Screen';
import { useOpenWeb } from '../../../open-web';
import { useTheme } from '../../../theme';

/**
 * Settings > Data (#3233), as the web page `/settings/data`: the whole-logbook download and the
 * filtered sets download, each file handed to the share sheet. Clearing training data, its backups
 * and the Google Sheet link are still on the web page, one tap away, until the app has them
 * (#3234, #3235).
 */
export default function DataSettingsScreen() {
  const { scheme } = useTheme();
  const openWeb = useOpenWeb();
  return (
    <Screen testID="data-settings-screen" align="start">
      <Stack.Screen options={{ title: 'Data' }} />
      <View style={{ gap: 16 }}>
        <DownloadAllCard />
        <SetsExportCard />
        <Card testID="data-on-web">
          <Heading>Clear data, backups and Google Sheet</Heading>
          <Body>
            Clearing your training data, its backups and linking a Google Sheet are on the web for
            now.
          </Body>
          <Button label="Open the Data page on the web" variant="secondary" opensBrowser onPress={() => openWeb('/settings/data')} />
        </Card>
      </View>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}
