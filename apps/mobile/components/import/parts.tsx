import type { ImportError } from '@lifting-logbook/types';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useTheme } from '../../theme';
import { Chip } from '../Chip';
import { TextField } from '../TextField';

/** A step's title, which a screen reader can jump to. */
export function StepTitle({ children }: { children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '700', color: theme.colorTextHeading }}>
      {children}
    </Text>
  );
}

/** A line of guidance under a step's title, or beside a field. */
export function Hint({ children }: { children: ReactNode }) {
  const { theme } = useTheme();
  return <Text style={{ fontSize: 15, lineHeight: 21, color: theme.colorTextMuted }}>{children}</Text>;
}

/** A boxed note: information, a warning that blocks the next step, or an error the lifter must act on. */
export function Note({
  tone = 'info',
  alert = false,
  testID,
  children,
}: {
  tone?: 'info' | 'warn' | 'error' | 'success';
  /** Announced at once, as a result that appears after a tap is. */
  alert?: boolean;
  testID?: string;
  children: ReactNode;
}) {
  const { theme } = useTheme();
  const colors = {
    info: [theme.colorInfoBg, theme.colorInfoText, theme.colorBorder],
    warn: [theme.colorWarnBg, theme.colorWarnText, theme.colorWarnBorder],
    error: [theme.colorErrorBg, theme.colorErrorText, theme.colorError],
    success: [theme.colorSuccessBg, theme.colorSuccessText, theme.colorSuccessBorder],
  }[tone];
  return (
    <View
      testID={testID}
      accessibilityRole={alert ? 'alert' : undefined}
      accessibilityLiveRegion={alert ? 'assertive' : undefined}
      style={{ gap: 8, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: colors[2], backgroundColor: colors[0] }}
    >
      {typeof children === 'string' ? <Text style={{ fontSize: 15, lineHeight: 21, color: colors[1] }}>{children}</Text> : children}
    </View>
  );
}

/** Text inside a {@link Note}, in its tone's color. */
export function NoteText({ tone = 'info', bold = false, children }: { tone?: 'info' | 'warn' | 'error' | 'success'; bold?: boolean; children: ReactNode }) {
  const { theme } = useTheme();
  const color = { info: theme.colorInfoText, warn: theme.colorWarnText, error: theme.colorErrorText, success: theme.colorSuccessText }[tone];
  return <Text style={{ fontSize: 15, lineHeight: 21, color, fontWeight: bold ? '700' : '400' }}>{children}</Text>;
}

/** The first rows of a list the server sends capped (#928), and how many more there are. */
export const SHOWN_ERRORS = 20;

/** A request's per-row errors, as a list in an error note: the first {@link SHOWN_ERRORS}, then a count. */
export function ErrorList({ title, errors, total, testID }: { title: string; errors: readonly ImportError[]; total: number; testID?: string }) {
  const shown = errors.slice(0, SHOWN_ERRORS);
  const more = total - shown.length;
  return (
    <Note tone="error" alert testID={testID}>
      <NoteText tone="error" bold>
        {title}
      </NoteText>
      {shown.map((e, i) => (
        <NoteText key={`${e.row}-${e.field ?? ''}-${i}`} tone="error">
          {`Row ${e.row}${e.field ? ` · ${e.field}` : ''}: ${e.message}`}
        </NoteText>
      ))}
      {more > 0 ? <NoteText tone="error">{`And ${more} more ${more === 1 ? 'problem' : 'problems'}.`}</NoteText> : null}
    </Note>
  );
}

/** A number and what it counts, as the web's count pills: Create 12. */
export function CountTile({ value, label }: { value: number; label: string }) {
  const { theme } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={{ minWidth: 88, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: theme.colorBorder, backgroundColor: theme.colorSurface, alignItems: 'center' }}
    >
      <Text style={{ fontSize: 24, fontWeight: '700', color: theme.colorTextHeading }}>{value}</Text>
      <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{label}</Text>
    </View>
  );
}

/** How many matching lift names a {@link LiftNameField} offers under the box. */
const SHOWN_MATCHES = 4;

/** The names a {@link LiftNameField} offers for what's typed: none once it's empty or exact. */
export function liftMatches(value: string, names: readonly string[]): string[] {
  const typed = value.trim().toLowerCase();
  if (typed === '' || names.some((n) => n.toLowerCase() === typed)) return [];
  return names.filter((n) => n.toLowerCase().includes(typed)).slice(0, SHOWN_MATCHES);
}

/**
 * A box for a lift's name, the web's input with its lift datalist (#1512): the names that contain
 * what's typed are offered under it as chips, and tapping one fills the box. The box still takes
 * any text, as the web's does, since the server decides what a name matches.
 */
export function LiftNameField({
  label,
  value,
  names,
  hint,
  suggestedFor,
  disabled = false,
  onChange,
}: {
  label: string;
  value: string;
  /** Every name to offer: the slot map's, the catalog's and the lifter's custom lifts. */
  names: readonly string[];
  /** Why the box still needs fixing, announced under it; null once it names a lift. */
  hint: string | null;
  /** The file's spelling, when the box holds the catalog lift suggested for it. */
  suggestedFor?: string | undefined;
  disabled?: boolean;
  onChange: (text: string) => void;
}) {
  const matches = liftMatches(value, names);
  return (
    <View style={{ gap: 8 }}>
      <TextField label={label} value={value} onChangeText={onChange} editable={!disabled} placeholder="Type a lift name" error={hint} autoCorrect={false} />
      {suggestedFor !== undefined ? <Hint>{`Suggested for “${suggestedFor}”`}</Hint> : null}
      {matches.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {matches.map((name) => (
            <Chip key={name} role="button" label={`Use ${name}`} on={false} onPress={() => onChange(name)} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** A tick box and its label, the web's checkbox: the whole row is the control, at least 48 dp tall. */
export function CheckRow({ label, checked, onChange, testID }: { label: string; checked: boolean; onChange: (checked: boolean) => void; testID?: string }) {
  const { theme } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      onPress={() => onChange(!checked)}
      style={({ pressed }) => ({ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: pressed ? 0.7 : 1 })}
    >
      <View
        importantForAccessibility="no-hide-descendants"
        style={{
          width: 24,
          height: 24,
          borderRadius: 4,
          borderWidth: 2,
          borderColor: checked ? theme.colorAccent : theme.colorBorderStrong,
          backgroundColor: checked ? theme.colorAccent : 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {checked ? <Text style={{ color: theme.colorOnAccent, fontWeight: '700' }}>✓</Text> : null}
      </View>
      <Text style={{ flex: 1, fontSize: 16, lineHeight: 22, color: theme.colorText }}>{label}</Text>
    </Pressable>
  );
}

/** One choice of a group, as a row of radio chips that wraps; the web's radio group. */
export function RadioRow<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T | null;
  onChange: (value: T) => void;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {options.map((o) => (
        <Chip key={o.value} role="radio" label={o.label} on={o.value === value} onPress={() => onChange(o.value)} />
      ))}
    </View>
  );
}

/** A row of tiles that wraps on a narrow phone. */
export function TileRow({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <View testID={testID} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {children}
    </View>
  );
}
