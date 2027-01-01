// React Native's renderer, 19,660 lines for Babel on a cold cache. Nothing reads it until an
// animated event attaches to a mounted view, as in the first test to draw a header, which then paid
// 1.1 s for it locally and went over its 15 s limit on CI (#2431). Loaded here for the same reason as
// the names below.
import 'react-native/Libraries/Renderer/shims/ReactNative';
import * as ReactNative from 'react-native';

/**
 * Every name the app imports from react-native (`jest.setup.test.ts` checks the list). Each is a
 * lazy getter in react-native's index: the module behind it is required, and on a cold Jest cache
 * transformed by Babel, the first time something reads it. Unread, that happens inside the first
 * test that renders it, and on CI, with no Jest cache and every workspace's tests running at once,
 * it cost the sign-in code step more than its 15 s budget (#2324: 3.8 s locally on a cold cache,
 * 0.5 s warm). Read here, it is paid while the test file loads, which has no time limit.
 */
export const APP_REACT_NATIVE_IMPORTS = [
  'AccessibilityInfo',
  'ActivityIndicator',
  'Alert',
  'AppState',
  'FlatList',
  'Keyboard',
  'KeyboardAvoidingView',
  'Linking',
  'Modal',
  'Platform',
  'Pressable',
  'RefreshControl',
  'ScrollView',
  'Share',
  'StatusBar',
  'StyleSheet',
  'Switch',
  'Text',
  'TextInput',
  'Vibration',
  'View',
  'useColorScheme',
] as const;
for (const name of APP_REACT_NATIVE_IMPORTS) void ReactNative[name];

// Unit tests never reach a deployed API. A screen that reads from it waits on a request that never
// settles unless its test stubs `fetch`, so a test about something else (the theme) neither calls
// the network nor updates the screen after it ends.
global.fetch = jest.fn(() => new Promise<Response>(() => {}));
