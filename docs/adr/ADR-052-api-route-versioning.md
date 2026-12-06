# ADR-052: API Route Versioning — `/v1/` URI Versions Set in `configureApp`

**Status:** Accepted
**Date:** 2026-12-06
**Issue:** [#1658](https://github.com/merickvaughn/lifting-logbook/issues/1658) (part of [#1617](https://github.com/merickvaughn/lifting-logbook/issues/1617), finding 6); follow-up [#1709](https://github.com/merickvaughn/lifting-logbook/issues/1709)
**Related:** [ADR-050](ADR-050-mobile-client-architecture.md) (mobile client architecture), [ADR-006](ADR-006-rest-and-graphql-dual-transport.md) (REST, no GraphQL), [ADR-028](ADR-028-web-runtime-public-config.md) (the browser calls the API directly)

---

## Context

Until #1658 the API's paths carried no version: `GET /programs/:program/training-maxes`. The web
app is the only client, and it ships with the API, so a breaking change to a response shape was
safe as long as both changed in one release.

A native mobile app ([ADR-050](ADR-050-mobile-client-architecture.md)) ends that. Users keep an
installed build for months, and an app-store release can't force them to upgrade. Every request
and response shape a shipped build depends on is then fixed for as long as that build is in use.
Without a version in the path, there is no way to change an endpoint for new clients while old
builds keep working, so this has to be in place before the first store release.

## Decision

### 1. URI versioning, `/v1/`, applied in `configureApp`

Every route is served under `/v<N>/`, using Nest's URI versioning
(`app.enableVersioning({ type: VersioningType.URI, ... })`). It's set in
`apps/api/src/configure-app.ts`, which `main.ts` and every spec's `createTestApp` call, so
production and tests serve the same paths. The current version is `API_VERSION = '1'`.

A global prefix (`app.setGlobalPrefix('v1')`) would give the same URLs today, but it can't serve
one route at two versions. Nest's URI versioning can: a controller or handler declares
`@Version('1')` or `@Version('2')`, and unchanged routes answer at both.

**Version-neutral routes.** These keep their unversioned URLs, by `version: VERSION_NEUTRAL` on
the controller, because callers outside the clients hold them and they don't change shape:

| # | Path | Controller | Who calls it |
|---|---|---|---|
| 1 | `/health`, `/readyz`, `/version` | `health/health.controller.ts` | Cloud Run and GKE probes, deploy smoke tests, the web app's `/api/health` |
| 2 | `/internal/supplement-sheet-mirror` | `supplement-sheet-mirror/supplement-sheet-mirror.controller.ts` | Cloud Tasks; a queued task keeps the URL it was created with |

`configureApp` lists the same exceptions in a comment. A new probe or webhook path is added to
both.

**Clients.** `packages/api-client` prefixes every request path with `API_PATH_PREFIX = '/v1'`, so
the web app (server and browser) and, later, the mobile app speak one version through one
constant. The Playwright mock API (`apps/web/e2e/mock-api.mjs`) answers only `/v1/` paths, apart
from its own `/__reset`, so a caller that skips the prefix fails in e2e.

### 2. When a new version is cut

A change stays in the current version when every shipped client keeps working:

- a new endpoint;
- a new field in a response;
- a new optional request field or query parameter.

A change needs a new version when a shipped client could break:

- removing or renaming a response field, or changing its type, unit or meaning;
- making a request field required, or rejecting a value that was accepted;
- changing a status code a client acts on, or the error body's shape;
- removing an endpoint or changing its path or method.

To cut version 2, set `defaultVersion` to `['1', '2']`, so unchanged routes answer at both. A
changed route gets two handlers, `@Version('1')` with the old shape and `@Version('2')` with the
new one, sharing the service. The web app moves to `/v2` in the same release (it deploys with the
API); the mobile app moves in its next store build.

### 3. How long an old version is kept

A version is kept while a supported mobile build still calls it: at least 180 days after the
first store release that speaks the next version, and until the API's request logs (Loki, the
`req.url` of `nestjs-pino`'s request lines) show no `/v<old>/` traffic for 30 days, or the app
enforces a minimum build that no longer uses it. Removing a version is its own PR, which says
which of these held. The 180 and 30 days are a starting heuristic, not a measured figure;
revisit them once the store release shows real upgrade rates.

### 4. Unversioned paths during the web deploy window

When this ships, the API also serves each route at its old unversioned path
(`defaultVersion: [API_VERSION, VERSION_NEUTRAL]`). A coordinated web + API deploy doesn't make
that unnecessary: the browser calls the API directly (ADR-028), so a tab opened before the deploy
keeps its old bundle and calls unversioned paths until it reloads. Production deploys the API
before the web app, so new web code never calls an API without `/v1`.

The unversioned copy is removed 7 days after the production deploy, in
[#1709](https://github.com/merickvaughn/lifting-logbook/issues/1709). Seven days is a heuristic
for how long a tab stays open without a reload, not a measured figure. Most API specs still
inject unversioned paths until then; `apps/api/src/api-versioning.e2e.spec.ts` covers `/v1`, and
#1709 moves the rest.

## Consequences

- A mobile build keeps working while the API changes, as long as breaking changes go to a new
  version.
- Each version kept doubles the handlers for the routes that changed, and both need tests.
- Rolling the API back to a build from before #1658 while the web app stays current would break
  the web app, which then calls `/v1`. Roll both back together.
- Staging deploys the API and web in parallel jobs, so for a minute a new web build can reach an
  API without `/v1`. The staging integration tests run after both deploys, so they aren't
  affected.

## Alternatives considered

1. **Global prefix (`setGlobalPrefix('v1')`).** Same URLs, but no way to serve a changed route at
   two versions. Rejected.
2. **Header or media-type versioning** (`Accept: application/vnd.lifting-logbook.v1+json`, or a
   custom header). Keeps URLs stable, but the version isn't visible in logs, traces or a pasted
   URL, and caches and the Cloud Run request logs don't split on it. Rejected.
3. **Date-based versions, as Stripe uses.** Suits many third-party integrators pinned to a date.
   This API has two first-party clients, so whole-number versions are enough. Rejected.
4. **No unversioned window; rely on the coordinated deploy.** Breaks open browser tabs for the
   minutes to days until they reload. Rejected for the 7-day window in decision 4.

## References

- [NestJS — Versioning](https://docs.nestjs.com/techniques/versioning): URI versioning,
  `defaultVersion`, `VERSION_NEUTRAL` and per-route `@Version`.
- [Google AIP-185 — API Versioning](https://google.aip.dev/185): a major version in the path,
  and what counts as a breaking change.
- [Stripe — Versioning](https://docs.stripe.com/api/versioning): the date-based alternative.
