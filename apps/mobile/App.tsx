import { StatusBar } from 'expo-status-bar';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ThemeProvider, useTheme, type Theme } from './theme';

export default function App() {
  return (
    <ThemeProvider>
      <HomeScreen />
    </ThemeProvider>
  );
}

export function HomeScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View testID="home-screen" style={styles.container}>
      <Text style={styles.title}>Lifting Logbook</Text>
      <Text style={styles.body}>Coming soon.</Text>
      {/* Light status-bar content on the dark theme, dark content on the light one. */}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colorBg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: {
      fontSize: 24,
      fontWeight: 'bold',
      marginBottom: 8,
      color: theme.colorTextHeading,
    },
    body: {
      color: theme.colorText,
    },
  });
}
