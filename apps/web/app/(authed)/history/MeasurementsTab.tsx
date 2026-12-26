'use client';

import Link from 'next/link';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { BODY_FAT_KIND, BODY_FAT_SOURCE_KINDS, isCalculatedBodyFatMethod, type MeasurementKindDef } from '@lifting-logbook/core';
import { BODY_FAT_FORMULAS, BODY_FAT_METHODS, LENGTH_UNIT_OPTIONS } from '@lifting-logbook/types/values';
import type {
  BodyFatFormula,
  BodyFatMethod,
  BodyFatHistoryResponse,
  BodyFatReadingResponse,
  BodyMeasurementResponse,
  BodyMeasurementSide,
  BodyMeasurementUnit,
  BodyMeasurementValue,
  LengthUnit,
} from '@lifting-logbook/types';
import {
  aroundToFlat,
  BODY_FAT_METHOD_LABELS,
  bodyFatMethodOf,
  convertMeasurement,
  displayUnitFor,
  flatToAround,
  latestMeasurements,
  measurementHint,
  measurementSeries,
  MEASUREMENT_GROUP_LABELS,
  RECORDABLE_MEASUREMENT_KINDS,
  recordedBodyFatMethods,
  type LatestMeasurement,
  type MeasurementSeries,
} from '@lifting-logbook/view-models/measurements';
import buttons from '@/components/button.module.css';
import InfoTip from '@/components/InfoTip';
import { deleteMeasurement, fetchBodyFatHistory, fetchPhysiqueSettings, recordMeasurements } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import { saveBodyFatFormula, saveLengthUnit } from '../settings/units/actions';
import { bodyWeightError } from './bodyWeightError';
import { ChartGuide, ChartReadout, PickedRing, pickFromClick, pickedIndex, useChartPick } from './ChartPick';
import styles from './history.module.css';
import { useChartWidth } from './useChartWidth';

const SIDE_LABEL: Record<BodyMeasurementSide, string> = { none: '', left: 'Left', right: 'Right' };
/** Each side's line, told apart by its pattern and its points' shape, which the legend draws (#2939). */
const SIDE_LINE: Record<BodyMeasurementSide, { className: string; legend: string }> = {
  none: { className: styles.chartLine, legend: 'solid line, round points' },
  left: { className: styles.chartLineDotted, legend: 'dotted line, round points' },
  right: { className: styles.chartLineDashed, legend: 'dashed line, hollow square points' },
};

/** A reading's point: a hollow square on the right side's line, so a round left point at the same
 *  value shows inside it; round otherwise (#2939). */
function SidePoint({ side, cx, cy }: { side: BodyMeasurementSide; cx: number; cy: number }) {
  return side === 'right' ? (
    <rect x={cx - 4.5} y={cy - 4.5} width={9} height={9} className={styles.chartPointHollow} />
  ) : (
    <circle cx={cx} cy={cy} r={3} className={styles.chartPoint} />
  );
}
const GROUPS = Object.entries(MEASUREMENT_GROUP_LABELS) as [MeasurementKindDef['group'], string][];

/** A latest row's name, its side in brackets: "Upper arm (left)"; a body-fat row's method after a colon. */
function rowName(row: { kind: { label: string }; side: BodyMeasurementSide; method?: BodyFatMethod }): string {
  const name = [row.kind.label, row.side === 'none' ? '' : `(${SIDE_LABEL[row.side].toLowerCase()})`].filter(Boolean).join(' ');
  return row.method ? `${name}: ${BODY_FAT_METHOD_LABELS[row.method]}` : name;
}

/** One stored value, as its Delete names it and the API finds it. */
interface StoredValue {
  date: string;
  kind: { id: string; label: string };
  side: BodyMeasurementSide;
  method?: BodyFatMethod;
}
/** The two tables that offer Delete: the newest values, and the chosen kind's values by date (#2167). */
type DeletePlace = 'latest' | 'chart';
/** The focus key of the chart's kind picker, for when a kind's last value is deleted. */
const CHART_PICKER = 'chart-picker';
/** In-page targets: the record form, below the values, and the Latest table its save updates (#2938). */
const RECORD_FORM_ID = 'record-measurements';
const LATEST_ID = 'latest-measurements';
/** The chart's kind picker: a link lands on it with the chart just below (#2938). */
const CHART_ID = 'measurement-chart';

/** A Latest row: a recorded value, or a body-fat percentage the API worked out (#2170). */
type LatestRow = LatestMeasurement & { calculated?: boolean };
const BODY_FAT_DEF = RECORDABLE_MEASUREMENT_KINDS.find((k) => k.id === BODY_FAT_KIND);
/** The recorded rows with the calculated ones after recorded body fat, in catalog order. */
function withCalculated(recorded: readonly LatestMeasurement[], calculated: readonly BodyFatReadingResponse[]): LatestRow[] {
  if (!BODY_FAT_DEF) return [...recorded];
  const rows = calculated.map(
    (c): LatestRow => ({ kind: BODY_FAT_DEF, side: 'none', date: c.date, value: c.percent, unit: '%', method: c.method, calculated: true }),
  );
  const place = (row: LatestRow) => RECORDABLE_MEASUREMENT_KINDS.indexOf(row.kind);
  return [...recorded, ...rows].sort((a, b) => place(a) - place(b));
}

/** The recordable methods the form offers, then the two the app calculates (#2072). */
const FORM_BODY_FAT_METHODS = BODY_FAT_METHODS.filter((m) => m !== 'not_recorded' && !isCalculatedBodyFatMethod(m));
/** The calculated methods the form offers: those from tape, then Jackson-Pollock from skinfolds (#2276). */
const CALCULATED_METHODS = BODY_FAT_METHODS.filter(isCalculatedBodyFatMethod);
/** Worked out from skinfolds and the lifter's age, which Settings > Physique holds (#2276). */
const SKINFOLD_METHOD: BodyFatMethod = 'jackson_pollock_7';
/** What a calculated method is worked out from, by formula setting (null while unknown). */
function calculatedFrom(method: BodyFatMethod, formula: BodyFatFormula | null): string {
  if (method === 'us_navy') {
    if (formula === 'male') return 'your height, neck and natural waist';
    if (formula === 'female') return 'your height, neck, natural waist and hips';
    return 'your height, neck and natural waist, and your hips too with the female formula';
  }
  if (method === 'relative_fat_mass') return 'your height and natural waist';
  if (method === SKINFOLD_METHOD) return 'your seven skinfolds, recorded on one date, and your age';
  return 'your tape measurements';
}
const FORMULA_LABEL: Record<BodyFatFormula, string> = { male: 'Male', female: 'Female' };
/** The values a calculated body-fat reading is worked out from, as one string that changes when they do. */
function bodyFatSourcesKey(measurements: readonly BodyMeasurementResponse[]): string {
  return measurements
    .filter((e) => BODY_FAT_SOURCE_KINDS.includes(e.kind))
    .map((e) => `${e.date}|${e.kind}|${e.side}|${e.method ?? ''}|${e.value}|${e.unit}`)
    .join(',');
}
/**
 * The body-fat formula setting as the page knows it (#2072): a formula, null when the lifter has
 * set none, or not known yet ('unread') or at all ('failed'). Only null asks for it, so a slow or
 * failed read never offers to overwrite a saved setting.
 */
type FormulaState = BodyFatFormula | null | 'unread' | 'failed';
const knownFormula = (formula: FormulaState): BodyFatFormula | null =>
  formula === 'male' || formula === 'female' ? formula : null;

/**
 * History > Measurements (#1866): the weigh-ins section (`weight`), then the other body
 * measurements: a dated form to record them, each kind's latest value with its date, and a chart of
 * one kind over time. Values show in the lifter's length unit, and a value saved here is stored in
 * it. `HistoryTabs` holds the list and the unit, so a change survives switching tabs.
 */
export default function MeasurementsTab({
  weight,
  measurements,
  onRecorded,
  onDeleted,
  lengthUnit,
  midThighDistanceCm: initialMidThighCm,
  onLengthUnitChange,
  loadFailed,
}: {
  weight: ReactNode;
  measurements: BodyMeasurementResponse[];
  onRecorded: (date: string, values: BodyMeasurementValue[]) => void;
  /** Called once the API has deleted a value (#1999). */
  onDeleted: (deleted: BodyMeasurementResponse) => void;
  lengthUnit: LengthUnit;
  /** Where mid-thigh is measured (#2272), named in its hint. */
  midThighDistanceCm: number;
  onLengthUnitChange: (unit: LengthUnit) => void;
  loadFailed: boolean;
}) {
  const [unitError, setUnitError] = useState<string | null>(null);
  const [showFlat, setShowFlat] = useState(false);
  const [savingUnit, setSavingUnit] = useState(false);
  // An unset distance defaults by length unit, so a unit change here takes the API's new value.
  const [midThighDistanceCm, setMidThighDistanceCm] = useState(initialMidThighCm);
  const latest = useMemo(() => latestMeasurements(measurements), [measurements]);
  const chartKinds = useMemo(() => latest.map((r) => r.kind), [latest]);
  // Deleting a value (#1999, #2167): it asks to confirm first, as a weigh-in does.
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Each message shows at the table the Delete was pressed in (#2167).
  const [deleteError, setDeleteError] = useState<{ place: DeletePlace; text: string } | null>(null);
  const focusTargets = useRef(new Map<string, HTMLElement>());
  const heading = useRef<HTMLHeadingElement>(null);
  const [deleted, setDeleted] = useState<{ place: DeletePlace; text: string } | null>(null);
  // The formula setting and the body-fat methods the API lists, newest reading's first (#2072), read
  // again when a value body fat is worked out from changes, or the formula does. Without them the
  // form still records, and the chart offers the recorded methods.
  const [formula, setFormula] = useState<FormulaState>('unread');
  const [apiMethods, setApiMethods] = useState<BodyFatMethod[]>([]);
  const [formulaSaves, setFormulaSaves] = useState(0);
  // Each calculated method's newest reading (#2170); 'failed' when one couldn't be read.
  const [estimates, setEstimates] = useState<BodyFatReadingResponse[] | 'failed'>([]);
  const fatSources = useMemo(() => bodyFatSourcesKey(measurements), [measurements]);
  useEffect(() => {
    let live = true;
    const readEstimates = async (history: BodyFatHistoryResponse) => {
      const newest = await Promise.all(
        history.methods.filter(isCalculatedBodyFatMethod).map(async (method) => {
          const { readings } = history.method === method ? history : await fetchBodyFatHistory(method);
          return readings.slice(-1);
        }),
      );
      if (live) setEstimates(newest.flat());
    };
    fetchBodyFatHistory()
      .then((history) => {
        if (!live) return;
        setFormula(history.formula);
        setApiMethods(history.methods);
        readEstimates(history).catch((e: unknown) => {
          logClientError('fetchBodyFatHistory', e);
          if (live) setEstimates('failed');
        });
      })
      .catch((e: unknown) => {
        logClientError('fetchBodyFatHistory', e);
        if (live) setFormula((f) => (f === 'unread' ? 'failed' : f));
      });
    return () => {
      live = false;
    };
  }, [fatSources, formulaSaves]);
  const calculated = useMemo(() => apiMethods.filter(isCalculatedBodyFatMethod), [apiMethods]);
  const rows = useMemo(() => withCalculated(latest, estimates === 'failed' ? [] : estimates), [latest, estimates]);
  /**
   * The rows whose button may take focus after a render, first one still shown wins: its Confirm or
   * Delete, then the row after it, then the one before; the heading if none is left.
   */
  const [focusRows, setFocusRows] = useState<string[] | null>(null);
  useEffect(() => {
    if (focusRows === null) return;
    const button = focusRows.map((k) => focusTargets.current.get(k)).find(Boolean);
    (button ?? heading.current)?.focus();
    setFocusRows(null);
  }, [focusRows]);
  const rowKey = (row: { kind: { id: string }; side: BodyMeasurementSide; method?: BodyFatMethod }) =>
    `${row.kind.id}|${row.side}|${row.method ?? ''}`;
  const chartKey = (row: StoredValue) => `chart|${rowKey(row)}|${row.date}`;
  const keep = (key: string) => (el: HTMLElement | null) => {
    if (el) focusTargets.current.set(key, el);
    else focusTargets.current.delete(key);
  };

  function cancelDelete(key: string) {
    setConfirming(null);
    setDeleteError(null);
    setFocusRows([key]);
  }

  async function handleDelete(row: StoredValue, place: DeletePlace, key: string, neighbours: readonly string[]) {
    setDeleting(true);
    setDeleteError(null);
    setDeleted(null);
    try {
      await deleteMeasurement(row.date, row.kind.id, row.side, ...(row.method ? [row.method] : []));
      const gone = measurements.find(
        (e) => e.date === row.date && e.kind === row.kind.id && e.side === row.side && bodyFatMethodOf(e) === row.method,
      );
      if (gone) onDeleted(gone);
      setConfirming(null);
      setDeleted({ place, text: `Deleted ${rowName(row)} of ${row.date}.` });
      // An earlier value of the same kind and side takes the row's place; else a neighbour's Delete takes focus.
      setFocusRows([key, ...neighbours]);
    } catch (e) {
      logClientError('deleteMeasurement', e, { date: row.date, kind: row.kind.id, side: row.side, ...(row.method && { method: row.method }) });
      setDeleteError({ place, text: bodyWeightError(e, 'Deleting the measurement failed. Try again in a moment.') });
      setFocusRows([key]);
    } finally {
      setDeleting(false);
    }
  }

  /** A value's Delete, then Confirm delete and Keep. `neighbours` take focus, in order, once it is gone. */
  function deleteControl(row: StoredValue, place: DeletePlace, key: string, neighbours: readonly string[]) {
    const name = `${rowName(row)} of ${row.date}`;
    return (
      <span
        className={styles.measureActions}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && confirming === key && !deleting) cancelDelete(key);
        }}
      >
        {confirming === key ? (
          <>
            <button
              ref={keep(key)}
              type="button"
              className={styles.bodyWeightButton}
              aria-label={`Confirm delete: ${name}`}
              onClick={() => void handleDelete(row, place, key, neighbours)}
              disabled={deleting}
            >
              Confirm delete
            </button>
            <button
              type="button"
              className={styles.bodyWeightButton}
              aria-label={`Keep ${name}`}
              onClick={() => cancelDelete(key)}
              disabled={deleting}
            >
              Keep
            </button>
          </>
        ) : (
          <button
            ref={keep(key)}
            type="button"
            className={styles.bodyWeightButton}
            aria-label={`Delete ${name}`}
            onClick={() => {
              setConfirming(key);
              setDeleteError(null);
              setDeleted(null);
              setFocusRows([key]);
            }}
            disabled={deleting}
          >
            Delete
          </button>
        )}
      </span>
    );
  }

  /** What a table's last Delete did. With no table left, the message shows above where Latest was. */
  const deletedAt = (place: DeletePlace) => {
    const shownAt = latest.length === 0 ? 'latest' : deleted?.place;
    return shownAt === place ? deleted?.text : undefined;
  };
  const deleteErrorAt = (place: DeletePlace) =>
    deleteError?.place === place && (
      <p role="alert" className={styles.bodyWeightError}>
        {deleteError.text}
      </p>
    );

  // One save at a time (the select is disabled meanwhile), so a failure rolls back to the unit
  // the server still holds.
  async function changeUnit(next: LengthUnit) {
    const previous = lengthUnit;
    setUnitError(null);
    setSavingUnit(true);
    onLengthUnitChange(next);
    try {
      const saved = await saveLengthUnit(next);
      setMidThighDistanceCm(saved.midThighDistanceCm);
    } catch (e) {
      logClientError('saveLengthUnit', e, { lengthUnit: next });
      onLengthUnitChange(previous);
      setUnitError('Saving the length unit failed. Try again in a moment.');
    } finally {
      setSavingUnit(false);
    }
  }

  return (
    <div>
      {/* The weight section and the measurements' values and chart come before the long record
          form (#2938); these skip past the weight section, or to the form. */}
      {latest.length > 0 && (
        <p className={styles.bodyWeightHint}>
          Go to your <a href={`#${CHART_ID}`}>measurement chart</a> or{' '}
          <a href={`#${RECORD_FORM_ID}`}>record new measurements</a>
        </p>
      )}
      <section aria-labelledby="weight-heading" className={styles.measureSection}>
        <h2 id="weight-heading" className={styles.measureHeading}>
          Weight
        </h2>
        {weight}
      </section>

      <section aria-labelledby="measurements-heading" className={styles.measureSection}>
        <h2 id="measurements-heading" ref={heading} tabIndex={-1} className={styles.measureHeading}>
          Body measurements
        </h2>
        <p className={styles.bodyWeightHint}>
          <Link href="/physique">See what your measurements show on the Physique page</Link>
        </p>
        <label className={styles.measureUnit}>
          Lengths in{' '}
          <select
            className={styles.select}
            value={lengthUnit}
            disabled={savingUnit}
            onChange={(e) => void changeUnit(e.target.value as LengthUnit)}
          >
            {LENGTH_UNIT_OPTIONS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </label>
        {unitError && (
          <p role="alert" className={styles.bodyWeightError}>
            {unitError}
          </p>
        )}
        {loadFailed && (
          <p role="status" className={styles.loadError}>
            We couldn’t load your measurements just now. Refresh the page in a moment to try again.
          </p>
        )}
        <p role="status" className={styles.doneLine}>
          {deletedAt('latest')}
        </p>

        {latest.length === 0 ? (
          !loadFailed && <p className={styles.empty}>No measurements yet.</p>
        ) : (
          <>
            <h3 id={LATEST_ID} tabIndex={-1} className={styles.measureSubheading}>
              Latest
            </h3>
            <label className={styles.measureToggle}>
              <input type="checkbox" checked={showFlat} onChange={(e) => setShowFlat(e.target.checked)} />
              Show flat widths
            </label>
            {estimates === 'failed' && (
              <p role="status" className={styles.bodyWeightHint}>
                We couldn’t load your calculated body fat just now. Refresh the page in a moment to try again.
              </p>
            )}
            {measurements.length > latest.length && (
              <p className={styles.bodyWeightHint}>
                To see or delete an older value, pick its measurement under Chart, below this table.
              </p>
            )}
            {deleteErrorAt('latest')}
            <div className={`${styles.tableWrapper} ${styles.measureLatest}`}>
              <table className={`${styles.table} ${styles.measureTable}`} aria-label="Latest measurements">
                <thead>
                  <tr>
                    <th scope="col">Measurement</th>
                    <th scope="col">Value</th>
                    <th scope="col">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const unit = displayUnitFor(row.kind, lengthUnit);
                    const shown = convertMeasurement(row.value, row.unit, unit);
                    const flat = showFlat && row.kind.flatSpan;
                    const name = row.calculated ? `${rowName(row)} (calculated)` : rowName(row);
                    const key = rowKey(row);
                    const at = latest.indexOf(row);
                    const neighbours = [latest[at + 1], latest[at - 1]].flatMap((r) => (r ? [rowKey(r)] : []));
                    return (
                      <tr key={key}>
                        <th scope="row" className={styles.measureRowHeader}>
                          {name}
                          <InfoTip
                            label={rowName(row)}
                            name={row.calculated ? `How ${rowName(row)} is calculated` : undefined}
                            hint={
                              row.calculated && row.method
                                ? `The app calculates this from ${calculatedFrom(row.method, knownFormula(formula))}. To change it, correct those.`
                                : measurementHint(row.kind, lengthUnit, midThighDistanceCm)
                            }
                          />
                        </th>
                        <td className={styles.oneLine}>
                          {flat ? `${aroundToFlat(row.kind.id, shown)} ${unit} flat` : `${shown} ${unit}`}
                        </td>
                        {/* The row's Delete sits with its date, under it on a phone, as in the by-date
                            tables, so the table fits a 320 px screen (#2966). */}
                        <td className={styles.oneLine}>
                          <span className={styles.measureValue}>
                            {row.date}
                            {row.calculated ? null : deleteControl(row, 'latest', key, neighbours)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <MeasurementChart
              measurements={measurements}
              kinds={chartKinds}
              lengthUnit={lengthUnit}
              calculated={calculated}
              newestMethod={apiMethods[0]}
              fatSources={fatSources}
              pickerRef={keep(CHART_PICKER)}
              onPicked={() => {
                // The last delete's message is about the measurement shown before.
                setDeleted(null);
                setDeleteError(null);
              }}
              // Date in the key: the newest value is in both tables.
              deleteControl={(row, neighbours) =>
                deleteControl(row, 'chart', chartKey(row), [...neighbours.map(chartKey), CHART_PICKER])
              }
              deleted={deletedAt('chart')}
              deleteError={deleteErrorAt('chart')}
            />
          </>
        )}

        <RecordMeasurements
          measurements={measurements}
          lengthUnit={lengthUnit}
          midThighDistanceCm={midThighDistanceCm}
          onRecorded={(date, values) => {
            setDeleted(null);
            onRecorded(date, values);
          }}
          formula={formula}
          onFormulaSaved={(saved) => {
            setFormula(saved);
            setFormulaSaves((n) => n + 1);
          }}
        />
      </section>
    </div>
  );
}

type Fields = Record<string, string>;

/**
 * The form's field groups: the kinds in `recorded` first, as "Measurements you record", then each
 * catalog group with the rest. A group left with no kinds isn't shown.
 */
function formSections(recorded: ReadonlySet<string>): [string, string, MeasurementKindDef[]][] {
  const yours = RECORDABLE_MEASUREMENT_KINDS.filter((k) => recorded.has(k.id));
  const sections: [string, string, MeasurementKindDef[]][] = [
    ['yours', 'Measurements you record', yours],
    ...GROUPS.map(([group, legend]): [string, string, MeasurementKindDef[]] => [
      group,
      legend,
      RECORDABLE_MEASUREMENT_KINDS.filter((k) => k.group === group && !recorded.has(k.id)),
    ]),
  ];
  return sections.filter(([, , kinds]) => kinds.length > 0);
}

/** The dated form: every field optional, grouped by catalog group, limbs split on request. */
function RecordMeasurements({
  measurements,
  lengthUnit,
  midThighDistanceCm,
  onRecorded,
  formula,
  onFormulaSaved,
}: {
  /** The lifter's recorded measurements, whose kinds the form puts first (#2988). */
  measurements: readonly BodyMeasurementResponse[];
  lengthUnit: LengthUnit;
  midThighDistanceCm: number;
  onRecorded: (date: string, values: BodyMeasurementValue[]) => void;
  /** The body-fat formula setting (#2072). */
  formula: FormulaState;
  onFormulaSaved: (formula: BodyFatFormula) => void;
}) {
  const [date, setDate] = useState(localToday);
  // The kinds the lifter has recorded come first, so one measured now and then is the first field
  // after the date, not two swipes down (#2988). Read once, so a save doesn't move fields about.
  const [sections] = useState(() => formSections(new Set(measurements.map((m) => m.kind))));
  const [fields, setFields] = useState<Fields>({});
  const [split, setSplit] = useState<ReadonlySet<string>>(new Set());
  const [flat, setFlat] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  /** What the last save recorded, so a repeat of it reads as one (#2938). */
  const lastSaved = useRef<string | null>(null);
  // The Save bar stays on screen and grows with its message, so the page keeps that much room
  // below a field scrolled to, and a save brings the field last typed in back out from under it.
  const saveBar = useRef<HTMLDivElement>(null);
  const lastField = useRef<HTMLInputElement | null>(null);
  useLayoutEffect(() => {
    const bar = saveBar.current;
    if (!bar) return;
    const root = document.documentElement;
    root.style.setProperty('--bottom-strip-room', `${bar.offsetHeight + 8}px`);
    // The field's whole row, so its name stays in view too, not under the sticky header.
    if (saved) (lastField.current?.closest(`.${styles.measureRow}`) ?? lastField.current)?.scrollIntoView?.({ block: 'nearest' });
    return () => {
      root.style.removeProperty('--bottom-strip-room');
    };
  }, [saved, error]);
  // How the body-fat value was measured (#2072); a calculated method saves no value.
  const [fatMethod, setFatMethod] = useState<BodyFatMethod | ''>('');
  const errorId = useId();
  const fatCalculated = fatMethod !== '' && isCalculatedBodyFatMethod(fatMethod);
  const [changingFormula, setChangingFormula] = useState(false);
  const known = knownFormula(formula);

  const set = (key: string, value: string) => {
    setFields((f) => ({ ...f, [key]: value }));
    setSaved(null);
  };
  const toggle = (setter: typeof setSplit, id: string, on: boolean) =>
    setter((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  /** The values to send, or a message naming the first field that isn't a number. */
  function collect(): BodyMeasurementValue[] | string {
    const values: BodyMeasurementValue[] = [];
    for (const kind of RECORDABLE_MEASUREMENT_KINDS) {
      const sides: BodyMeasurementSide[] = split.has(kind.id) ? ['left', 'right'] : ['none'];
      for (const side of sides) {
        const raw = (fields[`${kind.id}|${side}`] ?? '').trim();
        if (raw === '') continue;
        const isFat = kind.id === BODY_FAT_KIND;
        if (isFat && fatCalculated) continue;
        if (isFat && fatMethod === '') return 'Choose how body fat was measured.';
        const n = Number(raw);
        if (!Number.isFinite(n) || n <= 0) return `${fieldName(kind, side)} needs a number above 0.`;
        const value = flat.has(kind.id) ? flatToAround(kind.id, n) : n;
        const method = isFat && fatMethod !== '' ? { method: fatMethod } : {};
        values.push({ kind: kind.id, side, value, unit: displayUnitFor(kind, lengthUnit), ...method });
      }
    }
    return values.length === 0 ? 'Enter at least one measurement.' : values;
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSaved(null);
    const values = collect();
    if (typeof values === 'string') {
      setError(values);
      return;
    }
    setBusy(true);
    try {
      await recordMeasurements(date, values);
      onRecorded(date, values);
      setFields({});
      // Names each value as the Latest table does, so the lifter sees what changed here (#2938).
      const named = values.map((v) => {
        const kind = RECORDABLE_MEASUREMENT_KINDS.find((k) => k.id === v.kind);
        // The API reads a missing side as 'none'; collect() always sets one.
        return `${kind ? rowName({ kind, side: v.side ?? 'none', method: v.method }) : v.kind} ${v.value} ${v.unit}`;
      });
      const message = `${values.length} measurement${values.length === 1 ? '' : 's'} for ${date}: ${named.join('; ')}.`;
      // A repeat of the last save says so, or it would read as the old message left on screen.
      setSaved(lastSaved.current === message ? `Saved again: ${message}` : `Saved ${message}`);
      lastSaved.current = message;
    } catch (e) {
      logClientError('recordMeasurements', e, { date, count: values.length });
      const message = bodyWeightError(e, 'Saving the measurements failed. Try again in a moment.');
      // The API names the rejected entry (`values[2]: …`, `values[2].kind …`); the form names the field.
      setError(message.replace(/^values\[\d+\](?:: |\.)/, ''));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.measureForm} onSubmit={handleSubmit} aria-label="Record measurements">
      <h3 id={RECORD_FORM_ID} tabIndex={-1} className={styles.measureSubheading}>
        Record measurements
      </h3>
      <p className={styles.bodyWeightHint}>
        Every field is optional. A measurement already recorded for this date gets the new value.
      </p>
      <label className={styles.bodyWeightField}>
        Measurement date
        <input
          type="date"
          className={styles.bodyWeightInput}
          value={date}
          onChange={(e) => setDate(e.target.value)}
          required
        />
      </label>
      {sections.map(([key, legend, kinds]) => (
        <fieldset key={key} className={styles.measureGroup}>
          <legend>{legend}</legend>
          {key === 'yours' && (
            <p className={styles.bodyWeightHint}>The kinds you’ve recorded before. Every other kind is below, in its group.</p>
          )}
          {kinds.map((kind) => {
            const unit = displayUnitFor(kind, lengthUnit);
            const isSplit = split.has(kind.id);
            const isFlat = flat.has(kind.id);
            const sides: BodyMeasurementSide[] = isSplit ? ['left', 'right'] : ['none'];
            return (
              <div key={kind.id} className={styles.measureRow}>
                <span className={styles.measureName}>
                  {kind.label}
                  <InfoTip label={kind.label} hint={measurementHint(kind, lengthUnit, midThighDistanceCm)} />
                </span>
                {kind.id === BODY_FAT_KIND && (
                  <label className={styles.measureField}>
                    Method
                    <select
                      className={styles.select}
                      value={fatMethod}
                      onChange={(e) => {
                        setFatMethod(e.target.value as BodyFatMethod | '');
                        setSaved(null);
                      }}
                    >
                      <option value="">Choose…</option>
                      {FORM_BODY_FAT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {BODY_FAT_METHOD_LABELS[m]}
                        </option>
                      ))}
                      {CALCULATED_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {m === SKINFOLD_METHOD ?
                            `${BODY_FAT_METHOD_LABELS[m]} (calculated)`
                          : `${BODY_FAT_METHOD_LABELS[m]} (calculated from tape)`}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {kind.id === BODY_FAT_KIND && fatCalculated && (
                  <p className={styles.bodyWeightHint} aria-live="polite">
                    The app calculates this from {calculatedFrom(fatMethod, known)}. Record those here; no
                    percentage is saved.
                    {known && !changingFormula && (
                      <>
                        {' '}
                        It uses the {known} formula.{' '}
                        <button type="button" className={styles.bodyWeightButton} onClick={() => setChangingFormula(true)}>
                          Change formula
                        </button>
                      </>
                    )}
                    {formula === 'failed' && ' We couldn’t read your body-fat formula just now. Try again in a moment.'}
                  </p>
                )}
                {kind.id === BODY_FAT_KIND && fatMethod === SKINFOLD_METHOD && <AgeHint />}
                {kind.id === BODY_FAT_KIND && fatCalculated && (formula === null || changingFormula) && (
                  <FormulaPrompt
                    current={known}
                    onSaved={(chosen) => {
                      onFormulaSaved(chosen);
                      setChangingFormula(false);
                      setSaved(`Saved the body-fat formula: ${FORMULA_LABEL[chosen].toLowerCase()}.`);
                    }}
                  />
                )}
                {!(kind.id === BODY_FAT_KIND && fatCalculated) && sides.map((side) => {
                  const key = `${kind.id}|${side}`;
                  const raw = fields[key] ?? '';
                  const n = Number(raw);
                  return (
                    <span key={side} className={styles.measureInputs}>
                      <label className={styles.measureField}>
                        <span className={side === 'none' ? styles.srOnly : undefined}>
                          {side === 'none' ? fieldName(kind, side) : SIDE_LABEL[side]}
                        </span>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="any"
                          min="0"
                          className={styles.measureInput}
                          aria-label={`${fieldName(kind, side)} (${unit}${isFlat ? ', flat' : ''})`}
                          aria-invalid={error !== null && raw.trim() !== '' && !(n > 0)}
                          aria-describedby={error ? errorId : undefined}
                          value={raw}
                          onChange={(e) => {
                            lastField.current = e.target;
                            set(key, e.target.value);
                          }}
                        />
                        <span aria-hidden="true">{unit}</span>
                      </label>
                      {isFlat && (
                        <span className={styles.measureFlatNote} aria-live="polite">
                          {raw.trim() !== '' && n > 0 && `Flat ${n} ${unit} → saves ${flatToAround(kind.id, n)} ${unit} around`}
                        </span>
                      )}
                    </span>
                  );
                })}
                {kind.flatSpan && (
                  <span role="group" aria-label={`${kind.label}: around or flat`} className={styles.measureFormToggle}>
                    <button
                      type="button"
                      aria-pressed={!isFlat}
                      className={styles.bodyWeightButton}
                      onClick={() => toggle(setFlat, kind.id, false)}
                    >
                      Around
                    </button>
                    <button
                      type="button"
                      aria-pressed={isFlat}
                      className={styles.bodyWeightButton}
                      onClick={() => toggle(setFlat, kind.id, true)}
                    >
                      Flat
                    </button>
                  </span>
                )}
                {kind.limb && (
                  <button
                    type="button"
                    className={styles.bodyWeightButton}
                    aria-label={isSplit ? `${kind.label}: use one value` : `${kind.label}: add other side`}
                    onClick={() => toggle(setSplit, kind.id, !isSplit)}
                  >
                    {isSplit ? 'Use one value' : 'Add other side'}
                  </button>
                )}
              </div>
            );
          })}
        </fieldset>
      ))}
      {/* Save and what it said stay on screen while the form is, wherever in it the lifter is (#2938). */}
      <div ref={saveBar} className={styles.measureSaveBar}>
        {error && (
          <p id={errorId} role="alert" className={styles.bodyWeightError}>
            {error}
          </p>
        )}
        {/* Always in the page, so a screen reader announces each save's text as it changes. */}
        <p role="status" className={styles.bodyWeightHint}>
          {saved && (
            <>
              {saved} <a href={`#${LATEST_ID}`}>See your latest values</a>
            </>
          )}
        </p>
        <button type="submit" className={`${buttons.primary} ${styles.measureSubmit}`} disabled={busy}>
          {busy ? 'Saving…' : 'Save measurements'}
        </button>
      </div>
    </form>
  );
}

/**
 * Jackson-Pollock needs the lifter's age (#2276), set in Settings > Physique. Read when the method is
 * chosen; says where to set the age when none is, and nothing once one is. A failed read says so
 * and still links to the setting.
 */
function AgeHint() {
  const [age, setAge] = useState<number | null | 'unread' | 'failed'>('unread');
  useEffect(() => {
    let live = true;
    fetchPhysiqueSettings()
      .then((stored) => {
        if (live) setAge(stored.age);
      })
      .catch((e: unknown) => {
        // The age is health data: the context names the operation only.
        logClientError('fetchPhysiqueSettings', e);
        if (live) setAge('failed');
      });
    return () => {
      live = false;
    };
  }, []);
  // The live region is there, empty, before the read finishes, so a screen reader announces the
  // hint when it is filled in; one inserted already holding its text often isn't spoken.
  return (
    <div aria-live="polite">
      {age !== 'unread' && typeof age !== 'number' && (
        <p className={styles.bodyWeightHint}>
          {age === 'failed' ? 'We couldn’t read your age just now. ' : 'This method needs your age, which isn’t set. '}
          <Link href="/settings/physique">Set your age in Physique settings</Link>
        </p>
      )}
    </div>
  );
}

/**
 * The body-fat formula setting, asked for when a calculated method is first chosen (#2072), with
 * the proposal's label and note. Saving it is a write of its own, apart from the measurements.
 */
function FormulaPrompt({
  current,
  onSaved,
}: {
  /** The saved formula when the lifter is changing it, else null. */
  current: BodyFatFormula | null;
  onSaved: (formula: BodyFatFormula) => void;
}) {
  const [choice, setChoice] = useState<BodyFatFormula | null>(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = useId();
  const noteId = useId();

  async function save() {
    if (choice === null) {
      setError('Choose male or female to save.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveBodyFatFormula(choice);
      onSaved(choice);
    } catch (e) {
      // The formula is health data, so the log names the operation only.
      logClientError('saveBodyFatFormula', e);
      setError('Saving the formula failed. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className={styles.measureGroup} aria-describedby={noteId}>
      <legend>Body-fat formula: male / female</legend>
      <p id={noteId} className={styles.bodyWeightHint}>
        These formulas were developed on groups of men and women. For most people, pick your sex at birth. If hormone
        therapy has changed your body composition, neither is validated for you; pick the one that matches your results
        from other methods, or use another method.
      </p>
      <div className={styles.formulaChoices}>
        {BODY_FAT_FORMULAS.map((f) => (
          <label key={f} className={styles.measureToggle}>
            <input type="radio" name={name} value={f} checked={choice === f} onChange={() => setChoice(f)} />
            {FORMULA_LABEL[f]}
          </label>
        ))}
      </div>
      <button type="button" className={styles.bodyWeightButton} onClick={() => void save()} disabled={busy}>
        {busy ? 'Saving…' : 'Save formula'}
      </button>
      {error && (
        <p role="alert" className={styles.bodyWeightError}>
          {error}
        </p>
      )}
    </fieldset>
  );
}

function fieldName(kind: MeasurementKindDef, side: BodyMeasurementSide): string {
  return side === 'none' ? kind.label : `${kind.label}, ${SIDE_LABEL[side].toLowerCase()}`;
}

// padY leaves room under the lowest point for the 13 px date labels (#2863).
// padLeft holds a value with its unit, "100.5 cm" (#2864).
const CHART = { width: 600, height: 200, padLeft: 72, padX: 40, padY: 24 };
const DAY_MS = 86_400_000;
/**
 * The least the value axis spans, by the unit shown, so a small change looks small, as on the
 * weight chart (#2864): 2 in is about 5% of a 40 in chest, the share 10 lbs is of a 180 lb
 * lifter; 10 mm keeps a calliper's 1-2 mm noise small (#2965).
 */
const MIN_SPAN: Record<BodyMeasurementUnit, number> = { lbs: 10, kg: 5, in: 2, cm: 5, '%': 5, mm: 10 };
/** The least gap between the highest and lowest labels, so they don't overlap (#2864). */
const LABEL_GAP = 16;

/**
 * One kind over time, picked from the kinds the lifter has recorded, one line per side, each side
 * with its own line pattern and a legend in words.
 */
function MeasurementChart({
  measurements,
  kinds,
  lengthUnit,
  calculated,
  newestMethod,
  fatSources,
  pickerRef,
  onPicked,
  deleteControl,
  deleted,
  deleteError,
}: {
  measurements: BodyMeasurementResponse[];
  /** The kinds with a value, in catalog order; a limb's sides repeat its kind. */
  kinds: MeasurementKindDef[];
  lengthUnit: LengthUnit;
  /** The calculated body-fat methods the API has readings for (#2072). */
  calculated: readonly BodyFatMethod[];
  /** The method of the newest body-fat reading, calculated ones included, when the API has said. */
  newestMethod: BodyFatMethod | undefined;
  /** Changes when a value body fat is worked out from changes, to read a calculated series again. */
  fatSources: string;
  pickerRef: (el: HTMLSelectElement | null) => void;
  /** Another measurement or body-fat method was picked. */
  onPicked: () => void;
  /** A stored value's Delete (#2167), with the values that take focus, in order, once it is gone. */
  deleteControl: (row: StoredValue, neighbours: readonly StoredValue[]) => ReactNode;
  /** What the last Delete pressed here did, for the live region. */
  deleted: string | undefined;
  deleteError: ReactNode;
}) {
  // Body fat is offered once the API calculates it, even with no recorded reading (#2072).
  const fatKind = RECORDABLE_MEASUREMENT_KINDS.find((k) => k.id === BODY_FAT_KIND);
  const withFat = calculated.length > 0 && fatKind && !kinds.some((k) => k.id === BODY_FAT_KIND) ? [...kinds, fatKind] : kinds;
  const options = RECORDABLE_MEASUREMENT_KINDS.filter((k) => withFat.some((o) => o.id === k.id));
  const [picked, setPicked] = useState(options[0]?.id ?? '');
  // The chart's viewBox is as wide as it renders, so its labels aren't scaled down on a phone (#2863).
  const [chartRef, chartWidth] = useChartWidth(CHART.width);
  // The date whose values the line under the chart reads; the newest until one is picked (#2991).
  const { pickedDate, pick: setPickedDate, pickOnChart, readoutRef } = useChartPick();
  const kind = options.find((k) => k.id === picked) ?? options[0];
  // Body fat shows one method at a time (#2072): the recorded ones and the calculated ones the API
  // lists, starting on the newest reading's method.
  const recorded = recordedBodyFatMethods(measurements);
  const methods = BODY_FAT_METHODS.filter((m) => recorded.includes(m) || calculated.includes(m));
  // Without the API's answer, the newest recorded reading's; a tie on date goes by list order.
  const newestRecorded = measurements
    .filter((e) => e.kind === BODY_FAT_KIND)
    .map((e) => ({ date: e.date, method: bodyFatMethodOf(e) ?? 'not_recorded' }))
    .reduce<{ date: string; method: BodyFatMethod } | undefined>(
      (a, e) =>
        a === undefined ||
        e.date > a.date ||
        (e.date === a.date && BODY_FAT_METHODS.indexOf(e.method) < BODY_FAT_METHODS.indexOf(a.method))
          ? e
          : a,
      undefined,
    )?.method;
  const [pickedMethod, setPickedMethod] = useState<BodyFatMethod | null>(null);
  const method = [pickedMethod, newestMethod, newestRecorded, methods[0]].find(
    (m): m is BodyFatMethod => m != null && methods.includes(m),
  );
  const isFat = kind?.id === BODY_FAT_KIND;
  const fetchMethod = isFat && method !== undefined && isCalculatedBodyFatMethod(method) ? method : null;
  const [fetched, setFetched] = useState<{ method: BodyFatMethod; series: MeasurementSeries[] } | 'failed' | null>(null);
  useEffect(() => {
    if (fetchMethod === null) return;
    let live = true;
    // A new method starts at Loading; reading the same one again keeps its chart until the answer.
    setFetched((f) => (f !== null && f !== 'failed' && f.method === fetchMethod ? f : null));
    fetchBodyFatHistory(fetchMethod)
      .then((history) => {
        if (!live) return;
        const points = history.readings.map((p) => ({ date: p.date, value: p.percent }));
        setFetched({ method: fetchMethod, series: points.length === 0 ? [] : [{ side: 'none', points }] });
      })
      .catch((e: unknown) => {
        logClientError('fetchBodyFatHistory', e, { method: fetchMethod });
        if (live) setFetched('failed');
      });
    return () => {
      live = false;
    };
  }, [fetchMethod, fatSources]);
  if (!kind) return null;
  const unit = displayUnitFor(kind, lengthUnit);
  /** The chart's and its table's name: the kind, and for body fat its method. */
  const chartName = isFat && method !== undefined ? `${kind.label}, ${BODY_FAT_METHOD_LABELS[method]}` : kind.label;
  const methodPicker = isFat && methods.length > 1 && (
    <label className={styles.measureUnit}>
      Body-fat method{' '}
      <select
        className={styles.select}
        value={method}
        onChange={(e) => {
          setPickedMethod(e.target.value as BodyFatMethod);
          onPicked();
        }}
      >
        {methods.map((m) => (
          <option key={m} value={m}>
            {isCalculatedBodyFatMethod(m) ? `${BODY_FAT_METHOD_LABELS[m]} (calculated)` : BODY_FAT_METHOD_LABELS[m]}
          </option>
        ))}
      </select>
    </label>
  );
  const kindPicker = (
    <label className={styles.measureUnit}>
      Chart{' '}
      <select
        ref={pickerRef}
        id={CHART_ID}
        className={styles.select}
        value={kind.id}
        onChange={(e) => {
          setPicked(e.target.value);
          onPicked();
        }}
      >
        {options.map((k) => (
          <option key={k.id} value={k.id}>
            {k.label}
          </option>
        ))}
      </select>
    </label>
  );
  let series: MeasurementSeries[];
  if (fetchMethod !== null) {
    if (fetched === null || fetched === 'failed' || fetched.method !== fetchMethod || fetched.series.length === 0) {
      const message =
        fetched === 'failed'
          ? 'We couldn’t load this method’s readings just now. Try again in a moment.'
          : fetched === null || fetched.method !== fetchMethod
            ? 'Loading…'
            : 'No readings for this method yet.';
      return (
        <div className={styles.measureChart}>
          {kindPicker}
          {methodPicker}
          <p role="status" className={styles.bodyWeightHint}>
            {message}
          </p>
        </div>
      );
    }
    series = fetched.series;
  } else {
    series = measurementSeries(measurements, kind.id, unit, isFat ? method : undefined);
  }
  const all = series.flatMap((s) => s.points.map((p) => ({ day: Date.parse(`${p.date}T00:00:00Z`) / DAY_MS, value: p.value })));
  const days = all.map((p) => p.day);
  const values = all.map((p) => p.value);
  const [minDay, maxDay] = [Math.min(...days), Math.max(...days)];
  const [min, max] = [Math.min(...values), Math.max(...values)];
  const { height, padLeft, padX, padY } = CHART;
  const width = chartWidth;
  const x = (day: number) =>
    maxDay === minDay ? width / 2 : padLeft + ((day - minDay) / (maxDay - minDay)) * (width - padLeft - padX);
  // The axis spans at least MIN_SPAN for the unit, centred on the readings (#2965).
  const span = Math.max(max - min, MIN_SPAN[unit]);
  const top = (max + min) / 2 + span / 2;
  const y = (v: number) => padY + ((top - v) / span) * (height - 2 * padY);
  // The highest and lowest labels sit level with their points, held LABEL_GAP apart (#2965).
  const middle = (y(max) + y(min)) / 2;
  const [highY, lowY] = [Math.min(y(max), middle - LABEL_GAP / 2), Math.max(y(min), middle + LABEL_GAP / 2)];
  const dates = [...new Set(series.flatMap((s) => s.points.map((p) => p.date)))].sort();
  // The stored values in the table's order, each date's sides together. A calculated one isn't stored.
  const stored: StoredValue[] =
    fetchMethod !== null
      ? []
      : [...dates].reverse().flatMap((date) =>
          series
            .filter((s) => s.points.some((p) => p.date === date))
            .map((s) => ({ date, kind, side: s.side, ...(isFat && method !== undefined && { method }) })),
        );
  const firstDate = dates[0];
  const lastDate = dates[dates.length - 1];
  const sideNames = series.map((s) => (s.side === 'none' ? 'one value' : SIDE_LABEL[s.side].toLowerCase()));
  // Name the lines only when some are a side: "one value" alone read as one reading (#2862).
  const sideClause = series.some((s) => s.side !== 'none') ? `${sideNames.join(' and ')}, ` : '';
  // Every reading at one value: a flat line, labelled once beside it, as the weight chart (#2862).
  const flat = max === min;
  const range = flat ? `steady at ${min}` : `between ${min} and ${max}`;
  const label = `${isFat ? `${chartName},` : chartName} over time, ${sideClause}${range} ${unit}`;
  // Readings on one date are dots in an empty strip, and the table below lists them (#2862).
  const charted = dates.length > 1;
  const dayOf = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
  const xs = dates.map((d) => x(dayOf(d)));
  const pickedAt = pickedIndex(dates, pickedDate);
  const pick = dates[pickedAt];
  // Each side's value on the picked date, its side named when there are sides (#2991).
  const pickValues = series.flatMap((s) => {
    const point = s.points.find((p) => p.date === pick);
    return point ? [{ side: s.side, value: point.value }] : [];
  });
  const readout = `${pick}: ${pickValues
    .map((v) => (v.side === 'none' ? `${v.value} ${unit}` : `${SIDE_LABEL[v.side]} ${v.value} ${unit}`))
    .join(', ')}`;

  return (
    <div className={styles.measureChart}>
      {kindPicker}
      {methodPicker}
      {charted ? (
        <svg
          ref={chartRef}
          className={styles.bodyWeightChart}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={label}
          onClick={(e) => pickOnChart(dates[pickFromClick(e, width, xs)])}
        >
          {flat ? (
            <text x={4} y={height / 2} dominantBaseline="middle" className={styles.chartLabel}>
              {min} {unit}
            </text>
          ) : (
            <>
              <text x={4} y={highY} dominantBaseline="middle" className={styles.chartLabel}>
                {max} {unit}
              </text>
              <text x={4} y={lowY} dominantBaseline="middle" className={styles.chartLabel}>
                {min} {unit}
              </text>
            </>
          )}
          <text x={padLeft} y={height - 2} className={styles.chartLabel}>
            {firstDate}
          </text>
          <text x={width - padX} y={height - 2} textAnchor="end" className={styles.chartLabel}>
            {lastDate}
          </text>
          {pick && <ChartGuide x={x(dayOf(pick))} height={height} />}
          {series.map((s) => (
            <g key={s.side} data-side={s.side}>
              <polyline
                points={s.points.map((p) => `${x(Date.parse(`${p.date}T00:00:00Z`) / DAY_MS)},${y(p.value)}`).join(' ')}
                className={SIDE_LINE[s.side].className}
              />
              {s.points.map((p) => (
                <SidePoint key={p.date} side={s.side} cx={x(Date.parse(`${p.date}T00:00:00Z`) / DAY_MS)} cy={y(p.value)} />
              ))}
            </g>
          ))}
          {pick &&
            pickValues.map((v) => (
              <PickedRing key={v.side} cx={x(dayOf(pick))} cy={y(v.value)} square={v.side === 'right'} />
            ))}
        </svg>
      ) : (
        <p className={styles.bodyWeightHint}>The chart starts once readings are on two dates.</p>
      )}
      {/* Each side's line drawn small beside its name, so it is matched by sight, not from words (#2939). */}
      {charted && series.some((s) => s.side !== 'none') && (
        <ul className={styles.lineLegend} aria-label="Lines">
          {series.map((s) => (
            <li key={s.side}>
              <svg aria-hidden="true" className={styles.lineSample} viewBox="0 0 32 12">
                <polyline points="2,6 30,6" className={SIDE_LINE[s.side].className} />
                <SidePoint side={s.side} cx={16} cy={6} />
              </svg>
              {s.side === 'none' ? 'One value' : SIDE_LABEL[s.side]}
              <span className={styles.srOnly}>, {SIDE_LINE[s.side].legend}</span>
            </li>
          ))}
        </ul>
      )}
      {charted && pick && <ChartReadout boxRef={readoutRef} dates={dates} picked={pickedAt} onPick={setPickedDate} text={readout} />}
      <p role="status" className={styles.doneLine}>
        {deleted}
      </p>
      {deleteError}
      <div className={styles.tableWrapper}>
        <table className={`${styles.table} ${styles.byDateTable}`} aria-label={`${chartName} by date, newest first`}>
          <thead>
            <tr>
              <th scope="col">Date</th>
              {series.map((s) => (
                <th key={s.side} scope="col">
                  {s.side === 'none' ? kind.label : SIDE_LABEL[s.side]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...dates].reverse().map((date) => (
              <tr key={date}>
                <td className={styles.oneLine}>{date}</td>
                {series.map((s) => {
                  const point = s.points.find((p) => p.date === date);
                  const at = stored.findIndex((v) => v.date === date && v.side === s.side);
                  const value = stored[at];
                  return (
                    <td key={s.side}>
                      <span className={styles.measureValue}>
                        {/* A set width, so each row's Delete starts in the same place (#2966). */}
                        <span className={styles.byDateValue}>{point ? `${point.value} ${unit}` : '—'}</span>
                        {value && deleteControl(value, [stored[at + 1], stored[at - 1]].filter((v) => v !== undefined))}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
