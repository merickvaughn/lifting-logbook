/**
 * Which deployed environment a build talks to (ADR-050 decision 2). Its values are public: the API
 * URL is a Cloud Run service open to all callers, which checks the Clerk token itself, and a Clerk
 * publishable key is published on every sign-in page. Secrets never go here.
 *
 * `EXPO_PUBLIC_APP_ENV` picks the environment when the bundle is built (Expo inlines
 * `EXPO_PUBLIC_*` variables, https://docs.expo.dev/guides/environment-variables/); with none set, a
 * build talks to staging; `EXPO_PUBLIC_APP_ENV=production` builds one for production.
 */
export interface AppConfig {
  /** The API's base URL, without a trailing slash. */
  apiUrl: string;
  /** The web app's base URL, without a trailing slash, for pages the app doesn't have yet (#2277). */
  webUrl: string;
  clerkPublishableKey: string;
}

export const ENVIRONMENTS = {
  staging: {
    apiUrl: 'https://lifting-logbook-stg-api-mn3pkptvma-uc.a.run.app',
    webUrl: 'https://lifting-logbook-stg-web-mn3pkptvma-uc.a.run.app',
    clerkPublishableKey: 'pk_test_Y2xlYXItZWxlcGhhbnQtMTMuY2xlcmsuYWNjb3VudHMuZGV2JA',
  },
  // The production Cloud Run API service, and the key on the production web app's sign-in page
  // (Frontend API clerk.liftinglogbook.com, Native API on, #2100).
  production: {
    apiUrl: 'https://lifting-logbook-prod-api-fvijrjuzmq-uc.a.run.app',
    webUrl: 'https://liftinglogbook.com',
    clerkPublishableKey: 'pk_live_Y2xlcmsubGlmdGluZ2xvZ2Jvb2suY29tJA',
  },
} as const satisfies Record<string, AppConfig>;

export type AppEnv = keyof typeof ENVIRONMENTS;

export const DEFAULT_APP_ENV: AppEnv = 'staging';

/**
 * Names the environment a release bundle was built for in one string, so the release build can read
 * it back from the packaged bundle (scripts/apk-bundle-env.js, #3102). The API URLs can't tell,
 * since ENVIRONMENTS puts every environment's URLs in every bundle. The release script sets it with
 * EXPO_PUBLIC_APP_ENV, from the same value; it is a variable of its own because Hermes keeps a
 * string built here from two parts as two strings. Unset outside release builds.
 */
export const BUNDLE_APP_ENV_MARKER = process.env.EXPO_PUBLIC_APP_ENV_MARKER;

/** The environment named by `appEnv`, or staging when it is unset. An unknown name throws. */
export function resolveConfig(appEnv: string | undefined = process.env.EXPO_PUBLIC_APP_ENV): AppConfig {
  const name = appEnv || DEFAULT_APP_ENV;
  if (!Object.hasOwn(ENVIRONMENTS, name)) {
    throw new Error(
      `EXPO_PUBLIC_APP_ENV is "${name}", which is not an environment. Use one of: ${Object.keys(ENVIRONMENTS).join(', ')}.`,
    );
  }
  return ENVIRONMENTS[name as AppEnv];
}
