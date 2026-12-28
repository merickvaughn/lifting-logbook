// The App Links config plugin (#3117), run on the manifest shape `expo prebuild` writes for Expo SDK 55.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the plugin is CommonJS, as Expo loads it
const { applyAppLinks, APP_LINK_HOST, APP_LINK_PATHS } = require('./plugins/with-app-links');
import appJson from './app.json';

type Filter = { $?: Record<string, string>; data?: { $: Record<string, string> }[] };

/** A fresh copy of the manifest prebuild writes: the launcher filter and the app's scheme filter. */
function prebuildManifest() {
  return {
    manifest: {
      application: [
        {
          activity: [
            {
              $: { 'android:name': '.MainActivity' },
              'intent-filter': [
                {
                  action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
                  category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
                },
                {
                  action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
                  data: [{ $: { 'android:scheme': 'liftinglogbook' } }],
                },
              ],
            },
          ],
        },
      ],
    },
  };
}

const filters = (m: ReturnType<typeof prebuildManifest>): Filter[] =>
  m.manifest.application[0].activity[0]['intent-filter'] as Filter[];
const appLinkFilters = (m: ReturnType<typeof prebuildManifest>) =>
  filters(m).filter((f) => f.data?.some((d) => d.$['android:host'] === APP_LINK_HOST));

describe('App Links plugin', () => {
  // spec: requirement-283
  it('claims only /physique on liftinglogbook.com, verified, in a production build', () => {
    const [filter] = appLinkFilters(applyAppLinks(prebuildManifest(), 'production'));
    expect(filter.$).toEqual({ 'android:autoVerify': 'true' });
    expect(filter.data).toEqual([
      { $: { 'android:scheme': 'https' } },
      { $: { 'android:host': 'liftinglogbook.com' } },
      { $: { 'android:path': '/physique' } },
    ]);
    // The app sends lifters to the web home page and workout pages, so claiming them would loop.
    expect(APP_LINK_PATHS).toEqual(['/physique']);
  });

  // spec: requirement-283
  it.each([['staging'], [undefined]])('adds no link to a %s build', (appEnv) => {
    expect(appLinkFilters(applyAppLinks(prebuildManifest(), appEnv))).toHaveLength(0);
  });

  it('keeps the launcher and scheme filters', () => {
    expect(filters(applyAppLinks(prebuildManifest(), 'production'))).toHaveLength(3);
  });

  it('removes the link when a staging prebuild follows a production one, and never doubles it', () => {
    const production = applyAppLinks(prebuildManifest(), 'production');
    expect(appLinkFilters(applyAppLinks(production, 'production'))).toHaveLength(1);
    expect(appLinkFilters(applyAppLinks(production, 'staging'))).toHaveLength(0);
  });

  it('is listed in app.json', () => {
    expect(appJson.expo.plugins).toContain('./plugins/with-app-links');
  });
});
