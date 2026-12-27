import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

import appJson from './app.json';
import { clerkTheme, hex } from './clerk-theme';

const THEME_FILE = join(__dirname, 'clerk-theme.json');

describe("Clerk's sign-in view colours (#3104)", () => {
  // After a token change, regenerate the file from apps/mobile (Git Bash):
  //   UPDATE_CLERK_THEME=1 npx jest clerk-theme
  // That run rewrites the file and then fails on purpose, so it can never pass by comparing the
  // file with itself; run the tests again without the variable. (Turbo's strict env mode doesn't
  // pass the variable on, so use npx jest, not npm test.) The native app reads the file only at
  // prebuild, so a new theme needs a new build.
  it('match the design tokens', () => {
    const expected = clerkTheme();
    if (process.env.UPDATE_CLERK_THEME === '1') {
      writeFileSync(THEME_FILE, `${JSON.stringify(expected, null, 2)}\n`);
      throw new Error('Rewrote clerk-theme.json. Run the tests again without UPDATE_CLERK_THEME.');
    }
    const actual: unknown = JSON.parse(readFileSync(THEME_FILE, 'utf8'));
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error(
        'clerk-theme.json is out of date with the design tokens. From apps/mobile, run ' +
          '`UPDATE_CLERK_THEME=1 npx jest clerk-theme` and commit the file.',
      );
    }
  });

  it("reach Clerk's native view through the @clerk/expo plugin", () => {
    const entry = appJson.expo.plugins.find(
      (plugin): plugin is [string, { theme: string; appleSignIn: boolean }] =>
        Array.isArray(plugin) && plugin[0] === '@clerk/expo',
    );
    expect(entry?.[1]).toEqual({ theme: './clerk-theme.json', appleSignIn: false });
  });

  it('turns short hex into the six digits Clerk accepts, and refuses anything else', () => {
    expect(hex('#fff')).toBe('#ffffff');
    expect(hex('#2471A3')).toBe('#2471a3');
    expect(() => hex('rgba(0, 0, 0, 0.3)')).toThrow('hex colours only');
  });
});
