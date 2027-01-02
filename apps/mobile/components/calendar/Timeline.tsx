import { rangeLabel } from '@lifting-logbook/core';
import type { BodyWeightResponse, FocusBlockResponse, PhaseSetting, PhaseStretchResponse, WeightUnit } from '@lifting-logbook/types';
import {
  barPlacement,
  monthTicks,
  stretchSpan,
  todayOffset,
  weightLine,
  type CalendarWindow,
  type DatedPhase,
  type FocusLane,
} from '@lifting-logbook/view-models/calendar';
import { runLabel } from '@lifting-logbook/view-models/focus';
import { PHASE_SETTING_LABELS, stretchLabel } from '@lifting-logbook/view-models/phases';
import type { ReactNode } from 'react';
import { Pressable, Text, View, type DimensionValue, type ViewStyle } from 'react-native';
import Svg, { Polyline } from 'react-native-svg';

import { areaColor } from '../../lib/areaColor';
import { useTheme, type Theme } from '../../theme';
import { Button } from '../Button';

/** A track's height: a bar is drawn 32 dp tall in it, and pressed anywhere in its 48 dp. */
const TRACK_HEIGHT = 48;
const BAR_INSET = 8;

export type Selection = { kind: 'phase'; index: number } | { kind: 'block'; id: string } | { kind: 'stretch'; id: string };

const pct = (value: number): DimensionValue => `${value}%`;

/** Where a bar sits on its track, or null when none of it is in the window. */
function placed(start: string, end: string, view: CalendarWindow): ViewStyle | null {
  const placement = barPlacement(start, end, view);
  return placement && { left: pct(placement.left), width: pct(placement.width) };
}

/** The month lines and the Today line behind every track; decorative, since the bars are named. */
function Grid({ view, today }: { view: CalendarWindow; today: string }) {
  const { theme } = useTheme();
  return (
    <>
      {monthTicks(view).map((tick) => (
        <View
          key={tick.start}
          importantForAccessibility="no"
          style={{ position: 'absolute', top: 0, bottom: 0, left: pct(tick.left), width: 1, backgroundColor: theme.colorBorder }}
        />
      ))}
      <View
        importantForAccessibility="no"
        style={{ position: 'absolute', top: 0, bottom: 0, left: pct(todayOffset(today, view)), width: 2, marginLeft: -1, zIndex: 2, backgroundColor: theme.colorError }}
      />
    </>
  );
}

/** A row: its name on its own line over a track the screen's width (#3542, tradeoff 1). */
function Row({ title, level = 'row', view, today, children }: { title: string; level?: 'row' | 'lane'; view: CalendarWindow; today: string; children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <View style={{ gap: 2 }}>
      <Text
        accessibilityRole="header"
        style={{ fontSize: level === 'row' ? 15 : 14, fontWeight: level === 'row' ? '700' : '600', color: level === 'row' ? theme.colorTextHeading : theme.colorText }}
      >
        {title}
      </Text>
      <View style={{ height: TRACK_HEIGHT, position: 'relative', backgroundColor: theme.colorSurface, borderRadius: 4 }}>
        <Grid view={view} today={today} />
        {children}
      </View>
    </View>
  );
}

/** What a track says when it has no bar to show. */
function TrackNote({ children }: { children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <View style={{ position: 'absolute', top: 0, bottom: 0, left: 8, right: 8, justifyContent: 'center', zIndex: 3 }}>
      <Text style={{ fontSize: 14, color: theme.colorTextMuted, backgroundColor: theme.colorSurface, alignSelf: 'flex-start', paddingHorizontal: 4 }}>
        {children}
      </Text>
    </View>
  );
}

/** A tappable bar: its name for a screen reader, a short label when it fits, and a ring when chosen. */
function Bar({
  place,
  name,
  label,
  selected,
  fill,
  text,
  border,
  dashed = false,
  onPress,
}: {
  place: ViewStyle;
  name: string;
  label: string;
  selected: boolean;
  fill: string;
  text: string;
  border?: string;
  dashed?: boolean;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ selected }}
      hitSlop={{ top: BAR_INSET, bottom: BAR_INSET }}
      onPress={onPress}
      style={{
        ...place,
        position: 'absolute',
        top: BAR_INSET,
        bottom: BAR_INSET,
        zIndex: 1,
        justifyContent: 'center',
        overflow: 'hidden',
        paddingHorizontal: 4,
        borderRadius: 4,
        backgroundColor: fill,
        borderWidth: border ? 1.5 : 0,
        borderStyle: dashed ? 'dashed' : 'solid',
        borderColor: border,
      }}
    >
      {selected ?
        // The web's `.selected` is a heading-colour ring around a surface-colour gap. Laid over the
        // bar here, outside layout: a border took the room a narrow bar's label needs, and a heading
        // border alone was navy on a navy bar. One of the two rings shows on any fill.
        <>
          <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: 4, borderWidth: 2, borderColor: theme.colorTextHeading }} />
          <View pointerEvents="none" style={{ position: 'absolute', top: 2, left: 2, right: 2, bottom: 2, borderRadius: 2, borderWidth: 2, borderColor: theme.colorSurface }} />
        </>
      : null}
      {label ?
        <Text numberOfLines={1} style={{ fontSize: 12, fontWeight: '600', color: text }}>
          {label}
        </Text>
      : null}
    </Pressable>
  );
}

/** The months across the top, and where Today is. */
export function MonthHeader({ view, today }: { view: CalendarWindow; today: string }) {
  const { theme } = useTheme();
  const ticks = monthTicks(view);
  return (
    <View importantForAccessibility="no-hide-descendants" style={{ height: 36, position: 'relative' }}>
      {ticks.map((tick, i) => (
        <Text
          key={tick.start}
          numberOfLines={2}
          style={{
            position: 'absolute',
            top: 0,
            left: pct(tick.left),
            width: pct((ticks[i + 1]?.left ?? 100) - tick.left),
            paddingLeft: 2,
            fontSize: 12,
            color: theme.colorTextMuted,
          }}
        >
          {tick.label}
        </Text>
      ))}
      <Text
        style={{
          position: 'absolute',
          bottom: 0,
          left: pct(todayOffset(today, view)),
          transform: [{ translateX: -14 }],
          fontSize: 11,
          fontWeight: '700',
          color: theme.colorError,
          backgroundColor: theme.colorBg,
        }}
      >
        Today
      </Text>
    </View>
  );
}

export function ProgramRow({
  phases,
  view,
  today,
  selected,
  onSelect,
  onChooseProgram,
}: {
  phases: readonly DatedPhase[];
  view: CalendarWindow;
  today: string;
  selected: number | null;
  onSelect: (index: number) => void;
  onChooseProgram: () => void;
}) {
  const { theme } = useTheme();
  const inView = phases.some((p) => barPlacement(p.start, p.end, view));
  return (
    <View style={{ gap: 4 }}>
      <Row title="Program" view={view} today={today}>
        {!inView ? <TrackNote>{phases.length === 0 ? 'No current macrocycle.' : 'No program phases in this window.'}</TrackNote> : null}
        {phases.map((phase, index) => {
          const place = placed(phase.start, phase.end, view);
          if (!place) return null;
          const deload = phase.type === 'deload';
          return (
            <Bar
              key={`${phase.name}-${phase.start}`}
              place={place}
              name={`${phase.name}, ${runLabel(phase.start, phase.end)}`}
              label={deload ? '' : phase.name}
              selected={selected === index}
              fill={deload ? theme.colorBorderStrong : theme.colorTextHeading}
              text={deload ? theme.colorText : theme.colorTextInverted}
              onPress={() => onSelect(index)}
            />
          );
        })}
      </Row>
      {phases.length === 0 ? <Button label="Choose a program" variant="secondary" onPress={onChooseProgram} /> : null}
    </View>
  );
}

/** A Diet phase or Training phase row (#1564): each stretch of that setting as a band. */
export function PhaseRow({
  setting,
  stretches,
  view,
  today,
  selectedId,
  onSelect,
  onAdd,
}: {
  setting: PhaseSetting;
  stretches: readonly PhaseStretchResponse[] | null;
  view: CalendarWindow;
  today: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onAdd: () => void;
}) {
  const { theme } = useTheme();
  const bands = (stretches ?? []).flatMap((stretch) => {
    if (stretch.setting !== setting) return [];
    // An open stretch runs to the window's end.
    const place = placed(stretch.startDate, stretch.endDate ?? view.end, view);
    return place ? [{ stretch, place }] : [];
  });
  return (
    <View style={{ gap: 4 }}>
      <Row title={PHASE_SETTING_LABELS[setting]} view={view} today={today}>
        {bands.length === 0 ? <TrackNote>{stretches === null ? 'Couldn’t load your phases.' : 'None in view.'}</TrackNote> : null}
        {bands.map(({ stretch, place }) => {
          const label = stretchLabel(stretch);
          return (
            <Bar
              key={stretch.id}
              place={place}
              name={`${label}, ${stretchSpan(stretch)}`}
              label={label}
              selected={stretch.id === selectedId}
              fill={theme.colorInfoText}
              text={theme.colorSurface}
              border={theme.colorSurface}
              onPress={() => onSelect(stretch.id)}
            />
          );
        })}
      </Row>
      {stretches !== null && bands.length === 0 ?
        <Button label={`Add a ${PHASE_SETTING_LABELS[setting].toLowerCase()} in Settings`} variant="secondary" onPress={onAdd} />
      : null}
    </View>
  );
}

/** The Body weight row (#1631): a line through the weigh-ins in the window, on the same date axis. */
export function BodyWeightRow({
  entries,
  failed,
  view,
  today,
  unit,
}: {
  entries: readonly BodyWeightResponse[];
  failed: boolean;
  view: CalendarWindow;
  today: string;
  unit: WeightUnit;
}) {
  const { theme } = useTheme();
  const { points, label, summary } = weightLine(entries, view, unit);
  const row = (
    <Row title="Body weight" view={view} today={today}>
      {points.length === 0 ?
        <TrackNote>{failed ? 'Couldn’t load your weigh-ins.' : 'No weigh-ins in this window.'}</TrackNote>
      : <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={label}
          testID="calendar-weight-line"
          style={{ position: 'absolute', top: 8, bottom: 8, left: 0, right: 0 }}
        >
          <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
            <Polyline
              points={points.map((p) => `${p.x},${p.y}`).join(' ')}
              fill="none"
              stroke={theme.colorAccentMark}
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          </Svg>
          {points.map((p) => (
            <View
              key={p.title}
              style={{
                position: 'absolute',
                left: pct(p.x),
                top: pct(p.y),
                width: 6,
                height: 6,
                marginLeft: -3,
                marginTop: -3,
                borderRadius: 3,
                backgroundColor: theme.colorAccentMark,
              }}
            />
          ))}
        </View>
      }
    </Row>
  );
  if (points.length === 0) return row;
  // No hover on a phone to show a point's value, so the count and range the line's label gives a
  // screen reader are written under it too (usability test, #3542). TalkBack already reads them.
  return (
    <View style={{ gap: 4 }}>
      {row}
      <Text importantForAccessibility="no-hide-descendants" style={{ fontSize: 14, color: theme.colorTextMuted }}>
        {summary}
      </Text>
    </View>
  );
}

/** A focus block's bar colors by status, as the web's: filled, pale and outlined, or dashed. */
function blockColors(theme: Theme, block: FocusBlockResponse): { fill: string; text: string; border?: string; dashed?: boolean } {
  const area = areaColor(theme, block.area);
  if (block.status === 'active') return { fill: area, text: theme.colorTextInverted };
  if (block.status === 'ended') return { fill: theme.colorSurfaceAlt, text: theme.colorText, border: area };
  return { fill: theme.colorSurface, text: theme.colorText, border: area, dashed: true };
}

/** One focus lane: every block in a series, under its period. */
export function FocusLaneRow({
  lane,
  view,
  today,
  selectedId,
  onSelect,
}: {
  lane: FocusLane;
  view: CalendarWindow;
  today: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { theme } = useTheme();
  return (
    <Row title={lane.label} level="lane" view={view} today={today}>
      {lane.blocks.map((block) => {
        const place = placed(block.rangeStart, block.rangeEnd, view);
        if (!place) return null;
        return (
          <Bar
            key={block.id}
            place={place}
            name={`${block.area} focus block, ${rangeLabel(block)}, ${block.status}`}
            label={block.area}
            selected={block.id === selectedId}
            {...blockColors(theme, block)}
            onPress={() => onSelect(block.id)}
          />
        );
      })}
    </Row>
  );
}

/** The legend: what a focus bar's fill says, and the Today line. Decorative, as on the web. */
export function Legend() {
  const { theme } = useTheme();
  const swatch = { width: 20, height: 12, borderRadius: 2, borderWidth: 1.5 } as const;
  const muted = theme.colorTextMuted;
  const items: [string, ViewStyle][] = [
    ['Active', { ...swatch, backgroundColor: muted, borderColor: muted }],
    ['Ended', { ...swatch, backgroundColor: theme.colorSurfaceAlt, borderColor: muted }],
    ['Queued', { ...swatch, backgroundColor: theme.colorSurface, borderColor: muted, borderStyle: 'dashed' }],
    ['Today', { width: 2, height: 12, backgroundColor: theme.colorError }],
  ];
  return (
    <View importantForAccessibility="no-hide-descendants" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
      {items.map(([name, style]) => (
        <View key={name} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={style} />
          <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{name}</Text>
        </View>
      ))}
    </View>
  );
}
