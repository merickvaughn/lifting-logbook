'use client';

import { useEffect, useRef } from 'react';
import styles from './SelectAllCheckbox.module.css';

/**
 * A tri-state checkbox that ticks or clears every row of a list (#2309): checked when all are
 * ticked, mixed when some are, and a click on a mixed box ticks them all. The name stays the same
 * whatever the state, which the browser reports as checked, not checked or mixed; the caller
 * announces the result. `text` is shown beside the box, and `label` must contain it (WCAG 2.5.3).
 */
export default function SelectAllCheckbox({
  label,
  text,
  total,
  selected,
  onChange,
}: {
  label: string;
  text?: string;
  total: number;
  selected: number;
  onChange: (all: boolean) => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  const all = total > 0 && selected >= total;
  const some = selected > 0 && !all;
  // Mixed is a DOM property only, not an attribute React can set.
  useEffect(() => {
    if (box.current) box.current.indeterminate = some;
  }, [some]);
  return (
    <label className={styles.selectAll}>
      <input ref={box} type="checkbox" aria-label={label} checked={all} disabled={total === 0} onChange={() => onChange(!all)} />
      {text}
    </label>
  );
}
