// The font-scale config plugin (#3320), run on the activity `expo prebuild` writes for Expo SDK 55.
const plugin = require('./plugins/with-font-scale-config-change'); // eslint-disable-line @typescript-eslint/no-require-imports -- the plugin is CommonJS, as Expo loads it
const { applyFontScaleConfigChange, applyApplicationMetricsUpdate, applyActivityRelayout } = plugin;
import appJson from './app.json';

// The parts of the Kotlin files `expo prebuild` writes for Expo SDK 55 that the plugin edits.
const MAIN_APPLICATION = `class MainApplication : Application(), ReactApplication {
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    ApplicationLifecycleDispatcher.onConfigurationChanged(this, newConfig)
  }
}
`;
const MAIN_ACTIVITY = `class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null)
  }
}
`;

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

  // spec: quality-21
  it('updates the display metrics in MainApplication once, after super', () => {
    const out = applyApplicationMetricsUpdate(MAIN_APPLICATION);
    const superAt = out.indexOf('super.onConfigurationChanged(newConfig)');
    const updateAt = out.indexOf('DisplayMetricsHolder.initDisplayMetrics(this)');
    expect(updateAt).toBeGreaterThan(superAt);
    expect(updateAt).toBeLessThan(out.indexOf('ApplicationLifecycleDispatcher.onConfigurationChanged'));
    expect(applyApplicationMetricsUpdate(out)).toBe(out);
  });

  it('fails the build when MainApplication has no configuration callback', () => {
    expect(() => applyApplicationMetricsUpdate('class MainApplication : Application() {}')).toThrow(
      'no onConfigurationChanged in MainApplication.kt',
    );
  });

  // spec: quality-21
  it('lays the React root views out again from MainActivity, once', () => {
    const out = applyActivityRelayout(MAIN_ACTIVITY);
    expect(out).toContain('override fun onConfigurationChanged');
    expect(out).toContain('is com.facebook.react.ReactRootView');
    expect(out.indexOf('override fun onConfigurationChanged')).toBeGreaterThan(
      out.indexOf('class MainActivity'),
    );
    expect(applyActivityRelayout(out)).toBe(out);
  });

  it('fails the build when MainActivity already handles configuration changes', () => {
    const own = MAIN_ACTIVITY.replace(
      '{\n',
      '{\n  override fun onConfigurationChanged(newConfig: Configuration) {}\n',
    );
    expect(() => applyActivityRelayout(own)).toThrow('already has onConfigurationChanged');
  });

  it('is in app.json', () => {
    expect(appJson.expo.plugins).toContain('./plugins/with-font-scale-config-change');
  });
});
