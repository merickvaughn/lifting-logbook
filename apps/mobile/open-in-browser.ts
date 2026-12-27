import { Alert, Linking } from 'react-native';

/** Opens a web page in the phone's browser, or gives its address when no browser opens. */
export function openInBrowser(url: string) {
  Linking.openURL(url).catch(() => Alert.alert('Couldn’t open your browser', `You can go to this page yourself: ${url}`));
}
