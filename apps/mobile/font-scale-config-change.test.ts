// The font-scale config plugin (#3320), run on the activity `expo prebuild` writes for Expo SDK 55.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the plugin is CommonJS, as Expo loads it
const plugin = require('./plugins/with-font-scale-config-change');
const { applyFontScaleConfigChange, applyFontScaleRemeasure } = plugin;
import fs from 'fs';
import path from 'path';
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

  describe('text re-measure in MainActivity (#3545)', () => {
    const ACTIVITY = [
      'package com.merickvaughn.liftinglogbook',
      '',
      'class MainActivity : ReactActivity() {',
      '  override fun getMainComponentName(): String = "main"',
      '}',
      '',
    ].join('\n');

    it('lays text out again on the JavaScript thread, nudged and then at the real scale', () => {
      const out: string = applyFontScaleRemeasure(ACTIVITY);
      expect(out).toContain('override fun onConfigurationChanged');
      expect(out).toContain('reactContext.runOnJSQueueThread');
      const nudged = out.indexOf('density, fontScale + 0.01f)');
      const real = out.indexOf('density, fontScale)');
      expect(nudged).toBeGreaterThan(-1);
      expect(real).toBeGreaterThan(nudged);
      expect(out).toContain('override fun getMainComponentName');
    });

    it("runs the pass before React Native's own handling, with the metrics text is sized from", () => {
      const out: string = applyFontScaleRemeasure(ACTIVITY);
      const handler = out.slice(out.indexOf('override fun onConfigurationChanged'));
      const metrics = handler.indexOf('DisplayMetricsHolder.initDisplayMetrics(reactContext)');
      const pass = handler.indexOf('layOutOnJsThread(it, reactContext)');
      const reactNative = handler.indexOf('super.onConfigurationChanged(newConfig)\n    //');
      expect(metrics).toBeGreaterThan(-1);
      expect(pass).toBeGreaterThan(metrics);
      expect(reactNative).toBeGreaterThan(pass);
      expect(handler).toContain('done.await(300, java.util.concurrent.TimeUnit.MILLISECONDS)');
    });

    it('falls back to a UI-thread layout when the pass is late or the surface unreachable', () => {
      expect(applyFontScaleRemeasure(ACTIVITY)).toContain(
        'if (!laidOut) surfaces.forEach { it.requestLayout() }',
      );
    });

    it('adds it once when prebuild runs again', () => {
      const once: string = applyFontScaleRemeasure(ACTIVITY);
      expect(applyFontScaleRemeasure(once)).toBe(once);
    });

    it('reflects only names the installed React Native still declares', () => {
      // The Kotlin reaches these by reflection, so a React Native upgrade that renames one would
      // compile and quietly fall back to the clipped layout. Read React Native's own sources instead.
      const androidSources = path.join(
        path.dirname(require.resolve('react-native/package.json')),
        'ReactAndroid/src/main/java/com/facebook/react',
      );
      const read = (file: string) => fs.readFileSync(path.join(androidSources, file), 'utf8');
      const surfaceView = read('runtime/ReactSurfaceView.kt');
      expect(surfaceView).toMatch(/private val surface: ReactSurfaceImpl/);
      expect(surfaceView).toMatch(/private var widthMeasureSpec = 0/);
      expect(surfaceView).toMatch(/private var heightMeasureSpec = 0/);
      expect(read('runtime/ReactSurfaceImpl.kt')).toContain('@get:JvmName("getSurfaceHandler")');
      expect(read('fabric/SurfaceHandlerBinding.kt')).toMatch(
        /fun setLayoutConstraints\(\s*widthMeasureSpec: Int,\s*heightMeasureSpec: Int,\s*offsetX: Int,\s*offsetY: Int,\s*doLeftAndRightSwapInRTL: Boolean,\s*isRTL: Boolean,\s*pixelDensity: Float,\s*fontScale: Float,?\s*\)/,
      );
    });

    it('fails the build when MainActivity is not the ReactActivity prebuild writes', () => {
      expect(() => applyFontScaleRemeasure('class MainActivity : AppCompatActivity() {\n}')).toThrow(
        'no `class MainActivity : ReactActivity()`',
      );
    });
  });

  it('is in app.json', () => {
    expect(appJson.expo.plugins).toContain('./plugins/with-font-scale-config-change');
  });
});
