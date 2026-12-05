# @lifting-logbook/api

The Lifting Logbook REST API: NestJS on Fastify, backed by PostgreSQL through Prisma, with Clerk
authentication. It is REST only; the GraphQL transport in
[ADR-006](../../docs/adr/ADR-006-rest-and-graphql-dual-transport.md) was never built. The web app
calls it through [`@lifting-logbook/api-client`](../../packages/api-client), which is built to
run on React Native so the mobile app can use it too.

## Entry points

| # | Path | What it is |
|---|---|---|
| 1 | [`src/main.ts`](src/main.ts) | Bootstrap: starts OpenTelemetry ([`src/otel.ts`](src/otel.ts), which must stay the first import), then the Fastify app, global filters and pipes, and CORS. Listens on `PORT`, default `3004` |
| 2 | [`src/app.module.ts`](src/app.module.ts) | Root module: Pino logging (with the header allowlist), and the feature modules |
| 3 | `src/<feature>/` | One folder per feature module, holding its controllers, services and DTOs: `programs/`, `lifts/`, `custom-programs/`, `focus/`, `supplements/`, `snapshots/`, `data-export/`, `google-sheet/`, `user-settings/`, `health/` and others |
| 4 | [`src/ports/`](src/ports/) | The ports: one `I*Repository` (or provider) interface per data store or external service, the `IRepositoryFactory` bundle in `factory.ts`, and the injection tokens in `tokens.ts` |
| 5 | [`src/adapters/`](src/adapters/) | The adapters that implement the ports: `prisma/` (PostgreSQL, with row-level security), `in-memory/`, `clerk/` and `dev/` (auth), `llm/` (Anthropic and OpenAI-compatible), `google-sheets/` |
| 6 | [`src/adapters/factory/repository-factory.module.ts`](src/adapters/factory/repository-factory.module.ts) | Picks the repository factory: Prisma when `DATABASE_URL` is set, else `SYSTEM_DATABASE_URL`, else in-memory |
| 7 | [`prisma/`](prisma/) | `schema.prisma`, migrations and the seed |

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

A new endpoint needs an in-memory e2e test in the same PR.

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
