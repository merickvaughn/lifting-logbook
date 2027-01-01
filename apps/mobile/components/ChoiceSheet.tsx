import { useState } from 'react';
import { FlatList, Modal, Pressable, Text, View } from 'react-native';

import { useTheme } from '../theme';
import { Button } from './Button';

/** `heading`, given, is shown above the first option of a run that shares it, as an `<optgroup>`'s label. */
type Option = { value: string; label: string; heading?: string };

type Props = {
  /** What is chosen, shown before the choice and as the list's heading: "Lift". */
  label: string;
  options: readonly Option[];
  value: string;
  onChange: (value: string) => void;
  /** The sheet can't be opened, such as while a save is running; announced as disabled and dimmed. */
  disabled?: boolean;
  /** Shown as the choice when no option is chosen, for a sheet that picks something to add: "choose one". */
  placeholder?: string;
};

/**
 * A choice from a list too long for a segmented control, the web's `<select>` on a phone: a button
 * that names the choice ("Lift: Squat") and opens the options in a sheet, each a radio button at
 * least 48 dp tall. Choosing one, or Cancel, closes the sheet; Android's Back closes it too.
 */
export function ChoiceSheet({ label, options, value, onChange, disabled = false, placeholder }: Props) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  const chosen = options.find((o) => o.value === value)?.label ?? placeholder ?? value;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${chosen}`}
        accessibilityHint="Opens the list to choose from"
        accessibilityState={disabled ? { disabled } : undefined}
        onPress={() => setOpen(true)}
        disabled={disabled || undefined}
        style={({ pressed }) => ({
          opacity: disabled ? 0.6 : 1,
          minHeight: 48,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 12,
          borderWidth: 1,
          borderRadius: 8,
          borderColor: theme.colorBorderField,
          backgroundColor: pressed ? theme.colorSurfaceAlt : theme.colorSurface,
        })}
      >
        <Text style={{ flex: 1, fontSize: 16, color: theme.colorText }} numberOfLines={2}>
          <Text style={{ fontWeight: '600' }}>{label}: </Text>
          {chosen}
        </Text>
        <Text importantForAccessibility="no" style={{ fontSize: 16, color: theme.colorTextMuted }}>
          ▾
        </Text>
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' }}>
          <View
            accessibilityViewIsModal
            style={{
              maxHeight: '75%',
              backgroundColor: theme.colorSurface,
              borderTopLeftRadius: 12,
              borderTopRightRadius: 12,
              padding: 16,
              gap: 12,
            }}
          >
            <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: theme.colorTextHeading }}>
              {label}
            </Text>
            <FlatList
              data={options}
              keyExtractor={(o) => o.value}
              accessibilityRole="radiogroup"
              renderItem={({ item, index }) => {
                const selected = item.value === value;
                const heading = item.heading !== undefined && item.heading !== options[index - 1]?.heading ? item.heading : null;
                return (
                  <>
                  {heading === null ? null : (
                    <Text
                      accessibilityRole="header"
                      style={{ paddingTop: 12, paddingBottom: 4, fontSize: 14, fontWeight: '700', color: theme.colorTextMuted }}
                    >
                      {heading}
                    </Text>
                  )}
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    accessibilityLabel={item.label}
                    onPress={() => {
                      setOpen(false);
                      // Like a web <select>, choosing what is already chosen changes nothing.
                      if (!selected) onChange(item.value);
                    }}
                    style={({ pressed }) => ({
                      minHeight: 48,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      paddingHorizontal: 4,
                      borderBottomWidth: 1,
                      borderColor: theme.colorBorder,
                      backgroundColor: pressed ? theme.colorSurfaceAlt : 'transparent',
                    })}
                  >
                    <Text importantForAccessibility="no" style={{ width: 20, fontSize: 16, color: theme.colorAccentText }}>
                      {selected ? '●' : '○'}
                    </Text>
                    <Text style={{ flex: 1, fontSize: 16, color: theme.colorText, fontWeight: selected ? '700' : '400' }}>
                      {item.label}
                    </Text>
                  </Pressable>
                  </>
                );
              }}
            />
            <Button label="Cancel" variant="secondary" onPress={() => setOpen(false)} />
          </View>
        </View>
      </Modal>
    </>
  );
}
