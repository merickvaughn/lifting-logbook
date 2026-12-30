import type { EquipmentItem } from '@lifting-logbook/types';
import { EQUIPMENT_IMPLIES, EQUIPMENT_ITEMS } from '@lifting-logbook/types/values';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useTheme } from '../theme';
import { FieldLabel } from './SettingsForm';
import { CheckRow } from './supplements/CheckRow';

const LABELS = new Map(EQUIPMENT_ITEMS.map(({ id, label }) => [id, label]));

/** What else an item counts as, for its hint: an adjustable bench is a flat bench too. */
function alsoCountsAs(id: EquipmentItem): string | null {
  const implied = EQUIPMENT_IMPLIES[id];
  return implied ? `Also counts as a ${implied.map((i) => LABELS.get(i)?.toLowerCase()).join(' and a ')}` : null;
}

/**
 * The equipment a lifter has (#3375), the web's `EquipmentChoice` on a phone. `null` is "I have
 * everything", which is no saved list; a list, even an empty one, is "Only what I tick". Choosing
 * everything and coming back keeps the ticks made so far.
 */
export function EquipmentChoice({
  value,
  onChange,
  disabled,
}: {
  value: readonly EquipmentItem[] | null;
  onChange: (value: EquipmentItem[] | null) => void;
  /** While a save is in flight: a change made then would look saved and not be. */
  disabled: boolean;
}) {
  const { theme } = useTheme();
  // `value` is the one list; this only remembers the last one behind "I have everything", so choosing
  // "Only what I tick" again brings it back. It follows every list the parent sets, saves included.
  const [remembered, setRemembered] = useState<readonly EquipmentItem[]>(value ?? []);
  useEffect(() => {
    if (value) setRemembered(value);
  }, [value]);

  function toggle(item: EquipmentItem) {
    const ticked = value ?? [];
    // Built from the checklist, so the list keeps its order whatever order it was ticked in.
    onChange(EQUIPMENT_ITEMS.map((i) => i.id).filter((i) => (i === item ? !ticked.includes(item) : ticked.includes(i))));
  }

  const mode = (everything: boolean, label: string, hint: string) => {
    const checked = (value === null) === everything;
    return (
      <Pressable
        accessibilityRole="radio"
        accessibilityLabel={label}
        accessibilityHint={hint}
        accessibilityState={{ checked, disabled }}
        disabled={disabled}
        onPress={() => onChange(everything ? null : [...remembered])}
        style={({ pressed }) => ({
          minHeight: 48,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingVertical: 8,
          paddingHorizontal: 4,
          backgroundColor: pressed ? theme.colorSurfaceAlt : 'transparent',
        })}
      >
        <View
          importantForAccessibility="no-hide-descendants"
          style={{
            width: 24,
            height: 24,
            borderRadius: 12,
            borderWidth: 2,
            borderColor: checked ? theme.colorAccentMark : theme.colorBorderStrong,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {checked ? <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: theme.colorAccent }} /> : null}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 16, fontWeight: '600', color: theme.colorText }}>{label}</Text>
          <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{hint}</Text>
        </View>
      </Pressable>
    );
  };

  return (
    <View style={{ gap: 8 }}>
      <FieldLabel>What can you train with?</FieldLabel>
      <View accessibilityRole="radiogroup" accessibilityLabel="What can you train with?">
        {mode(true, 'I have everything', 'For a full gym. Every lift counts as one you can do.')}
        {mode(false, 'Only what I tick', 'For a home gym, or a gym that lacks some equipment.')}
      </View>
      {value !== null ? (
        <>
          <FieldLabel>Equipment I have</FieldLabel>
          <CheckRow
            label="Select all equipment"
            checked={value.length === EQUIPMENT_ITEMS.length}
            disabled={disabled}
            onPress={() => onChange(value.length === EQUIPMENT_ITEMS.length ? [] : EQUIPMENT_ITEMS.map((i) => i.id))}
          >
            <Text style={{ fontSize: 16, fontWeight: '600', color: theme.colorText }}>Select all</Text>
          </CheckRow>
          {EQUIPMENT_ITEMS.map(({ id: item, label }) => {
            const also = alsoCountsAs(item);
            return (
              <CheckRow
                key={item}
                label={also ? `${label}. ${also}` : label}
                checked={value.includes(item)}
                disabled={disabled}
                onPress={() => toggle(item)}
              >
                <Text style={{ fontSize: 16, color: theme.colorText }}>{label}</Text>
                {also ? <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{also}</Text> : null}
              </CheckRow>
            );
          })}
          {/* Always present, so a screen reader hears the count change after Select all. */}
          <View accessibilityLiveRegion="polite">
            <Text style={{ fontSize: 14, color: theme.colorText }}>
              {value.length === 0
                ? 'Nothing ticked: only lifts that need no equipment will count as ones you can do.'
                : `${value.length} of ${EQUIPMENT_ITEMS.length} ticked`}
            </Text>
          </View>
        </>
      ) : null}
    </View>
  );
}
