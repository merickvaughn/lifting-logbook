/**
 * Expo config plugin: keeps the app running when the lifter changes Android's font size (#3320),
 * and lays text out at the new size even when the on-screen keyboard is open (#3545).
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

const REMEASURE_MARKER = '// font-scale text re-measure on the JavaScript thread (#3545)';

/**
 * Kotlin added to `MainActivity`: after a font-scale change, lay React Native's text out again from
 * the JavaScript thread.
 *
 * In React Native 0.83, a font-scale change reaches Fabric from `ReactSurfaceView.onMeasure` on the
 * UI thread. `SurfaceHandler::constraintLayout` then clones every text node marked for re-measuring
 * (`dirtyMeasurableNodes`), but a clone updates the node React holds only on the JavaScript thread
 * (`ShadowNode::transferRuntimeShadowNodeReference`, switched on per thread in
 * `ReactInstance.cpp`). So React keeps its nodes measured at the old scale, and its next commit puts
 * them back. With the keyboard open that commit always comes: Android shows the keyboard again and
 * `useKeyboardRoom` re-renders the screen, so every text line kept its old height (#3545).
 *
 * The same two layout passes, run on the JavaScript thread, update React's nodes: once at a scale
 * 0.01 away (Fabric re-measures only when the scale changes, and its text cache matches within
 * 0.005) and once at the real scale. The surface's handler and measure specs are internal to React
 * Native, so they are read by reflection; if that fails, a warning is logged and the layout is as
 * before this fix.
 */
const REMEASURE_KOTLIN = `
  ${REMEASURE_MARKER}
  private var knownFontScale = 0f

  override fun onPostCreate(savedInstanceState: android.os.Bundle?) {
    super.onPostCreate(savedInstanceState)
    knownFontScale = resources.configuration.fontScale
  }

  override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
    super.onConfigurationChanged(newConfig)
    if (newConfig.fontScale == knownFontScale) return
    knownFontScale = newConfig.fontScale
    // After React Native's own layout pass for the change, which this one repeats.
    window.decorView.post { remeasureReactText(window.decorView) }
  }

  private fun remeasureReactText(view: android.view.View) {
    if (view is com.facebook.react.runtime.ReactSurfaceView) {
      remeasureSurfaceOnJsThread(view)
    } else if (view is android.view.ViewGroup) {
      for (i in 0 until view.childCount) remeasureReactText(view.getChildAt(i))
    }
  }

  private fun remeasureSurfaceOnJsThread(view: com.facebook.react.runtime.ReactSurfaceView) {
    val reactContext = (application as com.facebook.react.ReactApplication).reactHost?.currentReactContext ?: return
    try {
      fun field(name: String) =
        com.facebook.react.runtime.ReactSurfaceView::class.java.getDeclaredField(name).apply { isAccessible = true }
      val widthSpec = field("widthMeasureSpec").getInt(view)
      val heightSpec = field("heightMeasureSpec").getInt(view)
      if (widthSpec == 0 || heightSpec == 0) return
      val surface = field("surface").get(view) ?: return
      val handler = surface.javaClass.getMethod("getSurfaceHandler").invoke(surface) ?: return
      val int = Int::class.javaPrimitiveType
      val bool = Boolean::class.javaPrimitiveType
      val float = Float::class.javaPrimitiveType
      val setLayoutConstraints = handler.javaClass.getMethod(
        "setLayoutConstraints", int, int, int, int, bool, bool, float, float)
      // The same values ReactSurfaceImpl.updateLayoutSpecs passes, offset as ReactSurfaceView works it out.
      val location = IntArray(2)
      view.getLocationOnScreen(location)
      val frame = android.graphics.Rect()
      view.getWindowVisibleDisplayFrame(frame)
      val x = location[0] - frame.left
      val y = location[1] - frame.top
      val i18n = com.facebook.react.modules.i18nmanager.I18nUtil.instance
      val swap = i18n.doLeftAndRightSwapInRTL(view.context)
      val rtl = i18n.isRTL(view.context)
      val density = view.context.resources.displayMetrics.density
      val fontScale = view.context.resources.configuration.fontScale
      reactContext.runOnJSQueueThread {
        try {
          synchronized(surface) {
            setLayoutConstraints.invoke(handler, widthSpec, heightSpec, x, y, swap, rtl, density, fontScale + 0.01f)
            setLayoutConstraints.invoke(handler, widthSpec, heightSpec, x, y, swap, rtl, density, fontScale)
          }
        } catch (e: ReflectiveOperationException) {
          android.util.Log.w("FontScaleRemeasure", "Could not lay text out again after a font-size change", e)
        }
      }
    } catch (e: ReflectiveOperationException) {
      android.util.Log.w("FontScaleRemeasure", "Could not reach the React surface after a font-size change", e)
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
