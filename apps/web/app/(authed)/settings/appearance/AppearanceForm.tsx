'use client';

import { useEffect, useState } from 'react';
import { chooseColorMode, readColorMode, type ColorMode } from '@/lib/color-mode';
import styles from './appearance.module.css';

const OPTIONS: readonly { mode: ColorMode; label: string; hint: string }[] = [
  { mode: 'auto', label: 'Auto', hint: 'Follows this device’s light or dark setting.' },
  { mode: 'light', label: 'Light', hint: 'Always light.' },
  { mode: 'dark', label: 'Dark', hint: 'Always dark.' },
];

export default function AppearanceForm() {
  // Unknown until mounted: the choice is in this browser's storage, which the server can't read.
  const [mode, setMode] = useState<ColorMode | null>(null);
  const [saved, setSaved] = useState(true);

  useEffect(() => setMode(readColorMode()), []);

  function choose(next: ColorMode) {
    setMode(next);
    setSaved(chooseColorMode(next));
  }

  return (
    <section>
      <h2>Appearance</h2>
      <p>Applies at once, and is kept in this browser only.</p>

      <fieldset className={styles.options}>
        <legend className={styles.legend}>Color mode</legend>
        {OPTIONS.map(({ mode: value, label, hint }) => (
          <label key={value} className={styles.option}>
            <input
              type="radio"
              name="color-mode"
              value={value}
              checked={mode === value}
              onChange={() => choose(value)}
              aria-describedby={`color-mode-${value}-hint`}
              aria-label={label}
            />
            <span>
              <span className={styles.label}>{label}</span>
              <span id={`color-mode-${value}-hint`} className={styles.hint}>
                {hint}
              </span>
            </span>
          </label>
        ))}
      </fieldset>

      {!saved && (
        <p role="alert">
          This browser blocked saving the choice, so it will be lost when the page reloads.
        </p>
      )}
    </section>
  );
}
