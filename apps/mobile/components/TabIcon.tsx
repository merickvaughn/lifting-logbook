import Svg, { Circle, Path } from 'react-native-svg';

export type TabIconName = 'today' | 'workout' | 'history' | 'physique' | 'more';

/** Each tab's outline drawing, on a 24-unit grid. */
const PATHS: Record<TabIconName, string> = {
  // A house.
  today: 'M3 11 L12 4 L21 11 V20 H14 V14 H10 V20 H3 Z',
  // A dumbbell from the side.
  workout: 'M2 10 V14 M5 7 V17 M19 7 V17 M22 10 V14 M5 12 H19',
  // A rising line on axes.
  history: 'M3 3 V21 H21 M7 15 L11 11 L14 14 L19 8',
  // A figure, under the head drawn below.
  physique: 'M12 8.5 V15 M6.5 10.5 H17.5 M12 15 L8 21 M12 15 L16 21',
  // A menu.
  more: 'M4 6 H20 M4 12 H20 M4 18 H20',
};

/** A tab's icon, drawn with react-native-svg in the tab's color; the tab's label names it. */
export function TabIcon({ name, color, size = 24 }: { name: TabIconName; color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Path d={PATHS[name]} stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      {name === 'physique' ? <Circle cx={12} cy={5} r={2.5} stroke={color} strokeWidth={2} /> : null}
    </Svg>
  );
}
