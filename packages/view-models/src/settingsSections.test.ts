import { SETTINGS_SECTIONS } from './settingsSections';

describe('SETTINGS_SECTIONS (#3160)', () => {
  it('gives each section its own path under /settings, a label and a description', () => {
    const hrefs = SETTINGS_SECTIONS.map((s) => s.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const { href, label, description } of SETTINGS_SECTIONS) {
      expect(href).toMatch(/^\/settings\/[a-z-]+$/);
      expect(label).not.toBe('');
      expect(description).not.toBe('');
    }
  });
});
