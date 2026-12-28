import { SETTINGS_SECTIONS, type SettingsSection } from '@lifting-logbook/view-models/settingsSections';

// The list is shared with the mobile Settings hub (#3160).
export { SETTINGS_SECTIONS, type SettingsSection };

/** A section page's browser tab title, which names the page (#1889). */
export function sectionTitle(href: SettingsSection['href']): string {
  const section = SETTINGS_SECTIONS.find((s) => s.href === href);
  if (!section) throw new Error(`No settings section at ${href}`);
  return `${section.label} — Settings — Lifting Logbook`;
}
