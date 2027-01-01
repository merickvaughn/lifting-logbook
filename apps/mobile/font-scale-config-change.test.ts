// The font-scale config plugin (#3320), run on the activity `expo prebuild` writes for Expo SDK 55.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the plugin is CommonJS, as Expo loads it
const { applyFontScaleConfigChange } = require('./plugins/with-font-scale-config-change');
import appJson from './app.json';

const PREBUILD_CHANGES =
  'keyboard|keyboardHidden|orientation|screenSize|screenLayout|uiMode|smallestScreenSize';

function manifest(configChanges?: string) {
  const $: Record<string, string> = { 'android:name': '.MainActivity' };
  if (configChanges !== undefined) $['android:configChanges'] = configChanges;
  return { manifest: { application: [{ activity: [{ $ }] }] } };
}

const changesOf = (m: ReturnType<typeof manifest>) =>
  m.manifest.application[0].activity[0].$['android:configChanges'];

describe('font-scale config plugin', () => {
  // spec: quality-21
  it('adds fontScale to the main activity and keeps the changes prebuild lists', () => {
    expect(changesOf(applyFontScaleConfigChange(manifest(PREBUILD_CHANGES)))).toBe(
      `${PREBUILD_CHANGES}|fontScale`,
    );
  });

  it('adds it once when prebuild runs again over an android folder that has it', () => {
    const once = applyFontScaleConfigChange(manifest(PREBUILD_CHANGES));
    expect(changesOf(applyFontScaleConfigChange(once))).toBe(`${PREBUILD_CHANGES}|fontScale`);
  });

  it('sets it when the activity lists no changes', () => {
    expect(changesOf(applyFontScaleConfigChange(manifest()))).toBe('fontScale');
  });

  it('fails the build when the manifest has no main activity', () => {
    expect(() =>
      applyFontScaleConfigChange({ manifest: { application: [{ activity: [] }] } }),
    ).toThrow('no .MainActivity');
  });

  it('is in app.json', () => {
    expect(appJson.expo.plugins).toContain('./plugins/with-font-scale-config-change');
  });
});
