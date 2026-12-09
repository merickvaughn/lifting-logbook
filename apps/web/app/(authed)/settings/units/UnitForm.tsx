'use client';

import { useState } from 'react';
import { LENGTH_UNIT_OPTIONS, WEIGHT_UNIT_OPTIONS, DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types';
import type { LengthUnit, WeightUnit } from '@lifting-logbook/types';
import buttons from '@/components/button.module.css';
import { saveLengthUnit, saveUnit } from './actions';

export default function UnitForm({
  initialUnit,
  initialLengthUnit = 'in',
}: {
  initialUnit: WeightUnit | null;
  /** As the API reads it: the lifter's choice, or the one their weight unit implies (#1866). */
  initialLengthUnit?: LengthUnit;
}) {
  const [unit, setUnit] = useState<WeightUnit>(initialUnit ?? DEFAULT_WEIGHT_UNIT);
  const [lengthUnit, setLengthUnit] = useState<LengthUnit>(initialLengthUnit);
  // Saved only once changed here, so a length unit the lifter never chose keeps following the weight unit.
  const [savedLengthUnit, setSavedLengthUnit] = useState<LengthUnit>(initialLengthUnit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  async function handleSave() {
    setError(null);
    setSavedAt(null);
    setSaving(true);
    try {
      let result = await saveUnit(unit);
      if (lengthUnit !== savedLengthUnit) result = await saveLengthUnit(lengthUnit);
      setUnit(result.unit ?? DEFAULT_WEIGHT_UNIT);
      setLengthUnit(result.lengthUnit);
      setSavedLengthUnit(result.lengthUnit);
      setSavedAt(new Date().toLocaleTimeString());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save units.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section>
      <h2>Units</h2>
      <p>
        Sets the unit weights are displayed in across the app — dashboard, plan, history,
        and training maxes. The length unit does the same for body measurements, and until you
        choose one it follows the weight unit: inches with lbs, centimetres with kg. These only
        change how values are shown; everything is still stored and compared at full precision.
      </p>

      <label htmlFor="weight-unit-select">Weight unit</label>
      <select
        id="weight-unit-select"
        value={unit}
        onChange={(e) => {
          setUnit(e.target.value as WeightUnit);
          setSavedAt(null);
        }}
      >
        {WEIGHT_UNIT_OPTIONS.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
      </select>

      <label htmlFor="length-unit-select">Length unit</label>
      <select
        id="length-unit-select"
        value={lengthUnit}
        onChange={(e) => {
          setLengthUnit(e.target.value as LengthUnit);
          setSavedAt(null);
        }}
      >
        {LENGTH_UNIT_OPTIONS.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
      </select>

      <div>
        <button type="button" className={buttons.primary} onClick={handleSave} disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        {error && <p role="alert">{error}</p>}
        {savedAt && <p>Saved at {savedAt}.</p>}
      </div>
    </section>
  );
}
