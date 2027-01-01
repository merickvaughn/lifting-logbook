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
 * Kotlin added to `MainActivity`: after a font-scale change made while the keyboard is open,
 * re-measure React Native's text with the keyboard closed.
 *
 * Fabric re-measures text when the surface's `fontSizeMultiplier` changes
 * (`SurfaceHandler::constraintLayout` in React Native 0.83). On an emulator, a change made while
 * the keyboard is open left every text line at its old height, and so did a second change made
 * before the keyboard closed; with the keyboard closed, the same change lays out correctly. So the
 * keyboard is hidden for a moment, with focus and typed text kept, the surface is measured once at
 * a scale 0.01 away (text measurements are cached within 0.005) and then at the real scale, which gives Fabric two multiplier changes, and
 * the keyboard is shown again. `ReactSurfaceImpl` reads the scale from its context's live
 * `Configuration`, so it is changed for the one synchronous measure and put back.
 */
const REMEASURE_KOTLIN = `
  ${REMEASURE_MARKER}
  private var remeasuredFontScale = Float.NaN

  override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
    super.onConfigurationChanged(newConfig)
    if (newConfig.fontScale == remeasuredFontScale) return
    remeasuredFontScale = newConfig.fontScale
    window.decorView.postDelayed({ remeasureWithKeyboardClosed() }, 500)
  }

  private fun remeasureWithKeyboardClosed() {
    val input = currentFocus
    if (input == null || !keyboardShown()) {
      remeasureReactText(window.decorView)
      return
    }
    val keyboard = getSystemService(android.view.inputmethod.InputMethodManager::class.java)
    keyboard.hideSoftInputFromWindow(input.windowToken, 0)
    window.decorView.postDelayed({
      remeasureReactText(window.decorView)
      if (input.hasFocus()) keyboard.showSoftInput(input, 0)
    }, 500)
  }

  private fun keyboardShown(): Boolean =
    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
      window.decorView.rootWindowInsets?.isVisible(android.view.WindowInsets.Type.ime()) == true
    } else {
      currentFocus?.onCheckIsTextEditor() == true
    }

  private fun remeasureReactText(view: android.view.View) {
    if (view is com.facebook.react.runtime.ReactSurfaceView) {
      if (view.width == 0 || view.height == 0) return
      val width = android.view.View.MeasureSpec.makeMeasureSpec(view.width, android.view.View.MeasureSpec.EXACTLY)
      val height = android.view.View.MeasureSpec.makeMeasureSpec(view.height, android.view.View.MeasureSpec.EXACTLY)
      val config = view.context.resources.configuration
      val fontScale = config.fontScale
      try {
        config.fontScale = fontScale + 0.01f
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
