# ADR-006: Dual Transport Layer — REST and GraphQL

**Status:** Not implemented. The API is REST only (amended 2026-12-05, see [Amendment](#amendment-2026-12-05-graphql-not-implemented))
**Date:** 2026-04-03
**Reviewed:** 2026-04-07
**Review outcome:** Pass with gaps — open items: [#40](https://github.com/merickvaughn/lifting-logbook/issues/40)
**Implementation status (2026-06-10):** REST transport implemented; **GraphQL transport not implemented** — the API is REST-only (no `@nestjs/graphql`, no resolvers, no schema in the codebase). The dual-transport *decision* stands as accepted design; the GraphQL half remains unbuilt. ([#40](https://github.com/merickvaughn/lifting-logbook/issues/40) closed the GraphQL *design* in ADR-015, not its implementation.) Surfaced by the 2026-06-08 architecture review ([#464](https://github.com/merickvaughn/lifting-logbook/issues/464)) and reconciled in [#495](https://github.com/merickvaughn/lifting-logbook/issues/495).

---

## Context

REST and GraphQL represent meaningfully different API design philosophies. REST is widely
understood, maps well to resource-oriented thinking, and is the dominant pattern in enterprise
APIs. GraphQL offers flexible querying, reduces over-fetching, and provides a strongly-typed
schema as a contract. Running both against the same domain logic allows a direct, empirical
comparison of the tradeoffs in a real application.

---

## Decision

Expose both a **REST API** and a **GraphQL API** from the same server, both backed by the same
core service layer.

```
/api/rest/v1/       ← REST endpoints (NestJS controllers or Express routes)
/api/graphql        ← GraphQL endpoint (NestJS @nestjs/graphql, code-first schema)
```

Both transports:
- Require authentication (JWT verified via `IAuthProvider`)
- Resolve the user's data store adapter via `IRepositoryFactory`
- Call core services from `packages/core`
- Never contain business logic

### REST Resource Design (initial)

```
GET    /api/rest/v1/training-maxes
PUT    /api/rest/v1/training-maxes

GET    /api/rest/v1/workouts/:cycleId/:weekId
POST   /api/rest/v1/workouts/:cycleId/:weekId/complete

GET    /api/rest/v1/cycles/:cycleId/dashboard
POST   /api/rest/v1/cycles

GET    /api/rest/v1/lift-records
POST   /api/rest/v1/lift-records
```

### GraphQL Schema (excerpt)

```graphql
type Query {
  trainingMaxes: [TrainingMax!]!
  workout(cycleId: ID!, weekId: ID!): Workout
  cycleDashboard(cycleId: ID!): CycleDashboard
  liftRecords(filter: LiftRecordFilter): [LiftRecord!]!
}

type Mutation {
  updateTrainingMaxes(input: [TrainingMaxInput!]!): [TrainingMax!]!
  startNewCycle(input: NewCycleInput!): CycleDashboard!
  recordLift(input: LiftRecordInput!): LiftRecord!
}
```

---

## Rationale

- **Empirical comparison:** Running both allows measurement of real differences: response
  payload size (GraphQL wins on over-fetch scenarios), query flexibility (GraphQL wins for
  nested data like workout → sets → lift records), operational simplicity (REST wins — no
  persisted queries, no N+1 tooling needed), caching (REST wins — HTTP caching is trivial;
  GraphQL requires Apollo Client or similar).
- **Portfolio breadth:** Demonstrates fluency with both paradigms and awareness of when each
  is appropriate.
- **Hexagonal architecture validates itself:** If the domain services are cleanly separated from
  the transport layer, adding GraphQL next to REST should require zero changes to core logic.
  This is a live demonstration of the pattern working.
- **NestJS supports both natively:** `@nestjs/graphql` with the code-first approach generates
  the SDL from TypeScript decorators on the same module structure used for REST controllers.

---

## Consequences

- Two API surfaces must be kept in sync as the domain evolves. In practice this means updating
  both controllers/resolvers when a new service operation is added.
- GraphQL requires attention to the **N+1 problem** for nested resolvers. DataLoader (batching)
  should be applied to any resolver that fetches related entities (e.g., fetching lift records
  for each workout in a list).
- REST versioning (`/v1/`) is handled via URL prefix. GraphQL versioning is handled via schema
  evolution (deprecation directives, additive changes). Both strategies should be documented.
- Clients (web, mobile) can choose which transport to use. The web app may use GraphQL for
  its flexible querying needs; the mobile app may prefer REST for simplicity and HTTP caching.

---

## Alternatives Considered

**REST only:** Lower maintenance surface. Appropriate for teams where GraphQL expertise is
limited. Ruled out because the explicit goal includes demonstrating both paradigms.

**GraphQL only:** Cleaner single contract. Ruled out because the explicit goal includes showing
what a REST migration looks like (the Express/NestJS legacy comparison serves a similar purpose).

**gRPC:** Relevant for internal service-to-service communication in microservice architectures.
Not appropriate here — this is a client-facing API for web and mobile clients that expect HTTP.

---

## Amendment (2026-12-05): GraphQL not implemented

**The API is REST only, and this ADR no longer describes a planned state.** Eight months after
this decision, `apps/api` has no `@nestjs/graphql` or other GraphQL dependency, no GraphQL module,
no resolvers and no schema. Every client goes through one REST contract: the request and
response types in `packages/types`, called through the typed client in `packages/api-client`,
which the web app uses today and which was made to run on React Native for the mobile app
([#1619](https://github.com/merickvaughn/lifting-logbook/issues/1619)).

Why it stays unbuilt:

- **No client needs it.** The Consequences above expected the web app to want GraphQL's flexible
  queries. It doesn't: its pages call REST endpoints shaped for them, and the mobile app will
  share the same client rather than a second contract.
- **The cost in Consequences is real and buys nothing yet.** A second surface means keeping
  controllers and resolvers in step, adding DataLoader batching
  ([ADR-015](ADR-015-graphql-dataloader-design.md)) and versioning two ways.
- **The portability point no longer needs it.** The ports and adapters in `apps/api/src/ports/`
  and `apps/api/src/adapters/` keep domain logic out of the transport, which is the
  transport-layer neutrality principle in `docs/README.md`; a second transport would show it again, not newly.

If GraphQL is wanted later, it needs a new ADR that names a client need. ADR-015 stays as the
design for its DataLoaders. This amendment was made in
[#1621](https://github.com/merickvaughn/lifting-logbook/issues/1621), from finding 23 of the
mobile-phase assessment in [#1617](https://github.com/merickvaughn/lifting-logbook/issues/1617).

---

## References

- [GraphQL Specification (October 2021)](https://spec.graphql.org/October2021/) — The normative GraphQL language and type system specification.
- [NestJS — GraphQL Quick Start](https://docs.nestjs.com/graphql/quick-start) — Documents the code-first approach using `@nestjs/graphql` and TypeScript decorators to generate the SDL.
- [graphql/dataloader](https://github.com/graphql/dataloader) — The batching and caching utility for solving the N+1 problem in nested GraphQL resolvers; referenced in the Consequences section.
- [Apollo Client — Documentation](https://www.apollographql.com/docs/react/) — The GraphQL client library referenced for client-side caching; cited in the REST vs. GraphQL caching comparison.
- [NestJS — Controllers (REST)](https://docs.nestjs.com/controllers) — NestJS REST controller documentation using `@Get`, `@Post`, and related decorators.
- [GitHub — The GitHub GraphQL API (September 2016)](https://github.blog/2016-09-14-the-github-graphql-api/) — GitHub's original announcement explaining why they built GraphQL v4 alongside REST v3; the canonical production example of dual transport at scale.
- [Shopify Engineering Blog](https://shopify.engineering/) — Documents Shopify's GraphQL-first API strategy alongside their maintained REST Admin API; covers the N+1 batching problem and query complexity scoring.
- [Case Study: Dual REST + GraphQL Transport](../case-studies.md#dual-rest--graphql-transport) — Empirical evidence from GitHub and Shopify on the operational burden of maintaining both transports, including the permanent-commitment risk and schema synchronization requirements.
