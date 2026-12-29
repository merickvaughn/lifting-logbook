import { router, type Href } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';

import { ListRow } from '../../components/ListRow';
import { Screen } from '../../components/Screen';
import { settingsHubRows } from '../../lib/settings';
import { useOpenWeb } from '../../open-web';
import { useTheme } from '../../theme';

/**
 * The Settings hub, opened from More (#3160): every section the web's `/settings` has, in its
 * order and with its one-line description, from the list both apps share. A section built in the
 * app opens its screen; one that isn't says so before the tap and opens its web page signed in.
 */
export default function SettingsScreen() {
  const { scheme } = useTheme();
  const openWeb = useOpenWeb();
  return (
    <Screen testID="settings-screen" align="start">
      <View>
        {settingsHubRows().map(({ href, label, description, inApp }) =>
          inApp ? (
            <ListRow key={href} label={label} detail={description} onPress={() => router.push(href as Href)} />
          ) : (
            <ListRow
              key={href}
              label={label}
              // On a line of its own: after a description of two or three lines, a trailing
              // "· on the web for now" wrapped and could start a line with the dot (#3160).
              detail={`${description}\nOn the web for now.`}
              opensBrowser
              onPress={() => openWeb(href)}
            />
          ),
        )}
      </View>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}
