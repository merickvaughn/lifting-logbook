'use client';

import { LIFT_CATALOG, lookupLift } from '@lifting-logbook/core';

/** A custom lift as Settings → Groups offers it: stored by id, shown by name. */
export interface CustomLiftOption {
  id: string;
  name: string;
  /** A deleted lift (#1137): named when stored, never offered (#1293). */
  archived?: true;
}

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
  const options = [
    ...LIFT_CATALOG.map((l) => ({ value: l.name as string, label: l.name as string })),
    ...customLifts.filter((l) => !l.archived).map((l) => ({ value: l.id, label: l.name })),
  ];
  const offered = options.some((o) => o.value === value);
  const { builtIn, custom } = lookupLift(value, customLifts);
  const stale = builtIn === undefined && custom === undefined;
  return (
    <select aria-label={label} data-focus={focusKey} value={value} onChange={(e) => onChange(e.target.value)} {...aria}>
      <option value="" disabled>
        Choose a lift…
      </option>
      {value !== '' && !offered && <option value={value}>{stale ? `${storedName} (no longer a lift)` : custom?.archived ? `${custom.name} (deleted)` : (custom?.name ?? storedName)}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
