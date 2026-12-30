import { Platform } from 'react-native';

/**
 * Digits and a hyphen for a typed date. Android has no `numbers-and-punctuation` keyboard and
 * falls back to letters, so it gets the phone pad, which has both.
 */
export const dateKeyboard = () => (Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'phone-pad');
