import { themes } from '@lifting-logbook/design-tokens';

import appConfig from './app.json';

// The splash screen is drawn before any JavaScript runs, so app.json has to carry literal
// colors. This keeps them equal to the first background the app paints.
type SplashOptions = { backgroundColor: string; dark?: { backgroundColor: string } };

const plugins: unknown[] = appConfig.expo.plugins;
const splash = plugins.find(
  (plugin): plugin is [string, SplashOptions] =>
    Array.isArray(plugin) && plugin[0] === 'expo-splash-screen',
);

describe('splash screen colors', () => {
  it('uses the navy background in light mode', () => {
    expect(splash?.[1].backgroundColor).toBe(themes.navy.colorBg);
  });

  it('uses the navy-dark background in dark mode', () => {
    expect(splash?.[1].dark?.backgroundColor).toBe(themes['navy-dark'].colorBg);
  });
});
