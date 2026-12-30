'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  DEFAULT_PHYSIQUE_SETTINGS,
  FRAME_MEASUREMENT_NOTES,
  getMeasurementKind,
  maintenanceRangeLimits,
  PHYSIQUE_RATIOS,
  POPULAR_RATIO_CONVENTIONS,
} from '@lifting-logbook/core';
import {
  AGE_LIMITS,
  PHYSIQUE_FRAME_AREAS,
  PHYSIQUE_RATIO_IDS,
  PHYSIQUE_SETTINGS_LIMITS,
  WEIGHT_UNIT_OPTIONS,
} from '@lifting-logbook/types/values';
import type { PhysiqueSettingsResponse, UpdatePhysiqueSettingsRequest, WeightUnit } from '@lifting-logbook/types';
import {
  ageYearOld,
  convertRangeEdges,
  physiqueFields,
  physiqueUpdate,
  type PhysiqueFields,
  type PhysiqueInput,
  type PhysiqueTextField,
  type RangeEdges,
} from '@lifting-logbook/view-models/physiqueSettings';
import buttons from '@/components/button.module.css';
import { localToday } from '@/lib/calendarDay';
import { updatePhysiqueSettings } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import styles from './physiqueSettings.module.css';

/**
 * Settings > Physique (#2276, proposal section 3): each check's switch and thresholds, and the
 * lifter's age, which the Jackson-Pollock body-fat method needs. One Save sends the settings whole,
 * and the age only when it changed, so its date stays the day it was entered. Restore defaults
 * puts every check's default back. The values are health data: nothing here is logged but the
 * failed operation's name.
 */
export default function PhysiqueSettingsForm({ initial, unit }: { initial: PhysiqueSettingsResponse; unit: WeightUnit }) {
  const [saved, setSaved] = useState(initial);
  const [fields, setFields] = useState(() => physiqueFields(initial, unit));
  const [busy, setBusy] = useState(false);
  /** The last problem, and the input it is in (none for a failed save). */
  const [error, setError] = useState<{ message: string; field: PhysiqueInput | null } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const errorId = useId();
  // The calendar day is the browser's, so it is read after mount, never on the server: the
  // server's day (UTC) can differ, and the age hint would then not match on hydration.
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(localToday()), []);
  /** The range's edges as the lifter last typed them, and their unit; cleared on any typing in an edge. */
  const rangeEntered = useRef<RangeEdges | null>(null);

  const set = <K extends keyof PhysiqueFields>(key: K, value: PhysiqueFields[K]) => {
    if (key === 'rangeBottom' || key === 'rangeTop') rangeEntered.current = null;
    setFields((f) => ({ ...f, [key]: value }));
    setStatus(null);
    setError(null);
  };

  async function send(body: UpdatePhysiqueSettingsRequest, done: string) {
    setBusy(true);
    try {
      const stored = await updatePhysiqueSettings(body, localToday());
      setSaved(stored);
      setFields(physiqueFields(stored, unit));
      rangeEntered.current = null;
      setStatus(done);
    } catch (err) {
      logClientError('updatePhysiqueSettings', err);
      setError({
        message: err instanceof Error ? err.message : 'Saving the Physique settings failed. Try again in a moment.',
        field: null,
      });
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setStatus(null);
    const update = physiqueUpdate(fields, saved);
    if ('problem' in update) {
      setError(update.problem);
      return;
    }
    void send(update.body, 'Saved your Physique settings.');
  }

  function restoreDefaults() {
    setError(null);
    setStatus(null);
    void send({ settings: null }, 'Restored the default Physique settings.');
  }

  /** A new unit converts the edges already typed, so 160 lb doesn't become 160 kg (#2874 usability test). */
  const setRangeUnit = (next: WeightUnit) => {
    // Converted from the edges as last entered, so switching back gives them exactly (160, not 159.99).
    const entered = rangeEntered.current ?? { bottom: fields.rangeBottom, top: fields.rangeTop, unit: fields.rangeUnit };
    rangeEntered.current = entered;
    const { bottom, top } = convertRangeEdges(entered, next);
    setFields((f) => ({ ...f, rangeUnit: next, rangeBottom: bottom, rangeTop: top }));
    setStatus(null);
    setError(null);
  };
  const rangeError = error?.field === 'rangeBottom' || error?.field === 'rangeTop';
  // A refused range brings its edge into view and focus, since Save is far below it.
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (rangeError) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [error, rangeError]);

  /** Only the input a problem is in points at the message, and is marked invalid. */
  const problemProps = (key: PhysiqueInput) =>
    error?.field === key ? { 'aria-describedby': errorId, 'aria-invalid': true } : {};
  /** `unitWord` is the unit as said aloud, in the input's name (the shown unit is hidden from it). */
  const numberField = (
    key: PhysiqueTextField,
    label: string,
    unit: string,
    unitWord: string,
    limits: { min: number; max: number },
    step = 'any',
  ) => (
    <label className={styles.field}>
      <span>{label}</span>
      <span className={styles.inputRow}>
        <input
          type="number"
          inputMode="decimal"
          step={step}
          min={limits.min}
          max={limits.max}
          className={styles.input}
          value={fields[key]}
          aria-label={`${label}, ${unitWord}`}
          {...problemProps(key)}
          onChange={(e) => set(key, e.target.value)}
        />
        <span aria-hidden="true">{unit}</span>
      </span>
    </label>
  );
  const toggle = (key: 'leftRightOn' | 'frameOn' | 'ratioOn' | 'changeOn', label: string) => (
    <label className={styles.check}>
      <input type="checkbox" checked={fields[key]} onChange={(e) => set(key, e.target.checked)} />
      {label}
    </label>
  );

  return (
    <form ref={formRef} className={styles.form} onSubmit={handleSubmit} aria-label="Physique settings" noValidate>
      <section>
        <h2>Physique</h2>
        <p>
          The checks the <Link href="/physique">Physique page</Link> runs on your measurements. They compare your
          measurements with proportion conventions; they aren’t a health assessment.
        </p>
      </section>

      <fieldset className={styles.group}>
        <legend>Age</legend>
        {numberField('age', 'Age', 'years', 'whole years', { min: AGE_LIMITS.MIN_YEARS, max: AGE_LIMITS.MAX_YEARS }, '1')}
        <p className={styles.hint}>
          The Jackson-Pollock seven-site body-fat method needs it. Leave it empty to clear it.
          {saved.ageSetOn !== null && ` Entered ${saved.ageSetOn}.`}
          {saved.ageSetOn !== null &&
            today !== null &&
            ageYearOld(saved.ageSetOn, today) &&
            ' That was a year or more ago: check it is still right.'}
        </p>
      </fieldset>

      <fieldset className={styles.group}>
        <legend>Maintenance range</legend>
        <p className={styles.hint}>
          The body weight you aim to stay within when you aren’t cutting or bulking. Leave both empty to clear it.
        </p>
        <div className={styles.inputRow}>
          {numberField('rangeBottom', 'Bottom', fields.rangeUnit, fields.rangeUnit === 'kg' ? 'kilograms' : 'pounds', maintenanceRangeLimits(fields.rangeUnit))}
          {numberField('rangeTop', 'Top', fields.rangeUnit, fields.rangeUnit === 'kg' ? 'kilograms' : 'pounds', maintenanceRangeLimits(fields.rangeUnit))}
          <label className={styles.field}>
            <span>Unit</span>
            <select
              className={styles.input}
              value={fields.rangeUnit}
              aria-label="Maintenance range unit"
              onChange={(e) => setRangeUnit(e.target.value as WeightUnit)}
            >
              {WEIGHT_UNIT_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
        </div>
        {/* A range problem shows beside the range, not at the foot of a long page (#2874 usability test). */}
        {error && rangeError && (
          <p id={errorId} role="alert" className={styles.error}>
            {error.message}
          </p>
        )}
      </fieldset>

      <fieldset className={styles.group}>
        <legend>Left and right</legend>
        {toggle('leftRightOn', 'Compare left and right')}
        {numberField('leftRightPercent', 'Flag a difference above', '%', 'percent', PHYSIQUE_SETTINGS_LIMITS.leftRightThresholdPercent)}
        <p className={styles.hint}>
          Default {DEFAULT_PHYSIQUE_SETTINGS.leftRight.thresholdPercent}%: a tape measurement repeats to within about 1 to 2%.
        </p>
      </fieldset>

      <fieldset className={styles.group}>
        <legend>Size against frame</legend>
        {toggle('frameOn', 'Compare each area with the size your frame predicts')}
        {numberField(
          'framePercent',
          'Flag an area under this share of the size your frame predicts',
          '%',
          'percent',
          PHYSIQUE_SETTINGS_LIMITS.frameSharePercent,
        )}
        <fieldset className={styles.subgroup}>
          <legend>Areas to compare</legend>
          {PHYSIQUE_FRAME_AREAS.map((area) => (
            <label key={area} className={styles.check}>
              <input
                type="checkbox"
                checked={fields.frameAreas[area]}
                onChange={(e) => set('frameAreas', { ...fields.frameAreas, [area]: e.target.checked })}
              />
              {getMeasurementKind(area)?.label ?? area}
            </label>
          ))}
          <p className={styles.hint}>
            This app measures some of these areas differently from the formula, and the others the same way:
          </p>
          <ul className={styles.hint}>
            {PHYSIQUE_FRAME_AREAS.filter((area) => FRAME_MEASUREMENT_NOTES[area] !== null).map((area) => (
              <li key={area}>
                <strong>{getMeasurementKind(area)?.label ?? area}:</strong> {FRAME_MEASUREMENT_NOTES[area]}
              </li>
            ))}
          </ul>
        </fieldset>
        <p className={styles.hint}>
          Your frame is your height and your wrist and ankle sizes. The size it predicts for each area comes from a
          formula by Casey Butt, a writer on natural bodybuilding, published on his own website. It predicts the most a
          lean, drug-free bodybuilder builds after years of training, not an average size. He says most people never
          reach it in every area, so every area is off by default. It was written for men, so the check is unavailable
          with the female body-fat formula.
        </p>
      </fieldset>

      <fieldset className={styles.group}>
        <legend>Ratio between areas</legend>
        {toggle('ratioOn', 'Compare ratios between areas')}
        <p className={styles.hint}>
          No ratio has a scientific reference, so none has a default band. Set the lowest, the highest or both; leave
          both empty for no finding.
        </p>
        {PHYSIQUE_RATIO_IDS.map((id) => {
          const convention = POPULAR_RATIO_CONVENTIONS[id];
          const { label } = PHYSIQUE_RATIOS[id];
          const band = (end: 'min' | 'max') => (
            <label className={styles.field}>
              <span>{end === 'min' ? 'Lowest' : 'Highest'}</span>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min={PHYSIQUE_SETTINGS_LIMITS.ratioBand.min}
                max={PHYSIQUE_SETTINGS_LIMITS.ratioBand.max}
                className={styles.input}
                aria-label={`${label}, ${end === 'min' ? 'lowest' : 'highest'}`}
                {...problemProps(`${id}.${end}`)}
                value={fields.bands[id][end]}
                onChange={(e) => set('bands', { ...fields.bands, [id]: { ...fields.bands[id], [end]: e.target.value } })}
              />
            </label>
          );
          return (
            <fieldset key={id} className={styles.subgroup}>
              <legend>{label}</legend>
              <div className={styles.inputRow}>
                {band('min')}
                {band('max')}
              </div>
              {convention && (
                <p className={styles.hint}>
                  Often given as {convention.value}: {convention.label.toLowerCase()}.
                </p>
              )}
            </fieldset>
          );
        })}
      </fieldset>

      <fieldset className={styles.group}>
        <legend>Change over time</legend>
        {toggle('changeOn', 'Flag an area that hasn’t grown')}
        {numberField('changePercent', 'Least growth', '%', 'percent', PHYSIQUE_SETTINGS_LIMITS.changeThresholdPercent)}
        {numberField('changeMonths', 'Window', 'months', 'months', PHYSIQUE_SETTINGS_LIMITS.changeWindowMonths, '1')}
        <p className={styles.hint}>
          Default {DEFAULT_PHYSIQUE_SETTINGS.change.thresholdPercent}% over {DEFAULT_PHYSIQUE_SETTINGS.change.windowMonths} months, only while your body
          weight held or rose.
        </p>
      </fieldset>

      {error && !rangeError && (
        <p id={errorId} role="alert" className={styles.error}>
          {error.message}
        </p>
      )}
      {/* Always present, so a screen reader announces the message when it appears (#1889). */}
      <div role="status">{status && <p>{status}</p>}</div>
      <div className={styles.actions}>
        <button type="submit" className={buttons.primary} disabled={busy}>
          {busy ? 'Saving…' : 'Save Physique settings'}
        </button>
        <button type="button" className={buttons.button} disabled={busy} onClick={restoreDefaults}>
          Restore defaults
        </button>
      </div>
    </form>
  );
}
