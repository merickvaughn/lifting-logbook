import { displayWeight } from '@lifting-logbook/core';
import type { BodyWeightResponse, WeightUnit } from '@lifting-logbook/types';
import { MIN_WEIGHT_SPAN, nearestIndex, pickedIndex, timeChart, weightChartLabel } from '@lifting-logbook/view-models/measurements';
import { memo, useState } from 'react';
import { View } from 'react-native';
import { Circle, Polyline, Rect } from 'react-native-svg';

import { useTheme } from '../../theme';
import { ChartReadout } from './ChartReadout';
import { CHART_HEIGHT, CHART_START_WIDTH, TimeChartFrame } from './TimeChartFrame';

// padLeft holds a weight with its unit, "1000.5 lbs" (#2864). padY is the web's body-weight chart's
// (BodyWeightTab.tsx), so the two draw the same line; the measurement chart keeps the web's 24 for its
// own (#3361).
const BOX = { height: CHART_HEIGHT, padLeft: 72, padX: 48, padY: 20 };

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
  const [width, setWidth] = useState(CHART_START_WIDTH);
  const [pickedDate, setPickedDate] = useState<string | undefined>(undefined);
  const points = entries.map((e) => ({ date: e.date, value: displayWeight(e.weight, e.unit, unit) }));
  const { xs, ys, min, max, flat, highY, lowY, first, last } = timeChart(points, { ...BOX, width }, MIN_WEIGHT_SPAN[unit]);
  const dates = points.map((p) => p.date);
  const picked = pickedIndex(dates, pickedDate);
  const pick = points[picked];
  const label = weightChartLabel(points, { min, max, flat, first, last }, unit);

  return (
    <View style={{ gap: 8 }}>
      <TimeChartFrame
        testID="weight-chart"
        label={label}
        width={width}
        onWidth={setWidth}
        onPressX={(x) => setPickedDate(dates[nearestIndex(xs, x)])}
        padLeft={BOX.padLeft}
        padX={BOX.padX}
        unit={unit}
        axis={{ min, max, flat, highY, lowY, first, last }}
        guideX={pick ? xs[picked] : undefined}
      >
        <Polyline points={xs.map((x, i) => `${x},${ys[i]}`).join(' ')} fill="none" stroke={theme.colorAccent} strokeWidth={2} />
        {xs.map((x, i) => (
          <Circle key={dates[i]} cx={x} cy={ys[i]} r={3} fill={theme.colorAccent} />
        ))}
        {pick ? (
          <Rect x={(xs[picked] ?? 0) - 7} y={(ys[picked] ?? 0) - 7} width={14} height={14} rx={7} fill="none" stroke={theme.colorText} strokeWidth={2} />
        ) : null}
      </TimeChartFrame>
      {pick ? (
        <ChartReadout
          text={`${pick.date}: ${pick.value} ${unit}`}
          picked={picked}
          count={dates.length}
          noun="weigh-in"
          testID="weight-readout"
          onPick={(i) => setPickedDate(dates[i])}
        />
      ) : null}
    </View>
  );
});
