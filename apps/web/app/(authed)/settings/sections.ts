/**
 * The settings sections, in display order.
 *
 * Single source of truth for the settings sub-nav ({@link SettingsNav}) and the
 * `/settings` hub cards, so the label/route pairs can never drift between the
 * two surfaces (#679).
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
      'Choose which days of the week you train so generated workouts land on the right dates.',
  },
  {
    href: '/settings/phases',
    label: 'Phases',
    description:
      'Record when you were cutting, bulking or training for strength, and change it. Also how early the Focus page suggests a phase’s focus block.',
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
    description: 'Download a copy of everything in your logbook.',
  },
];

/** A section page's browser tab title, which names the page (#1889). */
export function sectionTitle(href: SettingsSection['href']): string {
  const section = SETTINGS_SECTIONS.find((s) => s.href === href);
  if (!section) throw new Error(`No settings section at ${href}`);
  return `${section.label} — Settings — Lifting Logbook`;
}
