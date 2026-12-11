/**
 * Which deployed environment a build talks to (ADR-050 decision 2). Both values are public: the API
 * URL is a Cloud Run service open to all callers, which checks the Clerk token itself, and a Clerk
 * publishable key is published on every sign-in page. Secrets never go here.
 *
 * `EXPO_PUBLIC_APP_ENV` picks the environment when the bundle is built (Expo inlines
 * `EXPO_PUBLIC_*` variables, https://docs.expo.dev/guides/environment-variables/); with none set, a
 * build talks to staging. Production is added once its Clerk instance is checked for native sign-in.
 */
export interface AppConfig {
  /** The API's base URL, without a trailing slash. */
  apiUrl: string;
  clerkPublishableKey: string;
}

export const ENVIRONMENTS = {
  staging: {
    apiUrl: 'https://lifting-logbook-stg-api-mn3pkptvma-uc.a.run.app',
    clerkPublishableKey: 'pk_test_Y2xlYXItZWxlcGhhbnQtMTMuY2xlcmsuYWNjb3VudHMuZGV2JA',
  },
} as const satisfies Record<string, AppConfig>;

export type AppEnv = keyof typeof ENVIRONMENTS;

export const DEFAULT_APP_ENV: AppEnv = 'staging';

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
