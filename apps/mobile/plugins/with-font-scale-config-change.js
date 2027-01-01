/**
 * Expo config plugin: keeps the app running when the lifter changes Android's font size, and lays
 * its text out again at the new size (#3320).
 *
 * Android recreates an activity on any configuration change its `android:configChanges` doesn't
 * list (https://developer.android.com/guide/topics/resources/runtime-changes). Expo's prebuild
 * template doesn't list `fontScale`, so changing Settings → Display → Font size restarted the app
 * and lost whatever the open screen held. With `fontScale` listed, React Native's
 * `DeviceInfoModule` sends the new scale to JavaScript and the screen redraws with its state.
 *
 * `density` (Settings → Display size) is left out: React Native's Fabric surface takes its pixel
 * density when it starts, so handling that change in place would draw at the old density.
 *
 * Handling the change in place needs two more lines of native code. React Native 0.83 updates the
 * scaled density it measures text with (`DisplayMetricsHolder`) only in the activity's callback.
 * With the keyboard open, the window lays out before that callback: the surface passes the new
 * font scale to Fabric, and Fabric measures every text with the old density and keeps the result,
 * since a later layout at the same font scale doesn't measure text again. So:
 *
 * - `MainApplication.onConfigurationChanged`, which Android calls before any activity's, updates
 *   `DisplayMetricsHolder`, so any layout after the change measures with the new density.
 * - `MainActivity.onConfigurationChanged` asks each React root view to lay out again. React Native
 *   does that itself only when its own update changes the density, which the line above now does
 *   first, so without this a change with the keyboard closed would keep the old layout.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Expo loads app.json plugins with require(), so this file is CommonJS
const { withAndroidManifest, withMainActivity, withMainApplication } = require('expo/config-plugins');

const MARKER = '// font-scale re-measure (#3320)';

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

const APPLICATION_SUPER = 'super.onConfigurationChanged(newConfig)';

/** Returns MainApplication.kt with the display metrics updated in its configuration callback. */
function applyApplicationMetricsUpdate(contents) {
  if (contents.includes(MARKER)) return contents;
  const at = contents.indexOf(APPLICATION_SUPER);
  if (at < 0) {
    throw new Error('with-font-scale-config-change: no onConfigurationChanged in MainApplication.kt');
  }
  const end = at + APPLICATION_SUPER.length;
  return (
    contents.slice(0, end) +
    `\n    ${MARKER}\n` +
    '    com.facebook.react.uimanager.DisplayMetricsHolder.initDisplayMetrics(this)' +
    contents.slice(end)
  );
}

const ACTIVITY_CALLBACK = `
  ${MARKER}
  override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
    super.onConfigurationChanged(newConfig)
    requestReactRootLayout(window.decorView)
  }

  private fun requestReactRootLayout(view: android.view.View) {
    if (view is com.facebook.react.ReactRootView) {
      view.requestLayout()
    } else if (view is android.view.ViewGroup) {
      for (i in 0 until view.childCount) requestReactRootLayout(view.getChildAt(i))
    }
  }
`;

/** Returns MainActivity.kt with a configuration callback that lays the React root views out again. */
function applyActivityRelayout(contents) {
  if (contents.includes(MARKER)) return contents;
  if (contents.includes('fun onConfigurationChanged')) {
    throw new Error('with-font-scale-config-change: MainActivity.kt already has onConfigurationChanged');
  }
  const open = /class MainActivity\s*:[^{]*\{/.exec(contents);
  if (!open) throw new Error('with-font-scale-config-change: no MainActivity class in MainActivity.kt');
  const end = open.index + open[0].length;
  return contents.slice(0, end) + ACTIVITY_CALLBACK + contents.slice(end);
}

module.exports = (config) => {
  config = withAndroidManifest(config, (c) => {
    c.modResults = applyFontScaleConfigChange(c.modResults);
    return c;
  });
  config = withMainApplication(config, (c) => {
    c.modResults.contents = applyApplicationMetricsUpdate(c.modResults.contents);
    return c;
  });
  return withMainActivity(config, (c) => {
    c.modResults.contents = applyActivityRelayout(c.modResults.contents);
    return c;
  });
};
module.exports.applyFontScaleConfigChange = applyFontScaleConfigChange;
module.exports.applyApplicationMetricsUpdate = applyApplicationMetricsUpdate;
module.exports.applyActivityRelayout = applyActivityRelayout;
