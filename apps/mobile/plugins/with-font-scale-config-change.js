/**
 * Expo config plugin: keeps the app running when the lifter changes Android's font size (#3320).
 *
 * Android recreates an activity on any configuration change its `android:configChanges` doesn't
 * list (https://developer.android.com/guide/topics/resources/runtime-changes). Expo's prebuild
 * template doesn't list `fontScale`, so changing Settings → Display → Font size restarted the app
 * and lost whatever the open screen held. With `fontScale` listed, React Native's
 * `DeviceInfoModule` sends the new scale to JavaScript and the screen redraws with its state.
 *
 * `density` (Settings → Display size) is left out: React Native's Fabric surface takes its pixel
 * density when it starts, so handling that change in place would draw at the old density.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Expo loads app.json plugins with require(), so this file is CommonJS
const { withAndroidManifest, withMainActivity } = require('expo/config-plugins');

const REMEASURE_MARKER = '// font-scale text re-measure (#3320)';

/**
 * Kotlin added to `MainActivity`: after a font-scale change, re-measure React Native's text once
 * JavaScript has settled.
 *
 * Fabric re-measures text only when the surface's `fontSizeMultiplier` changes
 * (`SurfaceHandler::constraintLayout` in React Native 0.83). With the keyboard open, a JavaScript
 * commit that lands after that native commit replaces the re-measured text with nodes still
 * measured at the old scale, and nothing re-measures them again, so every line stays clipped.
 * Measuring the surface once at a scale 0.001 away and then at the real scale gives Fabric two
 * multiplier changes from the current tree. `ReactSurfaceImpl` reads the scale from its context's
 * live `Configuration`, so it is changed for the one synchronous measure and put back.
 */
const REMEASURE_KOTLIN = `
  ${REMEASURE_MARKER}
  private var remeasuredFontScale = Float.NaN

  override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
    super.onConfigurationChanged(newConfig)
    if (newConfig.fontScale == remeasuredFontScale) return
    remeasuredFontScale = newConfig.fontScale
    window.decorView.postDelayed({ remeasureReactText(window.decorView) }, 500)
  }

  private fun remeasureReactText(view: android.view.View) {
    if (view is com.facebook.react.runtime.ReactSurfaceView) {
      if (view.width == 0 || view.height == 0) return
      val width = android.view.View.MeasureSpec.makeMeasureSpec(view.width, android.view.View.MeasureSpec.EXACTLY)
      val height = android.view.View.MeasureSpec.makeMeasureSpec(view.height, android.view.View.MeasureSpec.EXACTLY)
      val config = view.context.resources.configuration
      val fontScale = config.fontScale
      try {
        config.fontScale = fontScale + 0.001f
        view.forceLayout()
        view.measure(width, height)
      } finally {
        config.fontScale = fontScale
      }
      view.forceLayout()
      view.measure(width, height)
      view.requestLayout()
    } else if (view is android.view.ViewGroup) {
      for (i in 0 until view.childCount) remeasureReactText(view.getChildAt(i))
    }
  }
`;

/** Returns `MainActivity.kt` with the font-scale re-measure added once. */
function applyFontScaleRemeasure(source) {
  if (source.includes(REMEASURE_MARKER)) return source;
  const classLine = /class MainActivity : ReactActivity\(\) \{\n/;
  if (!classLine.test(source)) {
    throw new Error('with-font-scale-config-change: no `class MainActivity : ReactActivity()` in MainActivity.kt');
  }
  return source.replace(classLine, (line) => line + REMEASURE_KOTLIN);
}

/** Returns the manifest with `fontScale` in the main activity's `android:configChanges`. */
function applyFontScaleConfigChange(manifest) {
  const main = manifest.manifest.application?.[0]?.activity?.find(
    (a) => a.$['android:name'] === '.MainActivity',
  );
  if (!main) throw new Error('with-font-scale-config-change: no .MainActivity in AndroidManifest.xml');
  const changes = (main.$['android:configChanges'] ?? '').split('|').filter(Boolean);
  if (!changes.includes('fontScale')) changes.push('fontScale');
  main.$['android:configChanges'] = changes.join('|');
  return manifest;
}

module.exports = (config) =>
  withMainActivity(
    withAndroidManifest(config, (c) => {
      c.modResults = applyFontScaleConfigChange(c.modResults);
      return c;
    }),
    (c) => {
      if (c.modResults.language !== 'kt') {
        throw new Error('with-font-scale-config-change: MainActivity is not Kotlin');
      }
      c.modResults.contents = applyFontScaleRemeasure(c.modResults.contents);
      return c;
    },
  );
module.exports.applyFontScaleConfigChange = applyFontScaleConfigChange;
module.exports.applyFontScaleRemeasure = applyFontScaleRemeasure;
