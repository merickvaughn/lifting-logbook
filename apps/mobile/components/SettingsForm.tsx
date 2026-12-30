import { ApiClientError } from '@lifting-logbook/api-client';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { useTheme } from '../theme';
import { Button } from './Button';
import { Card } from './Card';

/**
 * One settings form on a phone (#3179): a card with its heading and what it does, its fields, and
 * Save with what happened. The result line is always there, so a screen reader announces "Saved."
 * when it appears (as the web's `role="status"` does, #1889); a failure is an alert.
 */
export function SettingsForm({
  title,
  description,
  children,
  saveLabel = 'Save',
  savedText = 'Saved.',
  afterSaved,
  saving,
  saved,
  error,
  onSave,
}: {
  title: string;
  description: string;
  children: ReactNode;
  saveLabel?: string;
  /** What a save says it did, such as what re-dating did after a schedule save. */
  savedText?: string;
  /** Shown under the saved line after a save, such as a link to what the save affected. */
  afterSaved?: ReactNode;
  saving: boolean;
  saved: boolean;
  error: string | null;
  onSave: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Card>
      <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '600', color: theme.colorTextHeading }}>
        {title}
      </Text>
      <Text style={{ fontSize: 16, color: theme.colorText }}>{description}</Text>
      {children}
      <Button label={saving ? 'Saving…' : saveLabel} disabled={saving} onPress={onSave} />
      {error === null ? null : (
        <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
          {error}
        </Text>
      )}
      <View accessibilityLiveRegion="polite">
        {saved ? <Text style={{ fontSize: 14, color: theme.colorText }}>{savedText}</Text> : null}
      </View>
      {saved ? afterSaved : null}
    </Card>
  );
}

/** A visible label over a segmented control or other choice. */
export function FieldLabel({ children }: { children: string }) {
  const { theme } = useTheme();
  return <Text style={{ fontSize: 14, fontWeight: '600', color: theme.colorText }}>{children}</Text>;
}

/**
 * What a failed save says: the API's own words when it refused the value, else (no connection, a
 * server error) that it couldn't save and to try again. The lifter's entry stays on screen.
 */
export function saveErrorMessage(err: unknown): string {
  return err instanceof ApiClientError && err.status < 500 && err.message !== ''
    ? err.message
    : 'Couldn’t save. Check your connection and try again.';
}
