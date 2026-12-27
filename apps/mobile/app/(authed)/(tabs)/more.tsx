import { useAuth, useUser } from '@clerk/expo';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { Button } from '../../../components/Button';
import { ListRow } from '../../../components/ListRow';
import { Screen } from '../../../components/Screen';
import { MORE_SECTIONS } from '../../../lib/sections';
import { useTheme } from '../../../theme';

/**
 * The More tab (#3128): every place that isn't a tab, each opened over the tabs, then who is
 * signed in and Sign out, which moved here from the home screen.
 */
export default function MoreScreen() {
  const { theme, scheme } = useTheme();
  const { signOut } = useAuth();
  const { user } = useUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  const [signOutFailed, setSignOutFailed] = useState(false);

  async function handleSignOut() {
    setSignOutFailed(false);
    try {
      await signOut();
    } catch {
      setSignOutFailed(true);
    }
  }

  return (
    <Screen testID="more-screen">
      <View style={{ flex: 1, justifyContent: 'flex-start', gap: 24 }}>
        <View>
          {MORE_SECTIONS.map(({ path, title, detail, webOnly }) => (
            // Said before the tap, so the lifter isn't led to a place that isn't here yet.
            <ListRow key={path} label={title} detail={webOnly ? `${detail} · on the web for now` : detail} onPress={() => router.push(path)} />
          ))}
        </View>
        <View style={{ gap: 12 }}>
          {/* The address on its own line, so a long one isn't split mid-word (#2201). */}
          {email ? (
            <Text style={{ fontSize: 16, color: theme.colorText }}>
              Signed in as{'\n'}
              <Text style={{ fontWeight: '600' }}>{email}</Text>
            </Text>
          ) : (
            <Text style={{ fontSize: 16, color: theme.colorText }}>Signed in as you</Text>
          )}
          {signOutFailed ? (
            <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
              Couldn’t sign out. Check your connection and try again.
            </Text>
          ) : null}
          <Button label="Sign out" variant="secondary" onPress={handleSignOut} />
        </View>
      </View>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}
