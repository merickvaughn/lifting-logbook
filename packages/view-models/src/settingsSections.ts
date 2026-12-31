/**
 * The settings sections, in display order.
 *
 * Single source of truth for the web settings sub-nav and `/settings` hub cards
 * (#679), and the mobile Settings hub (#3160), so the label/route pairs can never
 * drift between those surfaces.
 */
export interface SettingsSection {
  /** Route for the section page. */
  href: string;
  /** Nav label and hub-card title. */
  label: string;
  /** One-line summary shown on the hub card. */
  description: string;
}

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  {
    href: '/settings/training-maxes',
    label: 'Training Maxes',
    description:
      'View, update, and track the history of the working maxes that drive every calculated lift.',
  },
  {
    href: '/settings/strength-goals',
    label: 'Strength Goals',
    description:
      'Set target weights or bodyweight ratios for each lift and track your progress toward them.',
  },
  {
    href: '/settings/groups',
    label: 'Complexes & Groups',
    description: 'Build barbell complexes to plan in a program, and save supersets and circuits by name.',
  },
  {
    href: '/settings/lift-aliases',
    label: 'Lift Aliases',
    description: 'See and remove the spellings of your lifts that imports remember.',
  },
  {
    href: '/settings/schedule',
    label: 'Schedule',
    description:
      'Choose which days of the week you train so generated workouts land on the right dates, and the share of them you aim to do.',
  },
  {
    href: '/settings/phases',
    label: 'Phases',
    description:
      'Record when you were cutting, bulking or training for strength, and change it. Also how early Focus work suggests a phase’s focus block.',
  },
  {
    href: '/settings/weight-rounding',
    label: 'Weight Rounding',
    description:
      'Set the smallest weight increment used when rounding calculated loads to a loadable weight.',
  },
  {
    href: '/settings/progression',
    label: 'Progression',
    description:
      "Choose how a lift's max moves when the lift has no progression of its own.",
  },
  {
    href: '/settings/equipment',
    label: 'Equipment',
    description: 'Tick what you can train with, or say you have everything.',
  },
  {
    href: '/settings/units',
    label: 'Units',
    description: 'Choose lbs or kg for how weights are displayed across the app.',
  },
  {
    href: '/settings/reminders',
    label: 'Reminders',
    description: 'Turn reminders about an unfinished workout on or off, and set when the phone reminds you.',
  },
  {
    href: '/settings/physique',
    label: 'Physique',
    description: 'Set the thresholds of the Physique page’s checks, turn a check off, and enter your age.',
  },
  {
    href: '/settings/appearance',
    label: 'Appearance',
    description: 'Choose a light or dark screen, or follow your device.',
  },
  {
    href: '/settings/data',
    label: 'Data',
    description: 'Download a copy of everything in your logbook, clear your training data or restore a backup.',
  },
];
