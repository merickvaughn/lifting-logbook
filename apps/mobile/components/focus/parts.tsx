import type { FocusTarget } from '@lifting-logbook/types';
import { focusTargetGroups } from '@lifting-logbook/view-models/focus';
import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';

import { areaColor } from '../../lib/areaColor';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { ChoiceSheet } from '../ChoiceSheet';

/** The dot in an area's color, beside its name; decorative, since the name says the area. */
export function AreaDot({ area }: { area: FocusTarget }) {
  const { theme } = useTheme();
  return (
    <View
      importantForAccessibility="no"
      accessibilityElementsHidden
      style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: areaColor(theme, area) }}
    />
  );
}

/** A setting's label, its control, and what it does under it. */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ fontSize: 16, fontWeight: '600', color: theme.colorText }}>{label}</Text>
      {children}
      {hint ? <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{hint}</Text> : null}
    </View>
  );
}

/** A choice of focus target, areas then qualities under their headings, as the web's select. */
export function TargetChoice({
  label,
  value,
  except,
  onChange,
}: {
  label: string;
  value: FocusTarget;
  except?: FocusTarget;
  onChange: (target: FocusTarget) => void;
}) {
  const groups = focusTargetGroups(except);
  const options = groups.flatMap(({ heading, options: inGroup }) => inGroup.map(([target, shown]) => ({ value: target, label: shown, heading })));
  return (
    <ChoiceSheet
      label={label}
      options={options}
      value={value}
      // Only targets are offered, so the chosen value is one.
      onChange={(next) => {
        const chosen = options.find((option) => option.value === next);
        if (chosen) onChange(chosen.value);
      }}
    />
  );
}

/** A red message the screen reader reads as it appears. */
export function ErrorText({ children }: { children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
      {children}
    </Text>
  );
}

/**
 * Removes something only once confirmed, as the web's `ConfirmRemove` does (#2337): the button
 * turns into Confirm remove and Keep. `busy` disables Confirm remove while a change is waiting.
 */
export function ConfirmRemove({ label, name, onConfirm, busy = false }: { label: string; name: string; onConfirm: () => void; busy?: boolean }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button label={label} variant="secondary" accessibilityLabel={`${label}: ${name}`} onPress={() => setAsking(true)} />;
  return (
    <View style={{ flexDirection: 'row', gap: 12 }}>
      <View style={{ flex: 1 }}>
        <Button label="Confirm remove" accessibilityLabel={`Confirm remove: ${name}`} disabled={busy} onPress={onConfirm} />
      </View>
      <View style={{ flex: 1 }}>
        <Button label="Keep" variant="secondary" accessibilityLabel={`Keep ${name}`} onPress={() => setAsking(false)} />
      </View>
    </View>
  );
}
