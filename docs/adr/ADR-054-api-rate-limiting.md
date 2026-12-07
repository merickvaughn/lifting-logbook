# ADR-054: Rate-Limit the API in the App, per User and per Address

**Status:** Accepted
**Date:** 2026-12-06
**Closes:** [#1693](https://github.com/merickvaughn/lifting-logbook/issues/1693) (part of [#1617](https://github.com/merickvaughn/lifting-logbook/issues/1617), finding 17)
**Related:** [ADR-034](ADR-034-edge-rate-limiting-client-errors.md) (the edge limit on the web app's `/api/client-errors`), [ADR-032](ADR-032-cloud-run-api-public-invoker.md) (the API is public), [ADR-050](ADR-050-mobile-client-architecture.md) (the mobile client calls the API directly), [ADR-053](ADR-053-api-error-body-and-codes.md) (the error body)

---

## Context

The API's Cloud Run service takes requests from anyone (`allUsers` invoker), and nothing
throttles it. ADR-034's Cloud Armor limit covers only one route of the web app. Once the mobile
client ships it calls the API directly, so a client that retries in a loop, or a leaked token,
could run up Cloud Run and Cloud SQL cost with nothing to stop it.

## Decision

The API limits requests in the app, with
[`@fastify/rate-limit`](https://github.com/fastify/fastify-rate-limit) registered in the shared
`configureApp` ([`apps/api/src/rate-limit.ts`](../../apps/api/src/rate-limit.ts)):

- A request whose bearer token verifies is counted against its **user id**. Any other request (a
  public route, a missing or bad token) is counted against the **client address**: the last
  `X-Forwarded-For` entry, which Cloud Run's front end appends and a client can't forge. An IPv6
  address is counted per /64, since one client usually holds a whole /64 and could otherwise
  pick a new address per request.
- The plugin runs as a Fastify `onRequest` hook, before Nest's `AuthGuard`, so it verifies the
  token itself. Keying on an unverified `sub` claim would let anyone spend another lifter's
  allowance. `AuthGuard` repeats the verify.
- A verify is local: Clerk checks the signature with the instance's PEM public key
  (`CLERK_JWT_KEY`, [#1753](https://github.com/merickvaughn/lifting-logbook/issues/1753)) and
  makes no network call, so a token with a made-up key id costs a signature check, not a call to
  Clerk. The adapter calls `verifyJwt` with the key rather than `verifyToken`'s `jwtKey` option,
  which caches a key per token key id and never evicts, so made-up key ids would grow memory
  without bound. The limiter skips the verify for a Google-signed identity token (`iss` is Google's),
  which the sheet-mirror task and the web server send and which never names a lifter. And once an
  address has had `addressMax` failed verifies in a window, the limiter stops verifying its
  tokens; its requests count against the address, already over its limit.
- `/health`, `/readyz` and `/version` are never limited: the deploy pipeline and uptime checks
  probe them.
- A request over the limit gets `429`, a `Retry-After` header and the ADR-053 body with code
  `rate-limited`, and is logged at `warn` with the user's keyed tag or the address, and the route
  pattern. The raw user id, the token and the body are never logged (the tag is the ADR-033
  amendment's `user_tag`, [#1759](https://github.com/merickvaughn/lifting-logbook/issues/1759)). The warning is logged once per key per window, not per
  rejected request, so a client retrying in a loop doesn't fill the logs. `Retry-After` is in
  the CORS `exposedHeaders`, so browser code can read it.
- Counters live in each instance's memory, up to 50,000 keys, the oldest dropped first. The
  plugin's default of 5,000 was few enough for a client cycling addresses to push a lifter's
  counter out and reset it.
- The plugin attaches to each matched route, so a request for an unknown path (a 404) and a CORS
  preflight are not counted. Both are cheap to answer, and preflights are cached for an hour.

| # | Variable | Default | Meaning |
|---|---|---|---|
| 1 | `API_RATE_LIMIT_USER_MAX` | 300 | Requests per window per user |
| 2 | `API_RATE_LIMIT_ADDRESS_MAX` | 120 | Requests per window per address, for unauthenticated requests |
| 3 | `API_RATE_LIMIT_WINDOW_MS` | 60000 | Window length |

A value that isn't a positive integer stops the API at startup rather than run without a limit.

### Where the defaults come from

Grafana has no read credential on the machine this was built on (the runbook's Mimir and Tempo
read tokens weren't set up), so the figures come from the same traffic in Cloud Run's request
logs, read with `gcloud logging read`, for 2026-11-06 to 2026-12-06, probes excluded:

| # | Environment | Requests | Busiest minute | 99th percentile of active minutes | Busiest 10 seconds |
|---|---|---|---|---|---|
| 1 | Production | 851 | 66 | 66 | 42 |
| 2 | Staging | 40,064 | 85 | 72 | 64 |

The request log has no user id, so these are per-service totals, which bound any one user's
rate from above. Staging's busiest minutes came from Google addresses, that is the web service's
server-side calls, most likely during the staging integration tests. 300 per user is 3.5 times
the busiest minute in either environment. The only public route besides the probes is the
supplement sheet-mirror task callback, whose Cloud Tasks queue dispatches at most one a second
(`infra/terraform/sheet-mirror.tf`), so 120 per address is twice that. Revisit both once Grafana
per-user rates are available.

## Alternatives rejected

**At the edge, with Cloud Armor.** Cloud Armor's rate-based rules attach only to a backend
service behind an external Application Load Balancer (ADR-034). The API has none: putting one in
front adds a load balancer's fixed monthly cost and a new URL for the clients. More to the point,
Cloud Armor can key on the address or a header's value but can't verify a token, so it can't
count per user: a Clerk session token changes every minute, and every lifter behind one carrier
address would share one limit.

**`@nestjs/throttler` as a guard after `AuthGuard`.** It would see the verified user without a
second verify, but a request with a bad token would be rejected by `AuthGuard` before the
throttler ran, so a flood of bad tokens would go unlimited, and the result would depend on the
order Nest happens to run global guards in.

**A shared store (Redis or Memorystore).** Counting in each instance's memory means the
effective limit is the per-instance limit times the instances running, up to 10 in production.
That is enough to stop a runaway client, which is the aim, and a shared store would add
infrastructure the app doesn't otherwise need.

## Consequences

- Every spec built with `createTestApp` runs with the limit on, at 1,000,000 a window, since
  the programs contract sends over 200 requests as one user. `rate-limit.e2e.spec.ts` passes
  small limits through the `rateLimit` option.
- The limits apply per instance, so a client spread across instances can exceed them by up to the
  instance count.
- A token is verified twice per request, which costs two signature checks and no call to Clerk
  (#1753).
- Behind a load balancer added later, the last `X-Forwarded-For` entry would no longer be the
  client: Google's external Application Load Balancer appends `<client>, <balancer>`, so every
  unauthenticated request would share the balancer's one bucket. Adding one (for Cloud Armor,
  say) means reading the second-to-last entry instead, and the same holds for any proxy of our
  own.

## References

- [`@fastify/rate-limit` — README](https://github.com/fastify/fastify-rate-limit#readme): options
  `keyGenerator`, `allowList`, `onExceeded`, `errorResponseBuilder`, and the `Retry-After` header.
- [RFC 6585 §4 — 429 Too Many Requests](https://www.rfc-editor.org/rfc/rfc6585#section-4) and
  [RFC 9110 §10.2.3 — Retry-After](https://www.rfc-editor.org/rfc/rfc9110#section-10.2.3).
- [Google Cloud Armor — Rate limiting overview](https://cloud.google.com/armor/docs/rate-limiting-overview):
  rate limits key on the address, a header or a cookie, and need a load balancer backend.
- [Cloud Run — HTTP headers and the `X-Forwarded-For` request header](https://cloud.google.com/run/docs/container-contract#request-headers).
- [Fastify — Hooks](https://fastify.dev/docs/latest/Reference/Hooks/): `onRequest` runs before the
  route handler, where Nest's guards run.
