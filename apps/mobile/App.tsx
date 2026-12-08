import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View } from 'react-native';

import { theme } from './theme';

export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Lifting Logbook</Text>
      <Text style={styles.body}>Coming soon.</Text>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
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
