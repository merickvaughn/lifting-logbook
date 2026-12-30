'use client';

import { useId, useState } from 'react';
import type { LengthUnit } from '@lifting-logbook/types';
import { midThighBounds, midThighShown as toShown, parseMidThighDistance } from '@lifting-logbook/view-models/unitSettings';
import buttons from '@/components/button.module.css';
import { logClientError } from '@/lib/log-client-error';
import { saveMidThighDistance } from './actions';

/**
 * Where the Mid-thigh measurement is taken (#2272): a distance above the top of the kneecap, set
 * once so every reading uses the same point. Shown and entered in the length unit, stored in cm.
 */
export default function MidThighDistanceForm({
  initialDistanceCm,
  lengthUnit,
}: {
  initialDistanceCm: number;
  lengthUnit: LengthUnit;
}) {
  const [value, setValue] = useState(String(toShown(initialDistanceCm, lengthUnit)));
  // Saving the length unit above re-renders this page with new props but keeps this form, so the
  // shown value is converted again rather than read in the new unit.
  const [valueUnit, setValueUnit] = useState(lengthUnit);
  if (valueUnit !== lengthUnit) {
    setValueUnit(lengthUnit);
    setValue(String(toShown(initialDistanceCm, lengthUnit)));
  }
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const errorId = useId();
  const { min, max } = midThighBounds(lengthUnit);

  async function handleSave() {
    setError(null);
    setSavedAt(null);
    const parsed = parseMidThighDistance(value, lengthUnit);
    if ('error' in parsed) {
      setError(parsed.error);
      return;
    }
    setSaving(true);
    try {
      const result = await saveMidThighDistance(parsed.cm);
      setValue(String(toShown(result.midThighDistanceCm, lengthUnit)));
      setSavedAt(new Date().toLocaleTimeString());
    } catch (err) {
      // The distance is a body measurement setting: the context names the operation only.
      logClientError('saveMidThighDistance', err);
      setError(err instanceof Error ? err.message : 'Failed to save the mid-thigh distance.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section>
      <h2>Mid-thigh distance</h2>
      <p>
        The Mid-thigh measurement is taken this far above the top of the kneecap, so every reading
        uses the same point. Keep it the same once you start measuring there.
      </p>
      <label htmlFor="mid-thigh-distance">Distance above the kneecap ({lengthUnit})</label>
      <input
        id="mid-thigh-distance"
        type="number"
        inputMode="decimal"
        step="any"
        min={min}
        max={max}
        value={value}
        aria-invalid={error !== null}
        aria-describedby={error ? errorId : undefined}
        onChange={(e) => {
          setValue(e.target.value);
          setSavedAt(null);
        }}
      />
      <div>
        <button type="button" className={buttons.primary} onClick={handleSave} disabled={saving}>
          {saving ? 'Saving…' : 'Save distance'}
        </button>
        {error && (
          <p role="alert" id={errorId}>
            {error}
          </p>
        )}
        {/* Always present, so a screen reader announces the message when it appears (#1889). */}
        <div role="status">{savedAt && <p>Saved at {savedAt}.</p>}</div>
      </div>
    </section>
  );
}
