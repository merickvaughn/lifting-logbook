'use client';

import { useId, useState } from 'react';
import { MID_THIGH_DISTANCE_LIMITS } from '@lifting-logbook/types/values';
import type { LengthUnit } from '@lifting-logbook/types';
import buttons from '@/components/button.module.css';
import { logClientError } from '@/lib/log-client-error';
import { saveMidThighDistance } from './actions';

const CM_PER_IN = 2.54;

const toShown = (cm: number, unit: LengthUnit) => Math.round((unit === 'cm' ? cm : cm / CM_PER_IN) * 10) / 10;
const toCm = (shown: number, unit: LengthUnit) => (unit === 'cm' ? shown : shown * CM_PER_IN);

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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const errorId = useId();
  const min = toShown(MID_THIGH_DISTANCE_LIMITS.MIN_CM, lengthUnit);
  const max = toShown(MID_THIGH_DISTANCE_LIMITS.MAX_CM, lengthUnit);

  async function handleSave() {
    setError(null);
    setSavedAt(null);
    const shown = Number(value);
    if (value.trim() === '' || !Number.isFinite(shown) || shown < min || shown > max) {
      setError(`Enter a distance from ${min} to ${max} ${lengthUnit}.`);
      return;
    }
    setSaving(true);
    try {
      // Rounded to a tenth of a millimetre, within the API's limits after converting.
      const cm = Math.min(
        MID_THIGH_DISTANCE_LIMITS.MAX_CM,
        Math.max(MID_THIGH_DISTANCE_LIMITS.MIN_CM, Math.round(toCm(shown, lengthUnit) * 100) / 100),
      );
      const result = await saveMidThighDistance(cm);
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
