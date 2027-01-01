import type { ReactNode } from 'react';
import { Pressable } from 'react-native';
import Svg, { Line, Text as SvgText } from 'react-native-svg';

import { useTheme } from '../../theme';

/** Every History chart's height. */
export const CHART_HEIGHT = 200;
/** Until a chart is measured; the first layout replaces it. */
export const CHART_START_WIDTH = 320;

/**
 * The frame both History charts draw their lines in (#3361), laid out from `timeChart` or
 * `seriesChart`: the value labels on the left (one when the line is flat, #2848), the first and last
 * dates under it, and the dashed guide at the date picked. It is drawn at its measured width, so its
 * labels keep their size on a phone (#2863), and a tap reports where it landed so the chart can pick
 * the nearest date. Screen readers get `label` in place of the drawing.
 */
export function TimeChartFrame({
  testID,
  label,
  width,
  onWidth,
  onPressX,
  padLeft,
  padX,
  unit,
  axis,
  guideX,
  children,
}: {
  testID: string;
  label: string;
  width: number;
  onWidth: (width: number) => void;
  onPressX: (x: number) => void;
  padLeft: number;
  padX: number;
  unit: string;
  axis: { min: number; max: number; flat: boolean; highY: number; lowY: number; first: string; last: string };
  /** Where the guide line goes, at the date the readout shows; none when there is no date. */
  guideX: number | undefined;
  /** The lines and marks, drawn over the frame. */
  children: ReactNode;
}) {
  const { theme } = useTheme();
  const labelProps = { fontSize: 13, fill: theme.colorText };
  const { min, max, flat, highY, lowY, first, last } = axis;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="image"
      accessibilityLabel={label}
      onLayout={(e) => onWidth(Math.round(e.nativeEvent.layout.width))}
      onPress={(e) => onPressX(e.nativeEvent.locationX)}
    >
      <Svg width={width} height={CHART_HEIGHT} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {flat ? (
          <SvgText x={4} y={CHART_HEIGHT / 2} alignmentBaseline="middle" {...labelProps}>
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
        <SvgText x={padLeft} y={CHART_HEIGHT - 2} {...labelProps}>
          {first}
        </SvgText>
        <SvgText x={width - padX} y={CHART_HEIGHT - 2} textAnchor="end" {...labelProps}>
          {last}
        </SvgText>
        {guideX !== undefined ? (
          <Line x1={guideX} x2={guideX} y1={4} y2={CHART_HEIGHT - 18} stroke={theme.colorTextMuted} strokeDasharray="4 4" />
        ) : null}
        {children}
      </Svg>
    </Pressable>
  );
}
