'use client';

import Link from 'next/link';
import { useId, useState, type FormEvent } from 'react';
import { getMeasurementKind, PHYSIQUE_RATIOS, POPULAR_RATIO_CONVENTIONS } from '@lifting-logbook/core';
import { AGE_LIMITS, PHYSIQUE_FRAME_AREAS, PHYSIQUE_RATIO_IDS, PHYSIQUE_SETTINGS_LIMITS } from '@lifting-logbook/types/values';
import type {
  PhysiqueRatioBand,
  PhysiqueRatioId,
  PhysiqueSettings,
  PhysiqueSettingsResponse,
  UpdatePhysiqueSettingsRequest,
} from '@lifting-logbook/types';
import buttons from '@/components/button.module.css';
import { localToday } from '@/lib/calendarDay';
import { updatePhysiqueSettings } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import styles from './physiqueSettings.module.css';

/** The form's fields: each number as typed, so a half-typed value never reads as another. */
interface Fields {
  age: string;
  leftRightOn: boolean;
  leftRightPercent: string;
  frameOn: boolean;
  framePercent: string;
  frameAreas: PhysiqueSettings['frame']['areas'];
  ratioOn: boolean;
  bands: Record<PhysiqueRatioId, { min: string; max: string }>;
  changeOn: boolean;
  changePercent: string;
  changeMonths: string;
}

/** The fields typed as text. */
type TextKey = 'age' | 'leftRightPercent' | 'framePercent' | 'changePercent' | 'changeMonths';

const text = (n: number | undefined) => (n === undefined ? '' : String(n));

function fieldsOf({ age, settings }: PhysiqueSettingsResponse): Fields {
  const bandText = (id: PhysiqueRatioId) => ({ min: text(settings.ratio.bands[id]?.min), max: text(settings.ratio.bands[id]?.max) });
  return {
    age: text(age ?? undefined),
    leftRightOn: settings.leftRight.enabled,
    leftRightPercent: text(settings.leftRight.thresholdPercent),
    frameOn: settings.frame.enabled,
    framePercent: text(settings.frame.sharePercent),
    frameAreas: { ...settings.frame.areas },
    ratioOn: settings.ratio.enabled,
    bands: {
      shoulders_to_waist: bandText('shoulders_to_waist'),
      chest_to_waist: bandText('chest_to_waist'),
      upper_arm_to_calf: bandText('upper_arm_to_calf'),
      mid_thigh_to_calf: bandText('mid_thigh_to_calf'),
    },
    changeOn: settings.change.enabled,
    changePercent: text(settings.change.thresholdPercent),
    changeMonths: text(settings.change.windowMonths),
  };
}

class FieldProblem extends Error {}

/** A typed number inside `limits`, or a problem naming the field as its label does. */
function numberIn(raw: string, label: string, limits: { min: number; max: number }, whole = false): number {
  const n = Number(raw.trim());
  if (raw.trim() === '' || !Number.isFinite(n) || (whole && !Number.isInteger(n)) || n < limits.min || n > limits.max) {
    throw new FieldProblem(`${label} must be ${whole ? 'a whole number' : 'a number'} from ${limits.min} to ${limits.max}.`);
  }
  return n;
}

/** The settings to send, from the fields; throws a `FieldProblem` naming the first bad one. */
function settingsOf(f: Fields): PhysiqueSettings {
  const L = PHYSIQUE_SETTINGS_LIMITS;
  const bands: Partial<Record<PhysiqueRatioId, PhysiqueRatioBand>> = {};
  for (const id of PHYSIQUE_RATIO_IDS) {
    const { min, max } = f.bands[id];
    const label = PHYSIQUE_RATIOS[id].label;
    const band: PhysiqueRatioBand = {
      ...(min.trim() === '' ? {} : { min: numberIn(min, `${label}, lowest`, L.ratioBand) }),
      ...(max.trim() === '' ? {} : { max: numberIn(max, `${label}, highest`, L.ratioBand) }),
    };
    if (band.min !== undefined && band.max !== undefined && band.min > band.max) {
      throw new FieldProblem(`${label}: the lowest must not be above the highest.`);
    }
    if (band.min !== undefined || band.max !== undefined) bands[id] = band;
  }
  return {
    leftRight: { enabled: f.leftRightOn, thresholdPercent: numberIn(f.leftRightPercent, 'Left and right difference', L.leftRightThresholdPercent) },
    frame: { enabled: f.frameOn, sharePercent: numberIn(f.framePercent, 'Share of the frame size', L.frameSharePercent), areas: f.frameAreas },
    ratio: { enabled: f.ratioOn, bands },
    change: {
      enabled: f.changeOn,
      thresholdPercent: numberIn(f.changePercent, 'Least growth', L.changeThresholdPercent),
      windowMonths: numberIn(f.changeMonths, 'Window', L.changeWindowMonths, true),
    },
  };
}

/** True when `setOn` (YYYY-MM-DD) is a year or more before `today`, so the age may have moved on. */
function yearOld(setOn: string, today: string): boolean {
  const [y, m, d] = setOn.split('-').map(Number) as [number, number, number];
  return `${String(y + 1).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` <= today;
}

/**
 * Settings > Physique (#2276, proposal section 3): each check's switch and thresholds, and the
 * lifter's age, which the Jackson-Pollock body-fat method needs. One Save sends the settings whole,
 * and the age only when it changed, so its date stays the day it was entered. Restore defaults
 * puts every check's default back. The values are health data: nothing here is logged but the
 * failed operation's name.
 */
export default function PhysiqueSettingsForm({ initial }: { initial: PhysiqueSettingsResponse }) {
  const [saved, setSaved] = useState(initial);
  const [fields, setFields] = useState(() => fieldsOf(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const errorId = useId();
  const [today] = useState(localToday);

  const set = <K extends keyof Fields>(key: K, value: Fields[K]) => {
    setFields((f) => ({ ...f, [key]: value }));
    setStatus(null);
  };

  async function send(body: UpdatePhysiqueSettingsRequest, done: string) {
    setBusy(true);
    try {
      const stored = await updatePhysiqueSettings(body, localToday());
      setSaved(stored);
      setFields(fieldsOf(stored));
      setStatus(done);
    } catch (err) {
      logClientError('updatePhysiqueSettings', err);
      setError(err instanceof Error ? err.message : 'Saving the Physique settings failed. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setStatus(null);
    let body: UpdatePhysiqueSettingsRequest;
    try {
      body = { settings: settingsOf(fields) };
      if (fields.age.trim() !== text(saved.age ?? undefined)) {
        body.age = fields.age.trim() === '' ? null : numberIn(fields.age, 'Age', { min: AGE_LIMITS.MIN_YEARS, max: AGE_LIMITS.MAX_YEARS }, true);
      }
    } catch (problem) {
      if (!(problem instanceof FieldProblem)) throw problem;
      setError(problem.message);
      return;
    }
    void send(body, 'Saved your Physique settings.');
  }

  function restoreDefaults() {
    setError(null);
    setStatus(null);
    void send({ settings: null }, 'Restored the default Physique settings.');
  }

  const describedBy = error ? errorId : undefined;
  const numberField = (key: TextKey, label: string, unit: string, limits: { min: number; max: number }, step = 'any') => (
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
          aria-describedby={describedBy}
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
    <form className={styles.form} onSubmit={handleSubmit} aria-label="Physique settings" noValidate>
      <section>
        <h2>Physique</h2>
        <p>
          The checks the <Link href="/physique">Physique page</Link> runs on your measurements. They compare your
          measurements with proportion conventions; they aren’t a health assessment.
        </p>
      </section>

      <fieldset className={styles.group}>
        <legend>Age</legend>
        {numberField('age', 'Age (whole years)', 'years', { min: AGE_LIMITS.MIN_YEARS, max: AGE_LIMITS.MAX_YEARS }, '1')}
        <p className={styles.hint}>
          The Jackson-Pollock seven-site body-fat method needs it. Leave it empty to clear it.
          {saved.ageSetOn !== null && ` Entered ${saved.ageSetOn}.`}
          {saved.ageSetOn !== null && yearOld(saved.ageSetOn, today) && ' That was a year or more ago: check it is still right.'}
        </p>
      </fieldset>

      <fieldset className={styles.group}>
        <legend>Left and right</legend>
        {toggle('leftRightOn', 'Compare left and right')}
        {numberField('leftRightPercent', 'Flag a difference above', '%', PHYSIQUE_SETTINGS_LIMITS.leftRightThresholdPercent)}
        <p className={styles.hint}>Default 3%: a tape measurement repeats to within about 1 to 2%.</p>
      </fieldset>

      <fieldset className={styles.group}>
        <legend>Size against frame</legend>
        {toggle('frameOn', 'Compare areas with a frame-scaled size')}
        {numberField('framePercent', 'Flag an area under this share of its frame size', '%', PHYSIQUE_SETTINGS_LIMITS.frameSharePercent)}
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
        </fieldset>
        <p className={styles.hint}>
          Every area is off by default: the frame formulas, from Casey Butt’s own site, could not be checked against
          their source. Written for men, so the check is unavailable with the female body-fat formula.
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
                aria-describedby={describedBy}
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
        {numberField('changePercent', 'Least growth', '%', PHYSIQUE_SETTINGS_LIMITS.changeThresholdPercent)}
        {numberField('changeMonths', 'Window', 'months', PHYSIQUE_SETTINGS_LIMITS.changeWindowMonths, '1')}
        <p className={styles.hint}>Default 1% over 3 months, only while your body weight held or rose.</p>
      </fieldset>

      {error && (
        <p id={errorId} role="alert" className={styles.error}>
          {error}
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
