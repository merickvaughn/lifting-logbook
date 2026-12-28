import {
  PHYSIQUE_NO_SIZE,
  physiqueFigureShapes,
  type PhysiqueFindingView,
  type PhysiqueRegionId,
  type PhysiqueRegionView,
} from '@lifting-logbook/view-models/physique';
import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme, type Theme } from '../theme';
import { useShowView } from './Screen';

/** Screen points per unit of the shapes' 120 × 240 box: two figures fit side by side on a 320-point screen. */
const SCALE = 1.1;

/**
 * The simplified body map (#2277): the web map's front and back figures drawn with plain views. The
 * figures are only a picture with a pointer shortcut, hidden from screen readers; every area they
 * draw is also a full-width labelled button below them, as on the web, saying its state in words
 * and opening its sizes (#2522) and findings under it (#2529). Choosing an area, on the figure or by
 * its button, scrolls the screen just enough to show the answer (#2528). An area with a finding
 * carries its count and a heavier outline as well as a tint, so the state is never color alone.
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
  const showView = useShowView();
  /** The area just chosen, whose answer is shown once it has been laid out open. */
  const toShow = useRef<PhysiqueRegionId | null>(null);
  const open = useRef<View>(null);
  const toggle = (id: PhysiqueRegionId) => {
    const next = selected === id ? null : id;
    toShow.current = next;
    setSelected(next);
  };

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
      <Text style={styles.muted}>
        Choose an area, here or on the figures, to see its sizes and findings. An area with a finding has a heavier
        outline and says how many it has.
      </Text>
      {regions.map((region) => {
        const isOpen = region.id === selected;
        return (
          <View
            key={region.id}
            testID={`area-${region.id}`}
            ref={isOpen ? open : undefined}
            // Laid out again once it opens, which is when its answer can be measured to show it.
            onLayout={() => {
              if (!isOpen || toShow.current !== region.id || open.current === null) return;
              toShow.current = null;
              showView(open.current);
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={region.text}
              accessibilityState={{ expanded: isOpen }}
              onPress={() => toggle(region.id)}
              style={[styles.area, region.largest !== null && styles.areaFinding, isOpen && styles.areaOpen]}
            >
              <Text style={[styles.text, styles.areaText]}>{region.text}</Text>
              <Text style={styles.text}>{isOpen ? '−' : '+'}</Text>
            </Pressable>
            {isOpen ? (
              <View accessibilityLiveRegion="polite">
                {(region.sizes.length === 0 ? [PHYSIQUE_NO_SIZE] : region.sizes).map((size) => (
                  <Text key={size} style={[styles.text, styles.answer]}>
                    {size}
                  </Text>
                ))}
                {region.findingIds.map((id) => {
                  const finding = findings.find((f) => f.id === id);
                  return finding === undefined ? null : (
                    <Text key={id} style={[styles.text, styles.answer]}>
                      {finding.title}, {finding.checkLabel}: {finding.summary}
                    </Text>
                  );
                })}
              </View>
            ) : null}
          </View>
        );
      })}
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
    // A finding's button is outlined as its shape is, so the list reads like the figures.
    areaFinding: { borderWidth: 2, borderColor: theme.colorAccentMark },
    areaOpen: { backgroundColor: theme.colorSurfaceAlt },
    areaText: { flex: 1 },
    answer: { paddingHorizontal: 12, paddingTop: 8 },
    text: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
  });
}
