/**
 * @jest-environment node
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
// apps/web doesn't depend on design-tokens (CI holds globals.css to it instead), so the test reads
// the source directly.
import { DEFAULT_THEME, themes } from '../../../packages/design-tokens/src/tokens';
import manifest from './manifest';

// The web app manifest (#3056): what Chrome on Android needs to install the site.
describe('web app manifest', () => {
  const m = manifest();

  it('names the app and opens it full-screen at the home page', () => {
    expect(m.name).toBe('Lifting Logbook');
    expect(m.short_name).toBe('Logbook');
    expect(m.start_url).toBe('/');
    expect(m.display).toBe('standalone');
  });

  it("takes its colours from the default theme's design tokens", () => {
    const tokens = themes[DEFAULT_THEME];
    expect(m.theme_color).toBe(tokens.colorHeaderFrom);
    expect(m.background_color).toBe(tokens.colorBg);
  });

  it('lists 192 and 512 pixel icons, one maskable, each a PNG of that size in public/', () => {
    const icons = m.icons ?? [];
    expect(icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(icons.some((i) => i.purpose === 'maskable')).toBe(true);
    for (const icon of icons) {
      const file = join(__dirname, '..', 'public', icon.src);
      expect(existsSync(file)).toBe(true);
      // A PNG's width and height are big-endian at bytes 16 and 20 of its IHDR chunk.
      const png = readFileSync(file);
      const [w, h] = (icon.sizes ?? '').split('x').map(Number);
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([w, h]);
    }
  });
});
