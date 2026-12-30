import { displayWeight } from '@lifting-logbook/core';
import type { BodyWeightResponse, WeightUnit } from '@lifting-logbook/types';
import { MIN_WEIGHT_SPAN, nearestIndex, pickedIndex, timeChart } from '@lifting-logbook/view-models/measurements';
import { memo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { Circle, Line, Polyline, Rect, Text as SvgText } from 'react-native-svg';

import { useTheme } from '../../theme';
import { Button } from '../Button';

const HEIGHT = 200;
// padLeft holds a weight with its unit, "1000.5 lbs" (#2864).
const BOX = { height: HEIGHT, padLeft: 72, padX: 48, padY: 20 };
/** Until the chart is measured; the first layout replaces it. */
const START_WIDTH = 320;

/**
 * Body weight over time (#3284), drawn as the web's chart is, from the same layout: the axis spans
 * at least 10 lbs or 5 kg (#2864), the labels carry the unit and the first and last dates, and a
 * flat line is labelled once (#2848). It is drawn at its measured width, so its labels keep their
 * size on a phone (#2863). The line under it reads one weigh-in, the newest until another is picked
 * by a tap on the chart or by Earlier and Later (#2991).
 */
export const WeightChart = memo(function WeightChart({
  entries,
  unit,
}: {
  /** Oldest first, at least two. */
  entries: readonly BodyWeightResponse[];
  unit: WeightUnit;
}) {
  const { theme } = useTheme();
  const [width, setWidth] = useState(START_WIDTH);
  const [pickedDate, setPickedDate] = useState<string | undefined>(undefined);
  const points = entries.map((e) => ({ date: e.date, value: displayWeight(e.weight, e.unit, unit) }));
  const { xs, ys, min, max, flat, highY, lowY, first, last } = timeChart(points, { ...BOX, width }, MIN_WEIGHT_SPAN[unit]);
  const dates = points.map((p) => p.date);
  const picked = pickedIndex(dates, pickedDate);
  const pick = points[picked];
  const label = flat
    ? `Body weight from ${first} to ${last}, steady at ${min} ${unit}`
    : `Body weight from ${first} to ${last}, between ${min} and ${max} ${unit}`;
  const labelProps = { fontSize: 13, fill: theme.colorText };

  return (
    <View style={{ gap: 8 }}>
      <Pressable
        testID="weight-chart"
        accessibilityRole="image"
        accessibilityLabel={label}
        onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
        onPress={(e) => setPickedDate(dates[nearestIndex(xs, e.nativeEvent.locationX)])}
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
          {pick ? (
            <Line x1={xs[picked]} x2={xs[picked]} y1={4} y2={HEIGHT - 18} stroke={theme.colorTextMuted} strokeDasharray="4 4" />
          ) : null}
          <Polyline points={xs.map((x, i) => `${x},${ys[i]}`).join(' ')} fill="none" stroke={theme.colorAccent} strokeWidth={2} />
          {xs.map((x, i) => (
            <Circle key={dates[i]} cx={x} cy={ys[i]} r={3} fill={theme.colorAccent} />
          ))}
          {pick ? (
            <Rect x={(xs[picked] ?? 0) - 7} y={(ys[picked] ?? 0) - 7} width={14} height={14} rx={7} fill="none" stroke={theme.colorText} strokeWidth={2} />
          ) : null}
        </Svg>
      </Pressable>
      {pick ? (
        <>
          <View accessibilityLiveRegion="polite">
            <Text style={{ fontSize: 16, color: theme.colorText }}>{`${pick.date}: ${pick.value} ${unit}`}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button
                label="Earlier"
                variant="secondary"
                accessibilityLabel="Earlier weigh-in"
                disabled={picked === 0}
                onPress={() => setPickedDate(dates[picked - 1])}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                label="Later"
                variant="secondary"
                accessibilityLabel="Later weigh-in"
                disabled={picked === dates.length - 1}
                onPress={() => setPickedDate(dates[picked + 1])}
              />
            </View>
          </View>
        </>
      ) : null}
    </View>
  );
});
