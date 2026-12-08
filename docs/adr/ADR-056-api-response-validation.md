# ADR-056: Validate API Responses in the Client Against Shared zod Schemas

**Status:** Accepted
**Date:** 2026-12-06
**Issue:** [#1695](https://github.com/merickvaughn/lifting-logbook/issues/1695) (part of [#1617](https://github.com/merickvaughn/lifting-logbook/issues/1617), finding 20)
**Related:** [ADR-050](ADR-050-mobile-client-architecture.md) (mobile client), [ADR-052](ADR-052-api-route-versioning.md) (API versioning), [ADR-053](ADR-053-api-error-body-and-codes.md) (error body), [ADR-055](ADR-055-generated-openapi-spec.md) (OpenAPI spec)

---

## Context

`packages/api-client` cast every response with `(await res.json()) as T`. When the server renamed
or dropped a field, the client got `undefined` with no error, and the screen showed a blank or a
`NaN`. The web app can ship a fix in minutes; a mobile build in a store can't, so the client must
notice at the boundary and say which route and field broke.

Both the client and the check must run on React Native's Hermes engine: no Node globals
([#1640](https://github.com/merickvaughn/lifting-logbook/issues/1640),
[#1619](https://github.com/merickvaughn/lifting-logbook/issues/1619)).

## Decision

1. **The schemas are zod schemas in `packages/types/src/response-schemas.ts`,** written by hand
   beside the response types, using `zod/mini`. They're published as their own entry,
   `@lifting-logbook/types/response-schemas`, so code that imports a type or a constant from
   `@lifting-logbook/types` doesn't load zod. The package compiles to CommonJS, so a bundler
   can't drop an unused re-export from the main entry.
2. **Each schema is checked against its response type at compile time.** The inferred type and the
   interface must be assignable both ways, so a field added to, removed from or retyped in one of
   them alone fails `npm run typecheck`. The interfaces stay the source the API is written against.
3. **The client checks, and returns the body as sent.** `request`/`requestNullable` take an
   optional `ResponseCheck` (the route's template and its schema). A mismatch is an
   `ApiResponseError` with `route`, `field` (a path such as `lifts[0].sets[2].reps`) and the
   problem. A match returns the parsed JSON unchanged, so a field the schema doesn't name yet still
   reaches the caller, and a new optional field on the server never breaks an old client.
4. **A read throws; a write reports.** A GET that doesn't match throws the error. A POST or PATCH
   has already been saved by the server when its response arrives: throwing would make the form
   show a saved set as failed and invite a retry with edited values that the API rejects as a
   conflict. So a write's mismatch is reported and the body returned, and the next read of the
   same data throws if the client can't use it.
5. **The error names types, never values.** A response can carry the lifter's notes, so the
   message says `expected number, got string`, not what was received.
6. **The consumer reports it, once.** `ApiClientConfig.onInvalidResponse` is called with every
   mismatch, read or write. In the web app:
   - the browser client passes it to `logClientError` under `invalidApiResponse`, with the route
     and field as context and no body. `logClientError` skips an `ApiResponseError` passed under
     any other operation, so a form's own catch doesn't report it a second time;
   - the server client (`apps/web/lib/api.ts`), which reads most of the logging path in server
     components and actions, logs it and records an `api.response.invalid` ERROR span with the
     route and field.
7. **The API's contract suite asserts its real responses match.** `programs-contract.ts` runs each
   covered route's response through the same schema, on the in-memory and the Postgres backends,
   so a server change that would fail the client fails the API's tests first.
8. **Coverage starts with the logging path:** lift records, the workout, training maxes and their
   history. [#1754](https://github.com/merickvaughn/lifting-logbook/issues/1754) covers the rest.

## Alternatives considered

- **Validate against the OpenAPI spec** that [ADR-055](ADR-055-generated-openapi-spec.md)
  generates. It merged while this work was in review, and it's generated from the same
  `packages/types` interfaces these schemas are checked against, so it adds no second source of
  truth. Using it at runtime would mean shipping the spec (all routes, not eight) to every client
  and a JSON Schema validator; the common one, `ajv`, compiles validators with `new Function`,
  which needs checking on Hermes, and precompiling them adds a build step. If a later change wants
  the spec as the source, schemas can be generated into the same entry and the client won't
  change.
- **Hand-written type guards** in `packages/api-client`, with no dependency. They'd need the same
  field-path reporting written by hand for every shape, and nothing would tie them to the types.
- **Full zod (`zod` rather than `zod/mini`).** The chained API reads better. `zod/mini` is the
  smaller build zod publishes for code that ships to clients; the difference for these eight
  schemas wasn't measured.
- **Strip or strict objects.** Returning zod's parsed output would drop a field the schema doesn't
  name, so the schema would have to be updated before the client could read a new field; a strict
  object would reject a server that adds one. Checking and returning the body as sent avoids both.
- **Throw on a write as well.** Simpler and uniform, but it reports a saved change as a failure;
  see decision 4.

## Consequences

- A change to a covered response type needs the same change to its schema, or the types package
  doesn't compile.
- `packages/types` depends on `zod` (4.x), through the `response-schemas` entry only. Expo pulls
  zod 3 for its CLI, so npm installs zod 4 under `packages/types/node_modules`.
- A covered read whose response the client misreads now throws instead of rendering a blank, and
  the page shows its usual error state. A covered write whose response it misreads succeeds as
  before, and the mismatch reaches only the report.
- A client with no `onInvalidResponse` (the mobile app doesn't use `createApiClient` yet) still
  throws on a read but says nothing about a write's mismatch.
- Validation runs on every covered response. On the largest, the lift-records list (one
  macrocycle's sets), it costs about 2.4 times the `JSON.parse` of the same body: 0.5 ms for 200
  sets and 2.2 ms for 1,000 on Node 24 on a desktop CPU. Hermes is slower than V8, so a phone may
  take several times that.

## References

- [Zod 4 — Zod Mini](https://zod.dev/packages/mini) — the build the schemas use.
- [Zod 4 — Basic usage, `safeParse`](https://zod.dev/basics) — the check that returns issues instead of throwing.
- [OpenAPI Specification 3.1](https://spec.openapis.org/oas/v3.1.0) — the spec-based alternative (ADR-055).
- [Node.js — Package entry points (`exports`)](https://nodejs.org/api/packages.html#package-entry-points) — the subpath the schemas are published under.
- [Hermes — Language features](https://github.com/facebook/hermes/blob/main/doc/Features.md) — the engine the client must run on.
