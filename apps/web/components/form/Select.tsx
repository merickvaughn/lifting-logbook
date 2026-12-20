'use client';

import styles from './form.module.css';

/** A plain value is its own label; a pair is `[value, visible label]`. */
export type SelectOption<T extends string> = T | readonly [T, string];

/** Options under a heading, as an `<optgroup>`. */
export interface SelectGroup<T extends string> {
  heading: string;
  options: readonly SelectOption<T>[];
}

const isGroup = <T extends string>(item: SelectOption<T> | SelectGroup<T>): item is SelectGroup<T> =>
  typeof item === 'object' && 'heading' in item;

function renderOption<T extends string>(option: SelectOption<T>) {
  const [value, text] = typeof option === 'string' ? [option, option] : option;
  return (
    <option key={value} value={value}>
      {text}
    </option>
  );
}

/** A native select's options, under their headings. For a select with its own styling. */
export function SelectOptions<T extends string>({ options }: { options: readonly (SelectOption<T> | SelectGroup<T>)[] }) {
  return options.map((item) =>
    isGroup(item) ?
      <optgroup key={item.heading} label={item.heading}>
        {item.options.map(renderOption)}
      </optgroup>
    : renderOption(item),
  );
}

/** A native select. `label` is its accessible name. */
export function Select<T extends string>({
  label,
  value,
  options,
  disabled,
  describedBy,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (SelectOption<T> | SelectGroup<T>)[];
  disabled?: boolean;
  /** The id of a hint that explains the current choice. */
  describedBy?: string;
  onChange: (next: T) => void;
}) {
  return (
    <select
      className={`${styles.select} focus-ring`}
      aria-label={label}
      aria-describedby={describedBy}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as T)}
    >
      <SelectOptions options={options} />
    </select>
  );
}
