import { Tabs } from 'expo-router';

import { TabIcon, type TabIconName } from '../../../components/TabIcon';
import { useTheme } from '../../../theme';

/** The tabs, in order: each screen's file, its header and tab label, and its icon. */
const TABS: readonly { name: string; title: string; label: string; icon: TabIconName }[] = [
  { name: 'index', title: 'Lifting Logbook', label: 'Today', icon: 'today' },
  { name: 'workout', title: 'Workout', label: 'Workout', icon: 'workout' },
  { name: 'history', title: 'History', label: 'History', icon: 'history' },
  { name: 'physique', title: 'Physique', label: 'Physique', icon: 'physique' },
  { name: 'more', title: 'More', label: 'More', icon: 'more' },
];

/**
 * The signed-in app's bottom tabs (#3128), the layout the owner chose: Today, Workout, History,
 * Physique and More. Five is Material's most for a bottom bar; everything else is in More. Each tab
 * has a header naming it, in the surface color, as the stack's pushed screens do.
 *
 * The bar hides while the keyboard is open, so a form's buttons aren't pushed up under it: the app
 * draws edge to edge, and `Screen` pads for the keyboard itself.
 */
export default function TabsLayout() {
  const { theme } = useTheme();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: theme.colorSurface },
        headerTintColor: theme.colorTextHeading,
        // The page's name grows with the system font size, as the rest of the page does (#2544).
        headerTitleAllowFontScaling: true,
        tabBarStyle: { backgroundColor: theme.colorSurface, borderTopColor: theme.colorBorderStrong },
        // The accent's text shade keeps 4.5:1 on the surface in every theme; muted text does too.
        tabBarActiveTintColor: theme.colorAccentText,
        tabBarInactiveTintColor: theme.colorTextMuted,
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
        tabBarHideOnKeyboard: true,
      }}
    >
      {TABS.map(({ name, title, label, icon }) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title,
            tabBarLabel: label,
            tabBarAccessibilityLabel: label,
            tabBarIcon: ({ color }) => <TabIcon name={icon} color={color} />,
          }}
        />
      ))}
    </Tabs>
  );
}
