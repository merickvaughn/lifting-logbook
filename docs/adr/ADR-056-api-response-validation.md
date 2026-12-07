# ADR-056: Validate API Responses in the Client Against Shared zod Schemas

**Status:** Accepted
**Date:** 2026-12-06
**Issue:** [#1695](https://github.com/merickvaughn/lifting-logbook/issues/1695) (part of [#1617](https://github.com/merickvaughn/lifting-logbook/issues/1617), finding 20)
**Related:** [ADR-050](ADR-050-mobile-client-architecture.md) (mobile client), [ADR-052](ADR-052-api-route-versioning.md) (API versioning), [ADR-053](ADR-053-api-error-body-and-codes.md) (error body)

---

## Context

`packages/api-client` cast every response with `(await res.json()) as T`. When the server renamed
or dropped a field, the client got `undefined` with no error, and the screen showed a blank or a
`NaN`. The web app can ship a fix in minutes; a mobile build in a store can't, so the client must
fail at the boundary and say which route and field broke.

Both the client and the check must run on React Native's Hermes engine: no Node globals
([#1640](https://github.com/merickvaughn/lifting-logbook/issues/1640),
[#1619](https://github.com/merickvaughn/lifting-logbook/issues/1619)).

## Decision

1. **The schemas are zod schemas in `packages/types/src/response-schemas.ts`,** written by hand
   beside the response types. They use `zod/mini`, zod's tree-shakable build, so the web bundle
   carries only the validators it uses.
2. **Each schema is checked against its response type at compile time.** The inferred type and the
   interface must be assignable both ways, so a field added to, removed from or retyped in one of
   them alone fails `npm run typecheck`. The interfaces stay the source the API is written against.
3. **The client checks, and returns the body as sent.** `request`/`requestNullable` take an
   optional `ResponseCheck` (the route's template and its schema). A mismatch throws an
   `ApiResponseError` with `route`, `field` (a path such as `lifts[0].sets[2].reps`) and the
   problem. A match returns the parsed JSON unchanged, so a field the schema doesn't name yet
   still reaches the caller, and a new optional field on the server never breaks an old client.
4. **The error names types, never values.** A response can carry the lifter's notes, so the
   message says `expected number, got string`, not what was received.
5. **The consumer reports it.** `ApiClientConfig.onInvalidResponse` is called before the throw. The
   browser client passes it to `logClientError`, with the route and field as context and no body.
6. **The API's contract suite asserts its real responses match.** `programs-contract.ts` runs each
   covered route's response through the same schema, on the in-memory and the Postgres backends,
   so a server change that would fail the client fails the API's tests first.
7. **Coverage starts with the logging path:** lift records, the workout, training maxes and their
   history. [#1754](https://github.com/merickvaughn/lifting-logbook/issues/1754) covers the rest.

## Alternatives considered

- **Generate validators from the OpenAPI spec** that [#1660](https://github.com/merickvaughn/lifting-logbook/issues/1660)
  produces. One source for the docs, the CI drift check and the client would be the end state, but
  the spec isn't merged, a generator adds a build step to `packages/types`, and the generated code's
  runtime (often `ajv`, which compiles with `new Function`) needs checking on Hermes. A
  hand-written schema checked against the TypeScript type has no build step and can't drift from
  the type either. If the spec later becomes the source, the schemas can be generated into the
  same file and the client won't change.
- **Hand-written type guards** in `packages/api-client`, with no dependency. They'd need the same
  field-path reporting written by hand for every shape, and nothing would tie them to the types.
- **Full zod (`zod` rather than `zod/mini`).** The chained API reads better, but it isn't
  tree-shakable, and the browser bundle would carry all of it for eight schemas.
- **Strip or strict objects.** Returning zod's parsed output would drop a field the schema doesn't
  name, so the schema would have to be updated before the client could read a new field; a strict
  object would reject a server that adds one. Checking and returning the body as sent avoids both.

## Consequences

- A change to a covered response type needs the same change to its schema, or the types package
  doesn't compile.
- `packages/types` depends on `zod` (4.x). Expo pulls zod 3 for its CLI, so npm installs zod 4 under
  `packages/types/node_modules`.
- A covered route that sends a field the client misreads now throws instead of rendering a blank.
  The web reports it through `logClientError`; a page shows its usual error state.
- Validation runs on every covered response. On the largest, the lift-records list (one
  macrocycle's sets), it costs about 2.4 times the `JSON.parse` of the same body: 0.5 ms for 200
  sets and 2.2 ms for 1,000 on Node 24 on a desktop CPU. Hermes is slower than V8, so a phone may
  take several times that.

## References

- [Zod 4 — Zod Mini](https://zod.dev/packages/mini) — the tree-shakable build the schemas use.
- [Zod 4 — Basic usage, `safeParse`](https://zod.dev/basics) — the check that returns issues instead of throwing.
- [OpenAPI Specification 3.1](https://spec.openapis.org/oas/v3.1.0) — the generated-validators alternative (#1660).
- [Hermes — Language features](https://github.com/facebook/hermes/blob/main/doc/Features.md) — the engine the client must run on.
