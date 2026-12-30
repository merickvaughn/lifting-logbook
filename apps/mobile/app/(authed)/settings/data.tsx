import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';

import { DownloadAllCard } from '../../../components/data/DownloadAllCard';
import { GoogleSheetCard } from '../../../components/data/GoogleSheetCard';
import { SetsExportCard } from '../../../components/data/SetsExportCard';
import { TrainingDataCards } from '../../../components/data/TrainingDataCards';
import { Screen } from '../../../components/Screen';
import { useTheme } from '../../../theme';

/**
 * Settings > Data (#3233, #3234, #3235), as the web page `/settings/data`: the whole-logbook
 * download and the filtered sets download, each file handed to the share sheet, clearing training
 * data and its backups, and the Google Sheet that mirrors the lifter's supplements.
 */
export default function DataSettingsScreen() {
  const { scheme } = useTheme();
  return (
    <Screen testID="data-settings-screen" align="start">
      <Stack.Screen options={{ title: 'Data' }} />
      <View style={{ gap: 16 }}>
        <DownloadAllCard />
        <SetsExportCard />
        <TrainingDataCards />
        <GoogleSheetCard />
      </View>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}
