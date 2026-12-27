import { ActivityIndicator, Text, View } from 'react-native';

import { useTheme } from '../theme';
import { Button } from './Button';

type ErrorRetryProps = {
  /** What failed and what to do, in the screen's words. */
  message: string;
  onRetry: () => void;
};

/** A read that failed: its message, announced, and a Retry button under it. */
export function ErrorRetry({ message, onRetry }: ErrorRetryProps) {
  const { theme } = useTheme();
  return (
    <View style={{ gap: 12 }}>
      <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
        {message}
      </Text>
      <Button label="Retry" onPress={onRetry} />
    </View>
  );
}

type LoadStateProps = {
  status: 'loading' | 'error';
  /** Read out for the spinner: "Loading your workout". */
  loadingLabel: string;
  /** The error's message; see {@link ErrorRetry}. */
  errorMessage: string;
  onRetry: () => void;
};

/** A read's state before it has something to show: a spinner, or the error with a Retry. */
export function LoadState({ status, loadingLabel, errorMessage, onRetry }: LoadStateProps) {
  const { theme } = useTheme();
  if (status === 'loading') return <ActivityIndicator color={theme.colorAccent} accessibilityLabel={loadingLabel} />;
  return <ErrorRetry message={errorMessage} onRetry={onRetry} />;
}
