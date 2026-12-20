import {
  PHYSIQUE_NO_SIZE,
  physiqueFigureShapes,
  type PhysiqueFindingView,
  type PhysiqueRegionId,
  type PhysiqueRegionView,
} from '@lifting-logbook/view-models/physique';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme, type Theme } from '../theme';

/** Screen points per unit of the shapes' 120 × 240 box: two figures fit side by side on a 320-point screen. */
const SCALE = 1.1;

/**
 * The simplified body map (#2277): the web map's front and back figures drawn with plain views. The
 * figures are only a picture with a pointer shortcut, hidden from screen readers; every area with a
 * finding is also a labelled button below them that opens its sizes (#2522) and findings, and the areas without one
 * are named in a line, the unmeasured ones apart. An area with a finding carries its count and a heavier outline as well as a
 * tint, so the state is never color alone.
 */
export function PhysiqueBodyMap({
  regions,
  findings,
}: {
  regions: readonly PhysiqueRegionView[];
  findings: readonly PhysiqueFindingView[];
}) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [selected, setSelected] = useState<PhysiqueRegionId | null>(null);
  const toggle = (id: PhysiqueRegionId) => setSelected((current) => (current === id ? null : id));

  const withFindings = regions.filter((r) => r.largest !== null);
  const without = regions.filter((r) => r.largest === null && r.measured);
  const unmeasured = regions.filter((r) => !r.measured);
  const chosen = regions.find((r) => r.id === selected);

  const figure = (view: 'front' | 'back') => (
    <View style={styles.figureColumn}>
      <View style={styles.figure}>
        <View style={styles.head} />
        {physiqueFigureShapes(view).map((shape) => {
          const region = regions.find((r) => r.id === shape.region);
          const count = region?.findingIds.length ?? 0;
          return (
            <Pressable
              key={shape.region}
              testID={`map-${view}-${shape.region}`}
              hitSlop={4}
              onPress={() => toggle(shape.region)}
              style={[
                styles.shape,
                count > 0 && styles.shapeFinding,
                selected === shape.region && styles.shapeSelected,
                {
                  left: shape.x * SCALE,
                  top: shape.y * SCALE,
                  width: shape.width * SCALE,
                  height: shape.height * SCALE,
                },
              ]}
            >
              {count > 0 ? (
                // The shape can't grow with the text size; the buttons below carry the same count in words.
                <Text allowFontScaling={false} style={styles.count}>
                  {count}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      <View style={styles.sides}>
        <Text style={styles.muted}>{view === 'front' ? 'R' : 'L'}</Text>
        <Text style={styles.muted}>{view === 'front' ? 'Front' : 'Back'}</Text>
        <Text style={styles.muted}>{view === 'front' ? 'L' : 'R'}</Text>
      </View>
    </View>
  );

  return (
    <View style={styles.map}>
      <View
        testID="body-map-figures"
        style={styles.figures}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {figure('front')}
        {figure('back')}
      </View>
      {chosen && chosen.largest === null ? (
        <View accessibilityLiveRegion="polite">
          <Text style={styles.text}>{chosen.text}</Text>
          {chosen.sizes.map((size) => (
            <Text key={size} style={styles.text}>
              {size}
            </Text>
          ))}
        </View>
      ) : null}
      {withFindings.map((region) => {
        const open = region.id === selected;
        return (
          <View key={region.id}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={region.text}
              accessibilityState={{ expanded: open }}
              onPress={() => toggle(region.id)}
              style={[styles.area, open && styles.areaOpen]}
            >
              <Text style={[styles.text, styles.areaText]}>{region.text}</Text>
              <Text style={styles.text}>{open ? '−' : '+'}</Text>
            </Pressable>
            {open
              ? (region.sizes.length === 0 ? [PHYSIQUE_NO_SIZE] : region.sizes).map((size) => (
                  <Text key={size} style={[styles.text, styles.areaFinding]}>
                    {size}
                  </Text>
                ))
              : null}
            {open
              ? region.findingIds.map((id) => {
                  const finding = findings.find((f) => f.id === id);
                  return finding === undefined ? null : (
                    <Text key={id} style={[styles.text, styles.areaFinding]}>
                      {finding.title}, {finding.checkLabel}: {finding.summary}
                    </Text>
                  );
                })
              : null}
          </View>
        );
      })}
      {without.length > 0 ? (
        <Text style={styles.muted}>No findings: {without.map((r) => r.label).join('; ')}.</Text>
      ) : null}
      {unmeasured.length > 0 ? (
        <Text style={styles.muted}>Not measured yet: {unmeasured.map((r) => r.label).join('; ')}.</Text>
      ) : null}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    map: { gap: 8 },
    figures: { flexDirection: 'row', justifyContent: 'space-evenly', marginBottom: 8 },
    figureColumn: { width: 120 * SCALE },
    figure: { height: 236 * SCALE },
    sides: { flexDirection: 'row', justifyContent: 'space-between' },
    head: {
      position: 'absolute',
      left: 48 * SCALE,
      top: 3 * SCALE,
      width: 24 * SCALE,
      height: 24 * SCALE,
      borderRadius: 12 * SCALE,
      borderWidth: 1,
      borderColor: theme.colorBorderField,
      backgroundColor: theme.colorSurfaceAlt,
    },
    shape: {
      position: 'absolute',
      borderRadius: 5,
      borderWidth: 1,
      borderColor: theme.colorBorderField,
      backgroundColor: theme.colorSurfaceAlt,
      alignItems: 'center',
      justifyContent: 'center',
    },
    shapeFinding: { borderWidth: 2, borderColor: theme.colorAccentMark, backgroundColor: theme.colorAccentSoft },
    shapeSelected: { borderWidth: 3, borderColor: theme.colorTextHeading },
    count: { fontSize: 11, lineHeight: 13, fontWeight: '700', color: theme.colorText },
    area: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.colorBorderField,
    },
    areaOpen: { backgroundColor: theme.colorSurfaceAlt },
    areaText: { flex: 1 },
    areaFinding: { paddingHorizontal: 12, paddingTop: 8 },
    text: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
  });
}
