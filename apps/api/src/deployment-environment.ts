/**
 * Resolve the deployment environment from DEPLOYMENT_ENVIRONMENT, which the deploy
 * sets on the api and web Cloud Run services (#1448). It falls back to NODE_ENV,
 * which the Helm values and the Cloud Run service spec also set per environment
 * (`production` / `staging`) on the api; locally both are unset, so we fall back
 * to `development`. Pure and exported so the resource attribute is unit-testable
 * without starting the SDK (#487 AC: "assertion that the resource attribute is set").
 *
 * apps/web/lib/deployment-environment.ts reads the same variable (separate
 * workspace) so the two services report the same environment, but never
 * NODE_ENV, which `next build` pins to `production`. Keep the trim and fallback
 * semantics the same in both.
 *
 * Kept out of otel.ts, which imports the OpenTelemetry SDK and every
 * auto-instrumentation: the health controller reads this, and importing otel.ts
 * from there loaded the whole SDK into every app the API specs boot, several
 * seconds per spec file on Windows (#2006). app-module-imports.spec.ts keeps
 * otel.ts out of AppModule's imports.
 */
export function resolveDeploymentEnvironment(
  value: string | undefined = process.env.DEPLOYMENT_ENVIRONMENT?.trim() ||
    process.env.NODE_ENV,
): string {
  return value && value.trim() !== '' ? value.trim() : 'development';
}
