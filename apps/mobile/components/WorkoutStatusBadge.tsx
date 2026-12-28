import { Text } from 'react-native';
import type { WorkoutCell } from '@lifting-logbook/view-models/dashboard';

import { useTheme, type Theme } from '../theme';

/** A workout's status as the dashboard shows it, plus `partial` for one under way. */
export type BadgeStatus = WorkoutCell['status'] | 'partial';

const LABELS: Record<BadgeStatus, string> = {
  completed: 'Completed',
  upcoming: 'Upcoming',
  missed: 'Missed',
  skipped: 'Skipped',
  partial: 'In progress',
};

/** The web dashboard's badge colors (`MacrocycleDashboardGrid.module.css`), by status. */
function colors(theme: Theme, status: BadgeStatus): { backgroundColor: string; color: string } {
  switch (status) {
    case 'completed':
      return { backgroundColor: theme.colorSuccessBg, color: theme.colorSuccessText };
    case 'upcoming':
    case 'partial':
      return { backgroundColor: theme.colorWarnBg, color: theme.colorWarnText };
    case 'missed':
      return { backgroundColor: theme.colorMissedBg, color: theme.colorUpcomingText };
    case 'skipped':
      return { backgroundColor: theme.colorSurfaceAlt, color: theme.colorTextMuted };
  }
}

/** A workout's status in words, on a tinted chip: the words carry it, so color alone doesn't. */
export function WorkoutStatusBadge({ status }: { status: BadgeStatus }) {
  const { theme } = useTheme();
  return (
    <Text
      style={[
        { fontSize: 12, fontWeight: '600', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' },
        colors(theme, status),
      ]}
    >
      {LABELS[status]}
    </Text>
  );
}
