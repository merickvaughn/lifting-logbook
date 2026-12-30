import type { TimerPhaseKind } from '@lifting-logbook/core';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { useTheme, type Theme } from '../../theme';

/**
 * Each phase's ring colour, one entry per `TimerPhaseKind`, from the same tokens as the web dial
 * (`apps/web/components/timer/TimerDial.module.css`): a kind added without one is a compile error.
 */
function phaseColor(theme: Theme, kind: TimerPhaseKind): string {
  const colors = {
    set: theme.colorAccentMark,
    rest: theme.colorRest,
    prep: theme.colorPrep,
    activation: theme.colorActivation,
    liftChange: theme.colorLiftChange,
  } satisfies Record<TimerPhaseKind, string>;
  return colors[kind];
}

interface Props {
  /** Outer diameter. The ring is inset by `stroke`. */
  size: number;
  stroke: number;
  /** Fill, 0 to 1. */
  progress: number;
  kind: TimerPhaseKind | null;
  /** A phase run over paints the ring in the error colour, as on the web. */
  overrun: boolean;
  children: ReactNode;
}

/** The timer's ring, filling as the phase runs, with the phase and time inside (#3110). */
export function TimerDial({ size, stroke, progress, kind, overrun, children }: Props) {
  const { theme } = useTheme();
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const fill = Math.min(1, Math.max(0, progress));
  const color = overrun ? theme.colorErrorText : phaseColor(theme, kind ?? 'set');
  return (
    <View style={{ width: size, height: size }}>
      {/* The ring is decoration: the time and phase inside say the same in words. */}
      <Svg width={size} height={size} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Circle cx={size / 2} cy={size / 2} r={radius} stroke={theme.colorSurfaceAlt} strokeWidth={stroke} fill="none" />
        <Circle
          testID="timer-dial-progress"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={color}
          strokeWidth={stroke}
          fill="none"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={circumference * (1 - fill)}
          strokeLinecap="round"
          // Starts at 12 o'clock and fills clockwise.
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <View style={[StyleSheet.absoluteFill, styles.inner]}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  inner: { alignItems: 'center', justifyContent: 'center', padding: 24 },
});
