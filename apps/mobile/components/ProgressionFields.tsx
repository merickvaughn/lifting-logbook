import type { LiftProgressionType } from '@lifting-logbook/types';
import { LIFT_PROGRESSION_TYPES } from '@lifting-logbook/types/values';
import { PROGRESSION_LABELS, type ProgressionDraft, type ProgressionNumberField } from '@lifting-logbook/view-models';

import { ChoiceSheet } from './ChoiceSheet';
import { TextField } from './TextField';

type Props = {
  /** The type picker's label. */
  label: string;
  /** The "no type of its own" choice. */
  unsetLabel: string;
  value: ProgressionDraft;
  onChange: (next: ProgressionDraft) => void;
  disabled?: boolean;
  /** Keep the increment editable with no type chosen (a lift's own increment applies to any type). */
  incrementWithoutType?: boolean;
};

/**
 * A progression type picker with its increment and rep range, the web's `ProgressionFields`. The
 * rep range applies to the chosen type, so it waits for one; so does the increment, unless
 * `incrementWithoutType`.
 */
export function ProgressionFields({ label, unsetLabel, value, onChange, disabled = false, incrementWithoutType = false }: Props) {
  const noType = value.type === '';
  const field = (key: ProgressionNumberField, text: string, decimal: boolean) => {
    const waits = noType && !(key === 'increment' && incrementWithoutType);
    return (
      <TextField
        label={text}
        value={value[key]}
        onChangeText={(typed) => onChange({ ...value, [key]: typed })}
        keyboardType={decimal ? 'decimal-pad' : 'number-pad'}
        editable={!waits && !disabled}
        accessibilityState={{ disabled: waits }}
        accessibilityHint={waits ? 'Choose a progression type first' : undefined}
      />
    );
  };
  return (
    <>
      <ChoiceSheet
        label={label}
        options={[
          { value: '', label: unsetLabel },
          ...LIFT_PROGRESSION_TYPES.map((type) => ({ value: type, label: PROGRESSION_LABELS[type] })),
        ]}
        value={value.type}
        onChange={(type) => onChange({ ...value, type: type as LiftProgressionType | '' })}
        disabled={disabled}
      />
      {field('increment', 'Increment', true)}
      {field('repsLow', 'Rep range bottom', false)}
      {field('repsHigh', 'Rep range top', false)}
    </>
  );
}
