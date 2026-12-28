# @lifting-logbook/api

The Lifting Logbook REST API: NestJS on Fastify, backed by PostgreSQL through Prisma, with Clerk
authentication. It is REST only; the GraphQL transport in
[ADR-006](../../docs/adr/ADR-006-rest-and-graphql-dual-transport.md) was never built. The web app
calls it through [`@lifting-logbook/api-client`](../../packages/api-client), which is built to
run on React Native so the mobile app can use it too.

## Entry points

| # | Path | What it is |
|---|---|---|
| 1 | [`src/main.ts`](src/main.ts) | Bootstrap: starts OpenTelemetry ([`src/otel.ts`](src/otel.ts), which must stay the first import), then the Fastify app and its logger, and calls `configureApp`. Listens on `PORT`, default `3004` |
| 2 | [`src/configure-app.ts`](src/configure-app.ts) | `configureApp(app)`: the app-wide setup shared by `main.ts` and the specs, namely the multipart parser, the global exception filters, the validation pipe, route versioning (every route under `/v1/`), CORS and the rate limit. A new global setting goes here. A probe or webhook controller whose URL must not change sets `version: VERSION_NEUTRAL` and is listed in `configureApp`'s comment ([ADR-052](../../docs/adr/ADR-052-api-route-versioning.md)) |
| 2a | [`src/rate-limit.ts`](src/rate-limit.ts) | The rate limit `configureApp` registers: per verified user, or per client address for other requests, with `/health`, `/readyz` and `/version` exempt. Limits come from `API_RATE_LIMIT_USER_MAX`, `API_RATE_LIMIT_ADDRESS_MAX` and `API_RATE_LIMIT_WINDOW_MS`; a new probe path must be added to its `EXEMPT_PATHS` ([ADR-054](../../docs/adr/ADR-054-api-rate-limiting.md)) |
| 3 | [`src/app.module.ts`](src/app.module.ts) | Root module: Pino logging (with the header allowlist), and the feature modules |
| 4 | `src/<feature>/` | One folder per feature module, holding its controllers, services and DTOs, and for a large controller a use-case folder its controller calls, such as `programs/import-use-cases/`: `programs/`, `lifts/`, `custom-programs/`, `focus/`, `supplements/`, `snapshots/`, `data-export/`, `google-sheet/`, `user-settings/`, `health/` and others |
| 5 | [`src/ports/`](src/ports/) | The ports: one `I*Repository` (or provider) interface per data store or external service, the `IRepositoryFactory` bundle in `factory.ts`, and the injection tokens in `tokens.ts` |
| 6 | [`src/adapters/`](src/adapters/) | The adapters that implement the ports: `prisma/` (PostgreSQL, with row-level security), `in-memory/`, `clerk/` and `dev/` (auth), `llm/` (Anthropic and OpenAI-compatible), `google-sheets/` |
| 7 | [`src/adapters/factory/repository-factory.module.ts`](src/adapters/factory/repository-factory.module.ts) | Picks the repository factory: Prisma when `DATABASE_URL` is set, else `SYSTEM_DATABASE_URL`, else in-memory |
| 8 | [`prisma/`](prisma/) | `schema.prisma`, migrations and the seed (`seed.ts`) |
| 8a | [`metrics/`](metrics/) | SQL a person runs against the database to measure a PRD success metric, run with psql as [`docs/runbooks/prd-metrics.md`](../../docs/runbooks/prd-metrics.md) says; no app code imports it. Its tests are in `src/metrics/` (#2652) |
| 8b | [`src/seed/`](src/seed/) | `seed-plan.ts`, the staging seed plan shared by `prisma/seed.ts` and `seed-pr-database.job.ts`, which staging's `-migrate-pr` Cloud Run job runs to seed the mobile test account after each PR database reset (#3215) |
| 9 | [`src/common/filters/`](src/common/filters/) | The global exception filters `configureApp` registers: domain not-found and conflict errors, the request errors utils and services throw (`RequestError` in `src/ports/errors.ts`: invalid, not found, conflict and unavailable), and Prisma's transaction timeout, each sent as an `ApiErrorBody` with its `code` (ADR-053) |

Run it locally with `npm run dev -w @lifting-logbook/api`, after building the workspace libraries
(`npm run dev` at the repo root builds them first). With no `DATABASE_URL` it uses in-memory
repositories. See [`apps/web/README.md`](../web/README.md) for running it with the web app.

## Testing

```bash
npm test -w @lifting-logbook/api
npm run typecheck -w @lifting-logbook/api
npm run lint -w @lifting-logbook/api
```

Specs are `*.spec.ts` next to their source. `*.e2e.spec.ts` boot the app against in-memory
repositories; `*.db.e2e.spec.ts` run against a real Postgres that
[`jest.global-setup.js`](jest.global-setup.js) starts with Testcontainers, so Docker must be
running (`npm run test:db -w @lifting-logbook/api` runs only those). If Docker is down and the
change touches no database code, `LIFTING_SKIP_DB_E2E=1` skips them; see the root
[`CLAUDE.md`](../../CLAUDE.md) → Testing and [`docs/testing/e2e-coverage.md`](../../docs/testing/e2e-coverage.md).

A spec that needs a running app builds it with `createTestApp()` from
[`src/testing/create-test-app.ts`](src/testing/create-test-app.ts) (pass a module, or a compiled
`TestingModule` to override providers). It calls `configureApp`, so the spec runs with the same
filters, pipes and parsers as production. Don't register them by hand in a spec.

A DB test that runs a migration's statements one at a time gets them from
`migrationStatements('<migration name>')` in
[`src/testing/migration-statements.ts`](src/testing/migration-statements.ts). It splits the file
outside comments and quotes and sets the test lock timeout, so don't split a migration by hand.

The programs HTTP cases are written once, in
[`src/testing/programs-contract.ts`](src/testing/programs-contract.ts), and run against both
backends: `programs.e2e.spec.ts` (in-memory) and `programs.db.e2e.spec.ts` (Postgres). A new
programs case goes in the contract. It goes in one spec only when it can hold for one backend
alone, with a comment saying why.

A new endpoint needs an in-memory e2e test in the same PR.

## OpenAPI spec

[`openapi/v1.json`](openapi/v1.json) is the API's contract for clients outside the monorepo, the
mobile app among them: every `/v1` route with its parameters, request body, response and error
schemas, in OpenAPI 3.0.3 JSON. It is generated, never edited by hand
([ADR-055](../../docs/adr/ADR-055-generated-openapi-spec.md)):

```bash
npm run openapi -w @lifting-logbook/api         # regenerate after changing a route, DTO or contract type
npm run openapi:check -w @lifting-logbook/api   # what CI runs: fails if the committed file is stale
```

The generator in [`scripts/openapi/`](scripts/openapi/) builds the app with `configureApp` for the
routes and reads the schemas from the TypeScript types each handler takes and returns. Its path and
format are stable: tools that consume it (such as response validation, #1695) can rely on them.
A request DTO `implements` its request type from `@lifting-logbook/types`, so the DTO, the shared
type and `api-client`'s request body are checked against each other.

## Import rules

- **Workspace dependencies:** `@lifting-logbook/core` (including `@lifting-logbook/core/csv`; the
  API runs on Node, so `Buffer` is available) and `@lifting-logbook/types`. Never import from
  `apps/web` or `apps/mobile`.
- **Controllers and services depend on ports, not adapters.** They inject an interface from
  `src/ports/` by its token, and only `src/adapters/` imports Prisma, Clerk, the LLM SDKs or
  Google APIs ([ADR-002](../../docs/adr/ADR-002-ports-and-adapters.md)).
- **Domain logic belongs in `packages/core`**, so the web and mobile apps can share it.
- **Raw SQL is not traced automatically.** Wrap any `$queryRaw` or `$executeRaw` in a manual span
  ([ADR-024](../../docs/adr/ADR-024-prisma-otel-sdk-override.md)); the root `CLAUDE.md` →
  Observability lists the other logging and tracing rules.
