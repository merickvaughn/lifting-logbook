/**
 * Expo config plugin: opens liftinglogbook.com links in the app, for the pages it shows (#3117).
 *
 * Adds a verified Android App Link (https://developer.android.com/training/app-links/verify-android-applinks)
 * for the paths in `APP_LINK_PATHS`, and only to a production build: staging and production release
 * builds share the package name and signing key, so a staging build that declared the link would
 * open production links on staging data. The web app serves the matching Digital Asset Links file
 * at `/.well-known/assetlinks.json`.
 *
 * Only paths the app shows and never opens in the browser itself are claimed: the app sends lifters
 * to the web home page and the web workout pages, so claiming those would loop its own buttons back
 * into the app.
 *
 * Prebuild reapplies plugins to the `android/` folder already on disk, so the plugin first removes
 * any filter it added before: a staging prebuild after a production one leaves no link behind.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Expo loads app.json plugins with require(), so this file is CommonJS
const { withAndroidManifest } = require('expo/config-plugins');

const APP_LINK_HOST = 'liftinglogbook.com';
const APP_LINK_PATHS = ['/physique'];

/** True for an intent filter that points at the app's web host: the one this plugin adds. */
function isAppLinkFilter(filter) {
  return (filter.data ?? []).some((d) => d.$?.['android:host'] === APP_LINK_HOST);
}

/** Returns the manifest with the App Link filter on the main activity for production, and none otherwise. */
function applyAppLinks(manifest, appEnv) {
  const app = manifest.manifest.application?.[0];
  const main = app?.activity?.find((a) => a.$['android:name'] === '.MainActivity');
  if (!main) throw new Error('with-app-links: no .MainActivity in AndroidManifest.xml');
  main['intent-filter'] = (main['intent-filter'] ?? []).filter((f) => !isAppLinkFilter(f));
  if (appEnv === 'production') {
    main['intent-filter'].push({
      $: { 'android:autoVerify': 'true' },
      action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
      category: [
        { $: { 'android:name': 'android.intent.category.DEFAULT' } },
        { $: { 'android:name': 'android.intent.category.BROWSABLE' } },
      ],
      data: [
        { $: { 'android:scheme': 'https' } },
        { $: { 'android:host': APP_LINK_HOST } },
        ...APP_LINK_PATHS.map((p) => ({ $: { 'android:path': p } })),
      ],
    });
  }
  return manifest;
}

module.exports = (config) =>
  withAndroidManifest(config, (c) => {
    c.modResults = applyAppLinks(c.modResults, process.env.EXPO_PUBLIC_APP_ENV);
    return c;
  });
module.exports.applyAppLinks = applyAppLinks;
module.exports.APP_LINK_HOST = APP_LINK_HOST;
module.exports.APP_LINK_PATHS = APP_LINK_PATHS;
