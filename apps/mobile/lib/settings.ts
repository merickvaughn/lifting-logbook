import { SETTINGS_SECTIONS, type SettingsSection } from '@lifting-logbook/view-models/settingsSections';

/**
 * The settings sections built in the app (#3159). Each has a screen at its web path under
 * `app/(authed)/settings/`; every other section's row in the Settings hub opens its web page,
 * signed in. A stream that builds a section adds its path here with the screen.
 */
export const IN_APP_SETTINGS: ReadonlySet<SettingsSection['href']> = new Set<string>([
  '/settings/weight-rounding',
  '/settings/units',
  '/settings/appearance',
  '/settings/training-maxes',
  '/settings/strength-goals',
  '/settings/data',
  '/settings/phases',
  '/settings/groups',
  '/settings/schedule',
  '/settings/progression',
  '/settings/equipment',
  '/settings/physique',
  '/settings/lift-aliases',
  '/settings/reminders',
]);

export type HubRow = SettingsSection & { inApp: boolean };

/** The Settings hub's rows: every web section, in the web's order, marked when it's in the app. */
export function settingsHubRows(inApp: ReadonlySet<string> = IN_APP_SETTINGS): HubRow[] {
  return SETTINGS_SECTIONS.map((section) => ({ ...section, inApp: inApp.has(section.href) }));
}
