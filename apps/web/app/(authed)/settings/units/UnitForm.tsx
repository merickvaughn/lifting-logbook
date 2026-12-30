'use client';

import { useState } from 'react';
import { LENGTH_UNIT_OPTIONS, WEIGHT_UNIT_OPTIONS, DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import type { LengthUnit, WeightUnit } from '@lifting-logbook/types';
import { lengthUnitAfterWeightChange, unitsUpdate } from '@lifting-logbook/view-models/unitSettings';
import buttons from '@/components/button.module.css';
import { logClientError } from '@/lib/log-client-error';
import { saveUnit } from './actions';

export default function UnitForm({
  initialUnit,
  initialLengthUnit = 'in',
}: {
  initialUnit: WeightUnit | null;
  /** As the API reads it: the lifter's choice, or the one their weight unit implies (#1866). */
  initialLengthUnit?: LengthUnit;
}) {
  const [unit, setUnit] = useState<WeightUnit>(initialUnit ?? DEFAULT_WEIGHT_UNIT);
  const [savedUnit, setSavedUnit] = useState<WeightUnit>(initialUnit ?? DEFAULT_WEIGHT_UNIT);
  const [lengthUnit, setLengthUnit] = useState<LengthUnit>(initialLengthUnit);
  const [savedLengthUnit, setSavedLengthUnit] = useState<LengthUnit>(initialLengthUnit);
  // Until the lifter picks a length unit here, it follows a weight-unit change in the form, so the
  // form always shows what saving will store.
  const [lengthTouched, setLengthTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  async function handleSave() {
    setError(null);
    setSavedAt(null);
    setSaving(true);
    try {
      // The length unit is sent only when it or the weight unit changed, so one the lifter never
      // chose keeps following the weight unit until they change either; both go in one write.
      const update = unitsUpdate(unit, lengthUnit, { unit: savedUnit, lengthUnit: savedLengthUnit });
      const result = await saveUnit(update.unit, update.lengthUnit);
      setUnit(result.unit ?? DEFAULT_WEIGHT_UNIT);
      setSavedUnit(result.unit ?? DEFAULT_WEIGHT_UNIT);
      setLengthUnit(result.lengthUnit);
      setSavedLengthUnit(result.lengthUnit);
      setLengthTouched(false);
      setSavedAt(new Date().toLocaleTimeString());
    } catch (err) {
      logClientError('saveUnit', err, { unit, lengthUnit });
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
        and training maxes. The length unit does the same for body measurements. Until you choose
        one it follows the weight unit (inches with lbs, centimetres with kg), and changing the
        weight unit here changes it too, unless you pick a length unit as well. These only
        change how values are shown; everything is still stored and compared at full precision.
      </p>

      <label htmlFor="weight-unit-select">Weight unit</label>
      <select
        id="weight-unit-select"
        value={unit}
        onChange={(e) => {
          const next = e.target.value as WeightUnit;
          setUnit(next);
          setLengthUnit(lengthUnitAfterWeightChange(next, lengthUnit, { unit: savedUnit, lengthUnit: savedLengthUnit }, lengthTouched));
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
          setLengthTouched(true);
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
        {/* Always present, so a screen reader announces the message when it appears (#1889). */}
        <div role="status">{savedAt && <p>Saved at {savedAt}.</p>}</div>
      </div>
    </section>
  );
}
