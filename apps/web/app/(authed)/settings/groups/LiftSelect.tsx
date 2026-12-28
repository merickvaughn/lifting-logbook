'use client';

import type { CustomLiftName } from '@lifting-logbook/view-models';
import { groupLiftOptions, storedLiftLabel } from '@lifting-logbook/view-models/groupsEditor';

/** A custom lift as Settings → Groups offers it: stored by id, shown by name; `archived` when deleted (#1293). */
export type CustomLiftOption = CustomLiftName;

/**
 * The lift `<select>` of a complex's or saved group's form in Settings → Groups (#1495, #1742): the
 * catalog's lifts by name, then the lifter's custom lifts by id. A stored lift it doesn't offer, such
 * as a custom lift deleted since, is kept as an option of its own, so a save sends it back as stored;
 * it is marked "(no longer a lift)" when it names no lift at all.
 */
export default function LiftSelect({
  label,
  focusKey,
  value,
  storedName,
  customLifts,
  onChange,
  ...aria
}: {
  label: string;
  /** The `data-focus` key the editor moves focus by. */
  focusKey: string;
  /** The lift as stored: a catalog lift's name or a custom lift's id; empty when none is chosen. */
  value: string;
  /** The name the API showed for `value`. */
  storedName: string;
  customLifts: readonly CustomLiftOption[];
  onChange: (lift: string) => void;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
}) {
  const options = groupLiftOptions(customLifts);
  const offered = options.some((o) => o.value === value);
  return (
    <select aria-label={label} data-focus={focusKey} value={value} onChange={(e) => onChange(e.target.value)} {...aria}>
      <option value="" disabled>
        Choose a lift…
      </option>
      {value !== '' && !offered && <option value={value}>{storedLiftLabel(value, storedName, customLifts)}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
