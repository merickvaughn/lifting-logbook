import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

import appJson from './app.json';
import { clerkTheme, hex } from './clerk-theme';

const THEME_FILE = join(__dirname, 'clerk-theme.json');

describe("Clerk's sign-in view colours (#3104)", () => {
  it('match the design tokens', () => {
    // `UPDATE_CLERK_THEME=1 npx jest clerk-theme` rewrites the file after a token change.
    if (process.env.UPDATE_CLERK_THEME === '1') {
      writeFileSync(THEME_FILE, `${JSON.stringify(clerkTheme(), null, 2)}\n`);
    }
    expect(JSON.parse(readFileSync(THEME_FILE, 'utf8'))).toEqual(clerkTheme());
  });

  it("reach Clerk's native view through the @clerk/expo plugin", () => {
    const entry = appJson.expo.plugins.find(
      (plugin): plugin is [string, { theme: string }] => Array.isArray(plugin) && plugin[0] === '@clerk/expo',
    );
    expect(entry?.[1].theme).toBe('./clerk-theme.json');
  });

  it('turns short hex into the six digits Clerk accepts, and refuses anything else', () => {
    expect(hex('#fff')).toBe('#ffffff');
    expect(hex('#2471A3')).toBe('#2471a3');
    expect(() => hex('rgba(0, 0, 0, 0.3)')).toThrow('hex colours only');
  });
});
