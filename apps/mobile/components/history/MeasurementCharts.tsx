import { BODY_FAT_KIND, isCalculatedBodyFatMethod, type MeasurementKindDef } from '@lifting-logbook/core';
import type { BodyFatMethod, BodyMeasurementResponse, BodyMeasurementSide, BodyMeasurementUnit, LengthUnit } from '@lifting-logbook/types';
import {
  bodyFatMethodOf,
  bodyFatSourcesKey,
  bodyWeightError,
  chartBodyFatMethodLabel,
  chartBodyFatMethods,
  chartMeasurementKinds,
  displayUnitFor,
  MEASUREMENT_SIDE_LABELS,
  measurementChartLabel,
  measurementReadout,
  measurementRowName,
  measurementSeries,
  MIN_MEASUREMENT_SPAN,
  nearestIndex,
  pickedIndex,
  seriesChart,
  shownBodyFatMethod,
  type MeasurementSeries,
} from '@lifting-logbook/view-models/measurements';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import Svg, { Circle, Line, Polyline, Rect, Text as SvgText } from 'react-native-svg';

import { useApiClient } from '../../api';
import type { BodyMeasurementsState } from '../../lib/useBodyMeasurements';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { ChoiceSheet } from '../ChoiceSheet';
import { LoadState } from '../LoadState';
import { ChartReadout } from './ChartReadout';

const HEIGHT = 200;
// padLeft holds a value with its unit, "100.5 cm" (#2864); padY leaves room for the date labels (#2863).
const BOX = { height: HEIGHT, padLeft: 72, padX: 48, padY: 24 };
/** Until the chart is measured; the first layout replaces it. */
const START_WIDTH = 320;

/** Each side's line, told apart by its pattern and its points' shape, as on the web (#2939). */
const SIDE_DASH: Record<BodyMeasurementSide, string | undefined> = { none: undefined, left: '2 4', right: '8 4' };
const SIDE_LEGEND: Record<BodyMeasurementSide, string> = {
  none: 'solid line, round points',
  left: 'dotted line, round points',
  right: 'dashed line, hollow square points',
};

/**
 * History → Measurements' body measurements on the phone (#3353), as the web's chart: one
 * measurement at a time, picked from those recorded, one line per side with a legend, body fat one
 * method at a time, a calculated method's readings read from the API. The line under the chart
 * reads one date, the newest until a tap or Earlier and Later picks another, and the values by date
 * follow, each recorded value with a Delete that asks first, as on the web (#3367); a calculated
 * method's readings have none. Recording is on Physique, which the section names and opens (#3367).
 */
export function MeasurementCharts({
  state,
  lengthUnit,
  onRetry,
  onDeleted,
  headingRef,
}: {
  state: BodyMeasurementsState;
  lengthUnit: LengthUnit;
  onRetry: () => void;
  /** Called once the API has deleted a value. */
  onDeleted: (entry: BodyMeasurementResponse) => void;
  /** The heading, for a screen reader's focus after a jump to this section. */
  headingRef?: RefObject<Text | null>;
}) {
  const { theme } = useTheme();
  const client = useApiClient();
  const [busy, setBusy] = useState(false);
  /** What the last Delete did, or why it failed; here, so it stays when a kind's last value goes. */
  const [note, setNote] = useState<{ text: string; failed: boolean } | null>(null);
  const remove = useCallback<RemoveValue>(
    (entry, name, shown) => {
      Alert.alert(`Delete ${name}?`, `${shown}. This can’t be undone.`, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            setBusy(true);
            setNote(null);
            const method = bodyFatMethodOf(entry);
            client.deleteMeasurement(entry.date, entry.kind, entry.side, ...(method ? [method] : [])).then(
              () => {
                setBusy(false);
                onDeleted(entry);
                setNote({ text: `Deleted ${name}.`, failed: false });
              },
              (err: unknown) => {
                setBusy(false);
                console.warn('[history] deleteMeasurement failed', { date: entry.date, kind: entry.kind, side: entry.side, method }, err);
                setNote({ text: bodyWeightError(err, 'Deleting the measurement failed. Try again in a moment.'), failed: true });
              },
            );
          },
        },
      ]);
    },
    [client, onDeleted],
  );
  const heading = (
    <Text ref={headingRef} accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: theme.colorTextHeading }}>
      Body measurements
    </Text>
  );
  if (state.status !== 'loaded') {
    return (
      <View style={{ gap: 12, marginTop: 12 }}>
        {heading}
        <LoadState
          status={state.status}
          loadingLabel="Loading your body measurements"
          errorMessage="Your body measurements couldn’t be loaded. Check your connection and try again."
          onRetry={onRetry}
        />
      </View>
    );
  }
  const kinds = chartMeasurementKinds(state.entries, state.calculated);
  return (
    <View testID="measurement-chart-section" style={{ gap: 12, marginTop: 12 }}>
      {heading}
      {state.failed ? (
        <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorWarnText }}>
          Couldn’t refresh your body measurements, so this is what was loaded before. Pull down to try again.
        </Text>
      ) : null}
      <View accessibilityLiveRegion="polite">
        {note ? <Text style={{ fontSize: 14, color: note.failed ? theme.colorErrorText : theme.colorText }}>{note.text}</Text> : null}
      </View>
      {kinds.length === 0 ? (
        <Text style={{ fontSize: 16, color: theme.colorText }}>No body measurements yet. Record them on Physique.</Text>
      ) : (
        <>
          <MeasurementChart
            options={kinds}
            entries={state.entries}
            calculated={state.calculated}
            newestMethod={state.newestMethod}
            lengthUnit={lengthUnit}
            busy={busy}
            onDelete={remove}
          />
          <Text style={{ fontSize: 16, color: theme.colorText }}>Record new measurements on Physique.</Text>
        </>
      )}
      <Button label="Open Physique" variant="secondary" onPress={() => router.navigate({ pathname: '/physique', params: { record: '1' } })} />
    </View>
  );
}

/** Asks to delete one stored value, named with its date, and shown as `shown` (its value and unit). */
type RemoveValue = (entry: BodyMeasurementResponse, name: string, shown: string) => void;

/** A calculated method's readings as the API gave them, or why there are none to show. */
type Fetched = { method: BodyFatMethod; series: MeasurementSeries[] } | 'failed' | null;

function MeasurementChart({
  options,
  entries,
  calculated,
  newestMethod,
  lengthUnit,
  busy,
  onDelete,
}: {
  options: readonly MeasurementKindDef[];
  entries: BodyMeasurementResponse[];
  calculated: readonly BodyFatMethod[];
  newestMethod: BodyFatMethod | undefined;
  lengthUnit: LengthUnit;
  busy: boolean;
  onDelete: RemoveValue;
}) {
  const { theme } = useTheme();
  const client = useApiClient();
  const [picked, setPicked] = useState(options[0]?.id ?? '');
  const kind = options.find((k) => k.id === picked) ?? options[0];
  const methods = useMemo(() => chartBodyFatMethods(entries, calculated), [entries, calculated]);
  const [pickedMethod, setPickedMethod] = useState<BodyFatMethod | null>(null);
  const method = shownBodyFatMethod(methods, pickedMethod, newestMethod, entries);
  const isFat = kind?.id === BODY_FAT_KIND;
  const fetchMethod = isFat && method !== undefined && isCalculatedBodyFatMethod(method) ? method : null;
  const fatSources = useMemo(() => bodyFatSourcesKey(entries), [entries]);
  const [fetched, setFetched] = useState<Fetched>(null);
  useEffect(() => {
    if (fetchMethod === null) return;
    let live = true;
    // A new method starts at Loading; reading the same one again keeps its chart until the answer.
    setFetched((f) => (f !== null && f !== 'failed' && f.method === fetchMethod ? f : null));
    client.fetchBodyFatHistory(fetchMethod).then(
      (history) => {
        if (!live) return;
        const points = history.readings.map((p) => ({ date: p.date, value: p.percent }));
        setFetched({ method: fetchMethod, series: points.length === 0 ? [] : [{ side: 'none', points }] });
      },
      (err: unknown) => {
        console.warn('[history] fetchBodyFatHistory (one method’s readings) failed', { method: fetchMethod }, err);
        if (live) setFetched('failed');
      },
    );
    return () => {
      live = false;
    };
    // A calculated reading changes only when a reading it is worked out from does, as on the web.
  }, [client, fetchMethod, fatSources]);
  if (!kind) return null;

  const unit = displayUnitFor(kind, lengthUnit);
  const pickers = (
    <>
      <ChoiceSheet
        label="Chart"
        options={options.map((k) => ({ value: k.id, label: k.label }))}
        value={kind.id}
        onChange={setPicked}
      />
      {isFat && methods.length > 1 && method !== undefined ? (
        <ChoiceSheet
          label="Body-fat method"
          options={methods.map((m) => ({ value: m, label: chartBodyFatMethodLabel(m) }))}
          value={method}
          onChange={(m) => setPickedMethod(m as BodyFatMethod)}
        />
      ) : null}
    </>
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
        <View style={{ gap: 12 }}>
          {pickers}
          <View accessibilityLiveRegion="polite">
            <Text style={{ fontSize: 14, color: theme.colorText }}>{message}</Text>
          </View>
        </View>
      );
    }
    series = fetched.series;
  } else {
    series = measurementSeries(entries, kind.id, unit, isFat ? method : undefined);
  }

  return (
    <View style={{ gap: 12 }}>
      {pickers}
      <SeriesPlot
        // A new measurement, or for body fat a new method, starts its readout at its newest date.
        key={isFat ? `${kind.id}|${method ?? ''}` : kind.id}
        series={series}
        unit={unit}
        kind={kind}
        method={isFat ? method : undefined}
      />
      <ByDate
        series={series}
        unit={unit}
        // A calculated method's readings are worked out, not stored, so they have no Delete.
        stored={fetchMethod === null ? { entries, kind, method: isFat ? method : undefined } : null}
        busy={busy}
        onDelete={onDelete}
      />
    </View>
  );
}

/** The chart, its legend and its readout; readings on one date only get a line saying so (#2862). */
function SeriesPlot({
  series,
  unit,
  kind,
  method,
}: {
  series: MeasurementSeries[];
  unit: BodyMeasurementUnit;
  kind: MeasurementKindDef;
  method: BodyFatMethod | undefined;
}) {
  const { theme } = useTheme();
  const [width, setWidth] = useState(START_WIDTH);
  const [pickedDate, setPickedDate] = useState<string | undefined>(undefined);
  const chart = seriesChart(series, { ...BOX, width }, MIN_MEASUREMENT_SPAN[unit]);
  const { dates, dateXs, lines, min, max, flat, highY, lowY, first, last } = chart;
  if (dates.length < 2) {
    return <Text style={{ fontSize: 14, color: theme.colorText }}>The chart starts once readings are on two dates.</Text>;
  }
  const picked = pickedIndex(dates, pickedDate);
  const pick = dates[picked] ?? '';
  const labelProps = { fontSize: 13, fill: theme.colorText };
  const sided = series.some((s) => s.side !== 'none');

  return (
    <View style={{ gap: 8 }}>
      <Pressable
        testID="measurement-chart"
        accessibilityRole="image"
        accessibilityLabel={measurementChartLabel(kind, method, series, chart, unit)}
        onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
        onPress={(e) => setPickedDate(dates[nearestIndex(dateXs, e.nativeEvent.locationX)])}
      >
        <Svg width={width} height={HEIGHT} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {flat ? (
            <SvgText x={4} y={HEIGHT / 2} alignmentBaseline="middle" {...labelProps}>
              {`${min} ${unit}`}
            </SvgText>
          ) : (
            <>
              <SvgText x={4} y={highY} alignmentBaseline="middle" {...labelProps}>
                {`${max} ${unit}`}
              </SvgText>
              <SvgText x={4} y={lowY} alignmentBaseline="middle" {...labelProps}>
                {`${min} ${unit}`}
              </SvgText>
            </>
          )}
          <SvgText x={BOX.padLeft} y={HEIGHT - 2} {...labelProps}>
            {first}
          </SvgText>
          <SvgText x={width - BOX.padX} y={HEIGHT - 2} textAnchor="end" {...labelProps}>
            {last}
          </SvgText>
          <Line x1={dateXs[picked]} x2={dateXs[picked]} y1={4} y2={HEIGHT - 18} stroke={theme.colorTextMuted} strokeDasharray="4 4" />
          {lines.map((l) => (
            <SideLine key={l.side} side={l.side} points={l.points} color={theme.colorAccent} />
          ))}
          {lines.flatMap((l) =>
            l.points
              .filter((p) => p.date === pick)
              .map((p) => (
                <Rect
                  key={`picked-${l.side}`}
                  x={p.x - 7}
                  y={p.y - 7}
                  width={14}
                  height={14}
                  rx={l.side === 'right' ? 0 : 7}
                  fill="none"
                  stroke={theme.colorText}
                  strokeWidth={2}
                />
              )),
          )}
        </Svg>
      </Pressable>
      {sided ? (
        <View accessibilityLabel="Lines" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
          {series.map((s) => (
            <View
              key={s.side}
              accessible
              accessibilityLabel={`${s.side === 'none' ? 'One value' : MEASUREMENT_SIDE_LABELS[s.side]}, ${SIDE_LEGEND[s.side]}`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
            >
              <Svg width={32} height={12}>
                <SideLine side={s.side} points={[{ x: 2, y: 6 }, { x: 30, y: 6 }]} color={theme.colorAccent} noPoints />
                <SidePoint side={s.side} x={16} y={6} color={theme.colorAccent} />
              </Svg>
              <Text style={{ fontSize: 14, color: theme.colorText }}>{s.side === 'none' ? 'One value' : MEASUREMENT_SIDE_LABELS[s.side]}</Text>
            </View>
          ))}
        </View>
      ) : null}
      <ChartReadout
        text={measurementReadout(series, pick, unit)}
        picked={picked}
        count={dates.length}
        noun="date"
        testID="measurement-readout"
        onPick={(i) => setPickedDate(dates[i])}
      />
    </View>
  );
}

function SideLine({
  side,
  points,
  color,
  noPoints = false,
}: {
  side: BodyMeasurementSide;
  points: readonly { x: number; y: number }[];
  color: string;
  noPoints?: boolean;
}) {
  return (
    <>
      <Polyline
        points={points.map((p) => `${p.x},${p.y}`).join(' ')}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeDasharray={SIDE_DASH[side]}
      />
      {noPoints ? null : points.map((p, i) => <SidePoint key={i} side={side} x={p.x} y={p.y} color={color} />)}
    </>
  );
}

/** A reading's point: a hollow square on the right side's line, so a round left point at the same value shows inside it (#2939). */
function SidePoint({ side, x, y, color }: { side: BodyMeasurementSide; x: number; y: number; color: string }) {
  return side === 'right' ? (
    <Rect x={x - 4.5} y={y - 4.5} width={9} height={9} fill="none" stroke={color} strokeWidth={1.5} />
  ) : (
    <Circle cx={x} cy={y} r={3} fill={color} />
  );
}

const SIDE_ORDER: readonly BodyMeasurementSide[] = ['none', 'left', 'right'];

/**
 * The measurement's values by date, newest first, each side named, so one date's readings still
 * show (#2862). With `stored`, each recorded value on a date has its own Delete (#3367), named by
 * side when the date has sides, as the web's table does.
 */
function ByDate({
  series,
  unit,
  stored,
  busy,
  onDelete,
}: {
  series: MeasurementSeries[];
  unit: BodyMeasurementUnit;
  stored: { entries: readonly BodyMeasurementResponse[]; kind: MeasurementKindDef; method: BodyFatMethod | undefined } | null;
  busy: boolean;
  onDelete: RemoveValue;
}) {
  const { theme } = useTheme();
  const dates = [...new Set(series.flatMap((s) => s.points.map((p) => p.date)))].sort().reverse();
  const valuesOn = (date: string) =>
    stored === null
      ? []
      : stored.entries
          .filter((e) => e.kind === stored.kind.id && e.date === date && (stored.method === undefined || bodyFatMethodOf(e) === stored.method))
          .sort((a, b) => SIDE_ORDER.indexOf(a.side) - SIDE_ORDER.indexOf(b.side));
  return (
    <View style={{ gap: 4 }}>
      <Text accessibilityRole="header" style={{ fontSize: 16, fontWeight: '600', color: theme.colorTextHeading }}>
        By date, newest first
      </Text>
      {dates.map((date) => (
        <View key={date} style={{ gap: 8, marginBottom: 8 }}>
          <Text testID={`measurement-${date}`} style={{ fontSize: 16, color: theme.colorText }}>
            {measurementReadout(series, date, unit)}
          </Text>
          {stored === null ? null : (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {valuesOn(date).map((entry) => {
                const name = `${measurementRowName({ kind: stored.kind, side: entry.side, method: stored.method })} of ${date}`;
                const point = series.find((s) => s.side === entry.side)?.points.find((p) => p.date === date);
                return (
                  <View key={entry.side} style={{ flex: 1 }}>
                    <Button
                      label={entry.side === 'none' ? 'Delete' : `Delete ${MEASUREMENT_SIDE_LABELS[entry.side].toLowerCase()}`}
                      variant="secondary"
                      disabled={busy}
                      accessibilityLabel={`Delete ${name}`}
                      onPress={() => onDelete(entry, name, point ? `${point.value} ${unit}` : `${entry.value} ${entry.unit}`)}
                    />
                  </View>
                );
              })}
            </View>
          )}
        </View>
      ))}
    </View>
  );
}
