import { Alert, Linking } from 'react-native';

/**
 * Opens a web page in the phone's browser, or gives an address to type when no browser opens:
 * `shown`, when the one opened carries a one-time token the lifter shouldn't copy (#2997).
 */
export function openInBrowser(url: string, shown = url) {
  Linking.openURL(url).catch(() => Alert.alert('Couldn’t open your browser', `You can go to this page yourself: ${shown}`));
}
