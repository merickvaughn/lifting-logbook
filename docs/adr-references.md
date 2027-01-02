# ADR Reference Index

Consolidated list of all external sources cited across the Architecture Decision Records.
Each entry links back to the ADR where it is discussed and provides a brief description of why the source is relevant.

---

## Architectural Patterns

| Source | Cited In | Relevance |
|---|---|---|
| [Alistair Cockburn — Hexagonal Architecture (2005)](https://alistair.cockburn.us/hexagonal-architecture/) | [ADR-002](adr/ADR-002-ports-and-adapters.md) | Origin of the Ports and Adapters pattern; the port/adapter vocabulary and dependency rule used throughout the codebase come from here. |
| [Robert C. Martin — The Clean Architecture (2012)](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html) | [ADR-002](adr/ADR-002-ports-and-adapters.md) | Generalises the dependency inversion principle into the "dependency rule": source-code dependencies must point inward toward higher-level policy. |
| [Martin Fowler — Inversion of Control Containers and the Dependency Injection Pattern](https://martinfowler.com/articles/injection.html) | [ADR-002](adr/ADR-002-ports-and-adapters.md), [ADR-011](adr/ADR-011-api-server-nestjs-and-express.md) | Background on constructor injection and IoC containers; directly relevant to how NestJS wires adapters to ports. |

---

## Monorepo Tooling

| Source | Cited In | Relevance |
|---|---|---|
| [Turborepo — Getting Started](https://turbo.build/repo/docs) | [ADR-001](adr/ADR-001-monorepo-structure.md) | Official Turborepo docs; covers caching model, pipeline configuration, and workspace setup. |
| [Turborepo — `turbo prune`](https://turbo.build/repo/docs/reference/prune) | [ADR-001](adr/ADR-001-monorepo-structure.md), [ADR-022](adr/ADR-022-monorepo-docker-build-strategy.md) | Pruning the monorepo for Docker builds; ADR-022 records why this approach was abandoned in favour of copying the full repo. |
| [Turborepo — Docker guide](https://turbo.build/repo/docs/guides/tools/docker) | [ADR-022](adr/ADR-022-monorepo-docker-build-strategy.md) | Canonical Turborepo Docker build guide; documents the `turbo prune --docker` pattern and its assumptions about workspace layout. |
| [Docker — Configure BuildKit, registry mirror](https://docs.docker.com/build/buildkit/configure/#registry-mirror) | [ADR-022](adr/ADR-022-monorepo-docker-build-strategy.md) | The `mirror.gcr.io` mirror for `docker.io` that `.github/actions/setup-buildx` sets |
| [Docker — Custom Dockerfile syntax](https://docs.docker.com/build/buildkit/frontend/) | [ADR-022](adr/ADR-022-monorepo-docker-build-strategy.md) | BuildKit's built-in Dockerfile support, used since the `# syntax` lines were removed |
| [Google Cloud — Pull cached Docker Hub images](https://cloud.google.com/artifact-registry/docs/pull-cached-dockerhub-images) | [ADR-022](adr/ADR-022-monorepo-docker-build-strategy.md) | What `mirror.gcr.io` caches and how to use it |
| [npm workspaces — Hoisting behaviour](https://docs.npmjs.com/cli/v10/using-npm/workspaces#installing-workspaces) | [ADR-022](adr/ADR-022-monorepo-docker-build-strategy.md) | Documents when npm hoists workspace packages to root `node_modules` vs. leaving them in workspace-local `node_modules`; explains why the runner stage must copy both locations. |
| [npm Workspaces](https://docs.npmjs.com/cli/v10/using-npm/workspaces) | [ADR-001](adr/ADR-001-monorepo-structure.md) | The npm workspace protocol enabling `"@logbook/core": "*"` inter-package references. |
| [Nx — Getting Started](https://nx.dev/getting-started/intro) | [ADR-001](adr/ADR-001-monorepo-structure.md) | Primary alternative to Turborepo; ruled out as over-configured for this scale. |

---

## API Server

| Source | Cited In | Relevance |
|---|---|---|
| [NestJS — Documentation](https://docs.nestjs.com) | [ADR-006](adr/ADR-006-rest-and-graphql-dual-transport.md), [ADR-011](adr/ADR-011-api-server-nestjs-and-express.md) | Official NestJS docs; covers modules, providers, controllers, guards, interceptors, and exception filters. |
| [NestJS — Dependency Injection](https://docs.nestjs.com/fundamentals/dependency-injection) | [ADR-011](adr/ADR-011-api-server-nestjs-and-express.md) | The DI container mechanics (`@Injectable`, `@Inject`) that replace Express's manual wiring. |
| [NestJS — Performance (Fastify adapter)](https://docs.nestjs.com/techniques/performance) | [ADR-011](adr/ADR-011-api-server-nestjs-and-express.md) | Documents the `FastifyAdapter`; explains the platform-agnostic adapter API and how to swap from the default Express adapter. |
| [NestJS — GraphQL (Code First)](https://docs.nestjs.com/graphql/quick-start) | [ADR-006](adr/ADR-006-rest-and-graphql-dual-transport.md), [ADR-011](adr/ADR-011-api-server-nestjs-and-express.md) | Code-first approach using TypeScript decorators to generate the GraphQL SDL alongside REST controllers in the same module. |
| [Fastify — Documentation](https://fastify.dev/docs/latest/) | [ADR-011](adr/ADR-011-api-server-nestjs-and-express.md) | The underlying HTTP framework; covers request/response lifecycle, plugins, and schema-based validation. |
| [Fastify — Benchmarks](https://fastify.dev/benchmarks/) | [ADR-011](adr/ADR-011-api-server-nestjs-and-express.md) | Benchmark data supporting the ~2× throughput advantage over Express cited in the Rationale. |
| [Express.js — Routing](https://expressjs.com/en/guide/routing.html) | [ADR-011](adr/ADR-011-api-server-nestjs-and-express.md) | The manual routing approach (`app.get()`) used in the legacy `apps/api-legacy` implementation. |

---

## Transport Layer (REST + GraphQL)

| Source | Cited In | Relevance |
|---|---|---|
| [GraphQL Specification (October 2021)](https://spec.graphql.org/October2021/) | [ADR-006](adr/ADR-006-rest-and-graphql-dual-transport.md) | Normative language and type system specification for GraphQL. |
| [graphql/dataloader — README](https://github.com/graphql/dataloader#readme) | [ADR-006](adr/ADR-006-rest-and-graphql-dual-transport.md), [ADR-015](adr/ADR-015-graphql-dataloader-design.md) | The batching and caching utility for solving the N+1 problem in nested GraphQL resolvers; ADR-015 documents the required per-request instantiation pattern. |
| [Apollo Client — Documentation](https://www.apollographql.com/docs/react/) | [ADR-006](adr/ADR-006-rest-and-graphql-dual-transport.md) | GraphQL client library referenced in the REST vs. GraphQL caching comparison. |
| [NestJS — Injection Scopes](https://docs.nestjs.com/fundamentals/injection-scopes) | [ADR-015](adr/ADR-015-graphql-dataloader-design.md) | Documents `Scope.REQUEST`, scope propagation up the dependency tree, and the performance implications of request-scoped providers; the mechanism used to enforce per-request DataLoader lifecycle. |

---

## Authentication

| Source | Cited In | Relevance |
|---|---|---|
| [RFC 6749 — OAuth 2.0 Authorization Framework](https://datatracker.ietf.org/doc/html/rfc6749) | [ADR-005](adr/ADR-005-authentication-strategy.md) | Core OAuth 2.0 specification; defines the authorisation code flow used by Clerk and Auth0. |
| [OpenID Connect Core 1.0](https://openid.net/specs/openid-connect-core-1_0.html) | [ADR-005](adr/ADR-005-authentication-strategy.md) | OIDC identity layer on top of OAuth 2.0; defines the ID token, `sub` claim, and UserInfo endpoint. |
| [RFC 7636 — PKCE](https://datatracker.ietf.org/doc/html/rfc7636) | [ADR-005](adr/ADR-005-authentication-strategy.md) | Proof Key for Code Exchange; prevents authorisation code interception in mobile and SPA flows. |
| [OASIS SAML 2.0 Core Specification](https://docs.oasis-open.org/security/saml/v2.0/saml-core-2.0-os.pdf) | [ADR-005](adr/ADR-005-authentication-strategy.md) | Enterprise SSO standard referenced in Future Considerations for B2B extension scenarios. |
| [Clerk — Documentation](https://clerk.com/docs) | [ADR-005](adr/ADR-005-authentication-strategy.md) | Official Clerk docs; covers Next.js SDK, JWT verification, and organisation/session management. |
| [Clerk — Next.js SDK](https://clerk.com/docs/references/nextjs/overview) | [ADR-007](adr/ADR-007-nextjs-app-router-web-frontend.md) | The `@clerk/nextjs` middleware-based auth integration for the App Router. |
| [Auth0 — Documentation](https://auth0.com/docs) | [ADR-005](adr/ADR-005-authentication-strategy.md) | Official Auth0 docs; the primary alternative to Clerk. |
| [Google Identity — Using OAuth 2.0 for Web Server Applications](https://developers.google.com/identity/protocols/oauth2/web-server) | [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | The web server flow the sheet mirror links with: offline access, `prompt=consent`, `state`, granular consent, and the token and revoke endpoints (#1380). |
| [Google Identity — Refresh token expiration](https://developers.google.com/identity/protocols/oauth2#expiration) | [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | Why a link can need re-linking: six months unused, revocation, 100 tokens per account, and the 7-day expiry in Testing status (#1380). |
| [Google Identity — OAuth 2.0 for iOS & Desktop Apps (PKCE)](https://developers.google.com/identity/protocols/oauth2/native-app) | [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | Google's PKCE parameters on the same endpoints, used by the confidential web client too (#1380). |
| [Google Identity — OAuth 2.0 best practices](https://developers.google.com/identity/protocols/oauth2/resources/best-practices) | [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | Incremental authorization, the narrowest scope, encrypted token storage and revoking tokens no longer needed (#1380). |
| [Google Workspace — Choose Google Drive API scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), [Choose Google Sheets API scopes](https://developers.google.com/workspace/sheets/api/scopes) | [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | `drive.file` is non-sensitive and per-file; `spreadsheets` is sensitive and `drive` restricted, the scopes rejected (#1380). |
| [Google Cloud — Manage app audience](https://support.google.com/cloud/answer/15549945), [Brand verification](https://support.google.com/cloud/answer/13464321), [OAuth app verification](https://support.google.com/cloud/answer/13463073) | [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | Testing status and its limits, and the brand verification production needs (#1380). |
| [Clerk — Google social connection](https://clerk.com/docs/authentication/social-connections/google), [`getUserOauthAccessToken()`](https://clerk.com/docs/reference/backend/user/get-user-oauth-access-token) | [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | Holding the Google grant in Clerk, the alternative rejected (#1380). |
| [Clerk — How Clerk works](https://clerk.com/docs/guides/how-clerk-works/overview), [Next.js — `redirects`](https://nextjs.org/docs/app/api-reference/config/next-config-js/redirects) | [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | The session cookie is host-only, so `www` redirects to the bare domain with a host-matched 308 and production registers one OAuth redirect URI (#1436). |
| [RFC 6749 — OAuth 2.0](https://www.rfc-editor.org/rfc/rfc6749), [RFC 7636 — PKCE](https://www.rfc-editor.org/rfc/rfc7636), [RFC 7009 — Token Revocation](https://www.rfc-editor.org/rfc/rfc7009), [RFC 9700 — OAuth 2.0 Security BCP](https://www.rfc-editor.org/rfc/rfc9700) | [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | The authorization code grant, `state` against CSRF, the `S256` challenge, revocation, and PKCE for confidential clients (#1380). |

---

## Web Frontend

| Source | Cited In | Relevance |
|---|---|---|
| [Next.js — App Router Documentation](https://nextjs.org/docs/app) | [ADR-007](adr/ADR-007-nextjs-app-router-web-frontend.md) | Official App Router docs; covers Server Components, Client Components, routing, layouts, and Suspense streaming. |
| [React — Server Components](https://react.dev/reference/rsc/server-components) | [ADR-007](adr/ADR-007-nextjs-app-router-web-frontend.md) | React core team reference for RSC; the model the App Router is built on. |
| [Next.js — Loading UI and Streaming](https://nextjs.org/docs/app/building-your-application/routing/loading-ui-and-streaming) | [ADR-007](adr/ADR-007-nextjs-app-router-web-frontend.md) | How Suspense boundaries and `loading.tsx` enable progressive rendering of data-heavy pages. |
| [Next.js — fetch API reference](https://nextjs.org/docs/app/api-reference/functions/fetch) | [ADR-007](adr/ADR-007-nextjs-app-router-web-frontend.md) | Documents the `cache` and `next.revalidate` options for `fetch()` in Server Components; authoritative reference for the explicit cache semantics required by the project coding standard. |
| [React Testing Library](https://testing-library.com/docs/react-testing-library/intro/) | [ADR-007](adr/ADR-007-nextjs-app-router-web-frontend.md) | The testing approach for Client Components cited in the Consequences section. |
| [Screen Wake Lock API](https://www.w3.org/TR/screen-wake-lock/) | [ADR-035](adr/ADR-035-client-side-rest-timer-state.md) | W3C spec; §3.3 defines the release-on-hidden behaviour that makes re-acquisition on `visibilitychange` mandatory rather than optional. |
| [MDN — `OscillatorNode`](https://developer.mozilla.org/en-US/docs/Web/API/OscillatorNode) | [ADR-035](adr/ADR-035-client-side-rest-timer-state.md) | The Web Audio primitive behind the end-of-phase beep, and the user-gesture requirement for resuming a suspended `AudioContext`. |
| [MDN — `Navigator.vibrate()`](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/vibrate) | [ADR-035](adr/ADR-035-client-side-rest-timer-state.md) | Vibration-pattern support and the desktop no-op behaviour the alert wrapper relies on. |
| [W3C Audio Session](https://w3c.github.io/audio-session/) | [ADR-035](adr/ADR-035-client-side-rest-timer-state.md) | The `ambient` / `transient` / `playback` session types behind the timer's "With music playing" setting (Amendment 6). |
| [Web Speech API — speech synthesis](https://webaudio.github.io/web-speech-api/#tts-section) | [ADR-035](adr/ADR-035-client-side-rest-timer-state.md) | `speechSynthesis`, `getVoices()` and `voiceschanged` behind the timer saying each phase aloud (Amendment 11). |
| [HTML Living Standard — `UserActivation`](https://html.spec.whatwg.org/multipage/interaction.html#the-useractivation-interface) | [ADR-035](adr/ADR-035-client-side-rest-timer-state.md) | `hasBeenActive`, which the timer checks before replacing a beep with the voice, since Chrome won't speak before a tap (Amendment 11). |
| [WAI-ARIA 1.2 — `timer` role](https://www.w3.org/TR/wai-aria-1.2/#timer) | [ADR-035](adr/ADR-035-client-side-rest-timer-state.md) | Defines `timer` as a live region with an implicit `aria-live="off"` — why the 200 ms countdown does not announce on every tick. |
| [WAI-ARIA APG — Dialog (Modal) Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) | [ADR-035](adr/ADR-035-client-side-rest-timer-state.md) | Focus-management and Escape behaviour the expanded timer sheet implements. |
| [HTML Living Standard — the `storage` event](https://html.spec.whatwg.org/multipage/webstorage.html#the-storageevent-interface) | [ADR-035](adr/ADR-035-client-side-rest-timer-state.md) | Fired only in other documents sharing the storage area, which is what Amendment 9's cross-tab sync relies on. |

---

## Data Layer

| Source | Cited In | Relevance |
|---|---|---|
| [Google Sheets API v4 — Reference](https://developers.google.com/sheets/api/reference/rest) | [ADR-004](adr/ADR-004-multi-data-store-adapters.md) | The API used by the Sheets adapter; documents range notation, batch operations, and value rendering modes. |
| [Google Sheets API — Usage Limits](https://developers.google.com/sheets/api/limits) | [ADR-004](adr/ADR-004-multi-data-store-adapters.md) | The 100 requests/100 seconds per-user quota cited in the Consequences section. |
| [googleapis npm package](https://www.npmjs.com/package/googleapis) | [ADR-004](adr/ADR-004-multi-data-store-adapters.md) | The Node.js client library wrapping the Sheets API. |
| [Prisma ORM — Getting Started](https://www.prisma.io/docs/getting-started) | [ADR-004](adr/ADR-004-multi-data-store-adapters.md) | The ORM for the Postgres adapter; provides schema definition, type-safe query building, and migrations. |
| [Prisma Migrate](https://www.prisma.io/docs/orm/prisma-migrate/getting-started) | [ADR-004](adr/ADR-004-multi-data-store-adapters.md) | The migration system for evolving the Postgres schema. |
| [Prisma Client — Middleware](https://www.prisma.io/docs/orm/prisma-client/client-extensions/middleware) | [ADR-003](adr/ADR-003-per-user-data-store-config.md) | How Prisma middleware injects `app.current_user_id` before each query to enforce per-user scoping. |
| [PostgreSQL — JSON Types (JSONB)](https://www.postgresql.org/docs/current/datatype-json.html) | [ADR-003](adr/ADR-003-per-user-data-store-config.md) | The `JSONB` column type used for `adapter_config`; covers indexing, operators, and storage behaviour. |
| [PostgreSQL — Row Security Policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) | [ADR-010](adr/ADR-010-multi-tenancy-data-isolation.md) | The RLS feature used for database-level isolation; `ALTER TABLE ... ENABLE`/`FORCE ROW LEVEL SECURITY`, `CREATE POLICY`, and the superuser/`BYPASSRLS` exemption. |
| [PostgreSQL — Configuration Settings Functions](https://www.postgresql.org/docs/current/functions-admin.html#FUNCTIONS-ADMIN-SET) | [ADR-010](adr/ADR-010-multi-tenancy-data-isolation.md) | `set_config(_, _, true)` / `current_setting(_, true)` — how `app.current_user_id` is set transaction-locally and read fail-closed in policies. |
| [nestjs-cls](https://papooch.github.io/nestjs-cls/) | [ADR-010](adr/ADR-010-multi-tenancy-data-isolation.md) | AsyncLocalStorage-backed CLS carrying the per-request RLS transaction client to the repository factory. |
| [PostgreSQL — Schemas](https://www.postgresql.org/docs/current/ddl-schemas.html) | [ADR-010](adr/ADR-010-multi-tenancy-data-isolation.md) | The schema-per-tenant alternative to shared-schema; covers `CREATE SCHEMA` and `search_path`. |
| [PgBouncer — Usage](https://www.pgbouncer.org/usage.html) | [ADR-010](adr/ADR-010-multi-tenancy-data-isolation.md) | Connection pooler cited in the schema-per-tenant alternative discussion (`search_path` management). |

---

## Infrastructure

| Source | Cited In | Relevance |
|---|---|---|
| [GKE Autopilot — Overview](https://cloud.google.com/kubernetes-engine/docs/concepts/autopilot-overview) | [ADR-009](adr/ADR-009-infrastructure-kubernetes-cloud-run.md) | Documents the Autopilot node management model, pod-based billing, and resource constraints. |
| [Google Cloud Run — Overview](https://cloud.google.com/run/docs/overview/what-is-cloud-run) | [ADR-009](adr/ADR-009-infrastructure-kubernetes-cloud-run.md) | Documents scale-to-zero behaviour, cold start characteristics, and request-based billing. |
| [Terraform — Documentation](https://developer.hashicorp.com/terraform/docs) | [ADR-009](adr/ADR-009-infrastructure-kubernetes-cloud-run.md) | IaC tool used to provision GKE, Cloud Run, VPC, and load balancer resources. |
| [Helm — Documentation](https://helm.sh/docs/) | [ADR-009](adr/ADR-009-infrastructure-kubernetes-cloud-run.md) | Kubernetes package manager for `charts/api` and `charts/web`; covers chart structure, values files, and `helm upgrade`. |
| [Kubernetes — Horizontal Pod Autoscaler](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/) | [ADR-009](adr/ADR-009-infrastructure-kubernetes-cloud-run.md) | The HPA configuration shown in the Decision section (`minReplicas: 2`, `maxReplicas: 10`, CPU target 70%). |
| [Google Cloud Load Balancing — HTTPS](https://cloud.google.com/load-balancing/docs/https) | [ADR-009](adr/ADR-009-infrastructure-kubernetes-cloud-run.md) | The load balancer used for 90/10 traffic splitting between GKE and Cloud Run. |
| [Google Artifact Registry — Overview](https://cloud.google.com/artifact-registry/docs/overview) | [ADR-009](adr/ADR-009-infrastructure-kubernetes-cloud-run.md) | Container registry where Docker images are pushed by CI/CD. |
| [k6 — Load Testing Documentation](https://grafana.com/docs/k6/latest/) | [ADR-009](adr/ADR-009-infrastructure-kubernetes-cloud-run.md) | Load testing tool used for the scale-out time metric in the A/B infrastructure comparison. |
| [Google Cloud KMS — Envelope Encryption](https://cloud.google.com/kms/docs/envelope-encryption) | [ADR-003](adr/ADR-003-per-user-data-store-config.md), [ADR-014](adr/ADR-014-credential-encryption-at-rest.md), [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | Encryption strategy for the `adapter_config` column; ADR-014 specifies the full KEK/DEK hierarchy, encrypt/decrypt flow, and re-encryption procedure. ADR-047 reuses the scheme for Google refresh tokens (#1380). |
| [Google Cloud Run — Authentication overview](https://cloud.google.com/run/docs/authenticating/overview) | [ADR-032](adr/ADR-032-cloud-run-api-public-invoker.md) | The IAM-invoker model the API service partially opts out of, and the public-invocation pattern it opts into instead. |
| [Google Cloud Run — Invoking a public (unauthenticated) service](https://cloud.google.com/run/docs/authenticating/public) | [ADR-032](adr/ADR-032-cloud-run-api-public-invoker.md) | The specific `allUsers` grant applied to the API service, mirroring the web service's existing configuration. |
| [MDN — CORS: Preflighted requests](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS#preflighted_requests) | [ADR-032](adr/ADR-032-cloud-run-api-public-invoker.md) | Explains why a CORS preflight `OPTIONS` request cannot carry the actual request's custom auth headers — the reason no client-side header change could work around the Cloud Run IAM gate. |
| [NestJS — CORS](https://docs.nestjs.com/security/cors) | [ADR-032](adr/ADR-032-cloud-run-api-public-invoker.md) | `app.enableCors()`, the application-layer control added so the API answers the browser's preflight after Cloud Run stops blocking it. |
| [`@fastify/cors`](https://github.com/fastify/fastify-cors) | [ADR-032](adr/ADR-032-cloud-run-api-public-invoker.md) | The CORS plugin NestJS's Fastify adapter registers under the hood for `enableCors()`; supports the origin allowlist used in `cors.config.ts`. |
| [Google Cloud Armor — Rate limiting overview](https://cloud.google.com/armor/docs/rate-limiting-overview) | [ADR-034](adr/ADR-034-edge-rate-limiting-client-errors.md) | `throttle` vs. `rate_based_ban`, `enforce_on_key`, and threshold/interval semantics; the mechanism the `/api/client-errors` rate-limit rule uses. |
| [Google Cloud — External Application Load Balancer with Cloud Run (serverless NEG)](https://cloud.google.com/load-balancing/docs/https/setting-up-https-serverless) | [ADR-034](adr/ADR-034-edge-rate-limiting-client-errors.md) | The serverless-NEG external HTTPS ALB topology provisioned in `edge-load-balancer.tf`, and where the Cloud Armor policy attaches. |
| [Google Cloud — Serverless network endpoint groups (NEGs) overview](https://cloud.google.com/load-balancing/docs/negs/serverless-neg-concepts) | [ADR-034](adr/ADR-034-edge-rate-limiting-client-errors.md) | How a Cloud Run service is placed behind an external ALB backend service — the substrate Cloud Armor rate limiting requires. |
| [Google Cloud Run — Restricting network ingress](https://cloud.google.com/run/docs/securing/ingress) | [ADR-034](adr/ADR-034-edge-rate-limiting-client-errors.md) | The `INTERNAL_AND_CLOUD_LOAD_BALANCING` ingress setting used to stop the `run.app` URL bypassing the load balancer's rate limit; also why a Cloud Run domain mapping is incompatible with that mode (2026-07-12 amendment). |
| [Google Cloud Certificate Manager — DNS authorizations](https://cloud.google.com/certificate-manager/docs/dns-authorizations) | [ADR-034](adr/ADR-034-edge-rate-limiting-client-errors.md) | The per-domain `_acme-challenge` CNAME validation that lets the managed cert reach `ACTIVE` before the apex/www DNS is cut to the LB — the zero-downtime mechanism of the 2026-07-12 amendment. |
| [Google Cloud Certificate Manager — Deploy a Google-managed certificate with DNS authorization](https://cloud.google.com/certificate-manager/docs/deploy-google-managed-dns-auth) | [ADR-034](adr/ADR-034-edge-rate-limiting-client-errors.md) | The certificate → certificate map → target HTTPS proxy attachment path `edge-load-balancer.tf` provisions (replacing the classic `ssl_certificates` list). |
| [Google Sheets API v4 — `spreadsheets.create`](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/create), [`batchUpdate`](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/batchUpdate), [`UpdateCellsRequest`](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/request#UpdateCellsRequest), [`ValueInputOption`](https://developers.google.com/workspace/sheets/api/reference/rest/v4/ValueInputOption) | [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | Creating the mirrored sheet and rewriting both tabs in one atomic call (#1380). |
| [Google Sheets API — Usage limits](https://developers.google.com/workspace/sheets/api/limits) | [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | Write quotas and truncated exponential backoff, which set the mirror queue's rate and retry settings (#1380). |
| [Google Workspace — Google Picker API](https://developers.google.com/workspace/drive/picker/guides/overview) | [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | Picking an existing sheet, left out for now (#1380). |
| [Cloud Run — Billing settings](https://docs.cloud.google.com/run/docs/configuring/billing-settings) | [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | With request-based billing there is no CPU after the response, so the mirror runs from Cloud Tasks, not a timer in the API (#1380). |
| [Cloud Run — Configure CPU allocation](https://docs.cloud.google.com/run/docs/configuring/cpu-allocation) | [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | CPU only while a request is processed, so a supplement write waits up to 2 s for its enqueue instead of leaving it to run after the response (#1444). |
| [Cloud Tasks — Create HTTP target tasks](https://docs.cloud.google.com/tasks/docs/creating-http-target-tasks), [Configure queues](https://docs.cloud.google.com/tasks/docs/configuring-queues), [`tasks.create`](https://docs.cloud.google.com/tasks/docs/reference/rest/v2/projects.locations.queues.tasks/create) | [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | OIDC-authenticated tasks, debouncing by task name, `scheduleTime`, and retry settings (#1380). |

---

## Mobile

| Source | Cited In | Relevance |
|---|---|---|
| [React Native — Getting Started](https://reactnative.dev/docs/getting-started) | [ADR-008](adr/ADR-008-mobile-strategy.md), [ADR-050](adr/ADR-050-mobile-client-architecture.md) | Official React Native documentation; ADR-050 cites the 0.83 version `apps/mobile` uses (#1622). |
| [Expo — Documentation](https://docs.expo.dev) | [ADR-008](adr/ADR-008-mobile-strategy.md), [ADR-050](adr/ADR-050-mobile-client-architecture.md) | Expo managed workflow used in Phase 1; covers project structure, native modules, and OTA updates. |
| [Expo EAS Build](https://docs.expo.dev/build/introduction/) | [ADR-008](adr/ADR-008-mobile-strategy.md) | Cloud build service producing Android APKs without a local native toolchain. |
| [React Navigation — Getting Started](https://reactnavigation.org/docs/getting-started) | [ADR-008](adr/ADR-008-mobile-strategy.md), [ADR-050](adr/ADR-050-mobile-client-architecture.md) | Navigation library ADR-008 chose; ADR-050 replaces it with Expo Router as the configured-in-code option rejected (#1622). |
| [Expo — Introduction to Expo Router](https://docs.expo.dev/router/introduction/) | [ADR-050](adr/ADR-050-mobile-client-architecture.md) | File-based routing under `app/`, with every screen deep-linkable by default (#1622). |
| [Android — Verify Android App Links](https://developer.android.com/training/app-links/verify-android-applinks), [Google — Digital Asset Links](https://developers.google.com/digital-asset-links/v1/getting-started) | [ADR-050](adr/ADR-050-mobile-client-architecture.md) | The verified App Link for `liftinglogbook.com/physique` and the `assetlinks.json` file that proves the site trusts the app (#3117). |
| [Android — AudioTrack](https://developer.android.com/reference/android/media/AudioTrack), [Android — Manage audio focus](https://developer.android.com/media/optimize/audio-focus), [Expo — Audio](https://docs.expo.dev/versions/latest/sdk/audio/) | [ADR-050](adr/ADR-050-mobile-client-architecture.md) | The phone plays the rest timer's tones as rendered PCM, lowers or pauses music by audio focus, and doesn't use `expo-audio` (#3082). |
| [Expo — JavaScript tabs](https://docs.expo.dev/router/advanced/tabs/), [Material Design 3 — Navigation bar guidelines](https://m3.material.io/components/navigation-bar/guidelines) | [ADR-050](adr/ADR-050-mobile-client-architecture.md) | The signed-in app's five bottom tabs under a stack, and the five-destination limit (#3128). |
| [Clerk — Expo Quickstart](https://clerk.com/docs/quickstarts/expo), [Expo SDK reference](https://clerk.com/docs/references/expo/overview), [Session object](https://clerk.com/docs/expo/reference/objects/session.md) | [ADR-050](adr/ADR-050-mobile-client-architecture.md) | `@clerk/expo`, `ClerkProvider` and the secure-store `tokenCache`; the token that `getAuthHeaders` sends (#1622). |
| [Clerk — Sign-up and sign-in options (Expo)](https://clerk.com/docs/guides/configure/auth-strategies/sign-up-sign-in-options.md?sdk=expo), [AuthView (Expo)](https://clerk.com/docs/expo/reference/native-components/auth-view.md) | [ADR-050](adr/ADR-050-mobile-client-architecture.md) | Email links on native only through Clerk's native `AuthView`, the sign-in screen since #3104. |
| [Expo — Expo Modules API](https://docs.expo.dev/modules/overview/), [Android — Foreground services](https://developer.android.com/develop/background-work/services/fgs), [Notifee — Android foreground service](https://notifee.app/react-native/docs/android/foreground-service) | [ADR-050](adr/ADR-050-mobile-client-architecture.md) | The local Kotlin module that runs the workout timer's foreground service and ongoing notification, and the library rejected (#3082). |
| [Expo — SecureStore](https://docs.expo.dev/versions/latest/sdk/securestore/) | [ADR-050](adr/ADR-050-mobile-client-architecture.md) | Keychain or keystore storage for the Clerk session (#1622). |
| [Expo — AsyncStorage](https://docs.expo.dev/versions/latest/sdk/async-storage/) | [ADR-050](adr/ADR-050-mobile-client-architecture.md) | The async key-value store behind the storage port (#1622). |
| [react-native-mmkv](https://github.com/margelo/react-native-mmkv), [Expo — Introduction to development builds](https://docs.expo.dev/develop/development-builds/introduction/) | [ADR-050](adr/ADR-050-mobile-client-architecture.md) | The synchronous native store rejected, and the development build native modules need (#1622). |
| [Expo — SQLite](https://docs.expo.dev/versions/latest/sdk/sqlite/) | [ADR-050](adr/ADR-050-mobile-client-architecture.md) | The likely store for an offline queue, left to the sync ADR (#1632). |
| [React Native — Appearance](https://reactnative.dev/docs/appearance) | [ADR-050](adr/ADR-050-mobile-client-architecture.md) | `useColorScheme`, for when dark mode lands (#963). |
| [Jetpack Compose — Documentation](https://developer.android.com/develop/ui/compose/documentation) | [ADR-008](adr/ADR-008-mobile-strategy.md) | Native Android UI framework used in the Kotlin (Phase 2) client. |
| [Kotlin — Documentation](https://kotlinlang.org/docs/home.html) | [ADR-008](adr/ADR-008-mobile-strategy.md) | Official Kotlin language reference. |
| [Google Play — Manage Tracks](https://support.google.com/googleplay/android-developer/answer/9844487) | [ADR-008](adr/ADR-008-mobile-strategy.md) | How internal, closed testing, and production tracks work; the mechanism for deploying Phase 1 and Phase 2 builds simultaneously. |

---

## Offline Sync and Idempotency

| Source | Cited In | Relevance |
|---|---|---|
| [IETF HTTPAPI — The Idempotency-Key HTTP Header Field](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/) | [ADR-051](adr/ADR-051-offline-logging-and-sync.md) | The header the API honours on writes: UUID keys, `422` for a reused key with a different payload, `409` while the first request runs, a published expiry (#1632). |
| [Stripe — Idempotent requests](https://docs.stripe.com/api/idempotent_requests), [Low-level error handling: idempotency](https://docs.stripe.com/error-low-level#idempotency) | [ADR-051](adr/ADR-051-offline-logging-and-sync.md) | A provider's published idempotency contract: pruning after 24 hours, saved results, parameter comparison, and the `Idempotent-Replayed` header (#1632). |
| [RFC 9562 — UUIDs](https://www.rfc-editor.org/rfc/rfc9562), [Expo — Crypto](https://docs.expo.dev/versions/latest/sdk/crypto/) | [ADR-051](adr/ADR-051-offline-logging-and-sync.md) | The client-generated `recordId` and idempotency keys, and `randomUUID()` on the device (#1632). |
| [RFC 9110 — Idempotent Methods](https://www.rfc-editor.org/rfc/rfc9110#section-9.2.2) | [ADR-051](adr/ADR-051-offline-logging-and-sync.md) | Why `POST` needs a key while `PUT` and `DELETE` are idempotent by definition (#1632). |
| [RFC 8288 — Web Linking](https://www.rfc-editor.org/rfc/rfc8288) | [ADR-051](adr/ADR-051-offline-logging-and-sync.md) | The `Link` header with `rel="next"` that pages `lift-records` without changing its body (#1632). |
| [Prisma — Schema reference: `@updatedAt`](https://www.prisma.io/docs/orm/reference/prisma-schema-reference#updatedat), [Customizing migrations](https://www.prisma.io/docs/orm/prisma-migrate/workflows/customizing-migrations) | [ADR-051](adr/ADR-051-offline-logging-and-sync.md) | `@updatedAt` is set by Prisma Client, so raw SQL skips it; the triggers go in hand-edited migration SQL (#1632). |
| [PostgreSQL — Current date/time functions](https://www.postgresql.org/docs/current/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT), [CREATE TRIGGER](https://www.postgresql.org/docs/current/sql-createtrigger.html) | [ADR-051](adr/ADR-051-offline-logging-and-sync.md) | `now()` is the transaction's start, the reason for the delta's look-back; the update and delete triggers (#1632). |
| [PostgreSQL — Advisory lock functions](https://www.postgresql.org/docs/current/functions-admin.html#FUNCTIONS-ADVISORY-LOCKS), [`lock_timeout`](https://www.postgresql.org/docs/current/runtime-config-client.html#GUC-LOCK-TIMEOUT) | [ADR-051](adr/ADR-051-offline-logging-and-sync.md) | The per-key transaction lock a second request with an idempotency key waits on, and its bounded wait (#1662). |
| [NestJS — Interceptors](https://docs.nestjs.com/interceptors) | [ADR-051](adr/ADR-051-offline-logging-and-sync.md) | The route interceptor that honours the key inside the global RLS interceptor's transaction (#1662). |
| [PowerSync — Source database setup](https://docs.powersync.com/configuration/source-db/setup.md) | [ADR-051](adr/ADR-051-offline-logging-and-sync.md) | The logical-replication sync service rejected (#1632). |
| [Expo — SQLite](https://docs.expo.dev/versions/latest/sdk/sqlite/) | [ADR-051](adr/ADR-051-offline-logging-and-sync.md) | The device store for the outbox and the local copy of the lifter's sets, written in one transaction (#1632). |
| [`@fastify/rate-limit` — README](https://github.com/fastify/fastify-rate-limit#readme), [Fastify — Hooks](https://fastify.dev/docs/latest/Reference/Hooks/) | [ADR-054](adr/ADR-054-api-rate-limiting.md) | The plugin, its key and response options, and the `onRequest` hook that runs before Nest's guards (#1693). |
| [RFC 6585 §4 — 429 Too Many Requests](https://www.rfc-editor.org/rfc/rfc6585#section-4), [RFC 9110 §10.2.3 — Retry-After](https://www.rfc-editor.org/rfc/rfc9110#section-10.2.3) | [ADR-054](adr/ADR-054-api-rate-limiting.md) | The status and header a limited request gets (#1693). |
| [Google Cloud Armor — Rate limiting overview](https://cloud.google.com/armor/docs/rate-limiting-overview), [Cloud Run — Request headers](https://cloud.google.com/run/docs/container-contract#request-headers) | [ADR-054](adr/ADR-054-api-rate-limiting.md) | The edge option rejected, and the `X-Forwarded-For` entry the address key reads (#1693). |

## API Error Contract

| Source | Cited In | Relevance |
|---|---|---|
| [NestJS — Exception filters](https://docs.nestjs.com/exception-filters) | [ADR-053](adr/ADR-053-api-error-body-and-codes.md) | The global filters and the default error body `ApiErrorBody` keeps (#1659). |
| [TypeScript 4.9 — `satisfies`](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-4-9.html#the-satisfies-operator) | [ADR-053](adr/ADR-053-api-error-body-and-codes.md) | Checks each coded throw site against `ApiErrorCode` (#1659). |
| [RFC 9457 — Problem Details for HTTP APIs](https://www.rfc-editor.org/rfc/rfc9457) | [ADR-053](adr/ADR-053-api-error-body-and-codes.md) | The standard error shape considered and deferred (#1659). |

## OpenAPI Spec

| Source | Cited In | Relevance |
|---|---|---|
| [OpenAPI Specification 3.0.3](https://spec.openapis.org/oas/v3.0.3) | [ADR-055](adr/ADR-055-generated-openapi-spec.md) | The format of `apps/api/openapi/v1.json` (#1660). |
| [NestJS — OpenAPI introduction](https://docs.nestjs.com/openapi/introduction) | [ADR-055](adr/ADR-055-generated-openapi-spec.md) | `SwaggerModule.createDocument`, which lists the routes (#1660). |
| [NestJS — OpenAPI CLI plugin](https://docs.nestjs.com/openapi/cli-plugin) | [ADR-055](adr/ADR-055-generated-openapi-spec.md) | The build-time schema alternative considered (#1660). |
| [TypeScript Compiler API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) | [ADR-055](adr/ADR-055-generated-openapi-spec.md) | The type checker the schemas are read from (#1660). |

---

## API Versioning

| Source | Cited In | Relevance |
|---|---|---|
| [NestJS — Versioning](https://docs.nestjs.com/techniques/versioning) | [ADR-052](adr/ADR-052-api-route-versioning.md) | URI versioning, `defaultVersion`, `VERSION_NEUTRAL` and per-route `@Version`, set in `configureApp` (#1658). |
| [Google AIP-185 — API Versioning](https://google.aip.dev/185) | [ADR-052](adr/ADR-052-api-route-versioning.md) | A major version in the path, and what counts as a breaking change (#1658). |
| [Stripe — Versioning](https://docs.stripe.com/api/versioning) | [ADR-052](adr/ADR-052-api-route-versioning.md) | The date-based versioning alternative, rejected (#1658). |

---

## API Response Validation

| Source | Cited In | Relevance |
|---|---|---|
| [Zod 4 — Zod Mini](https://zod.dev/packages/mini) | [ADR-056](adr/ADR-056-api-response-validation.md) | The smaller zod build the shared response schemas use (#1695). |
| [Zod 4 — Basic usage](https://zod.dev/basics) | [ADR-056](adr/ADR-056-api-response-validation.md) | `safeParse`, which reports issues with their paths instead of throwing (#1695). |
| [OpenAPI Specification 3.1](https://spec.openapis.org/oas/v3.1.0) | [ADR-056](adr/ADR-056-api-response-validation.md) | Validating against the generated spec (ADR-055, #1660), the alternative not taken (#1695). |
| [Node.js — Package entry points](https://nodejs.org/api/packages.html#package-entry-points) | [ADR-056](adr/ADR-056-api-response-validation.md) | The `exports` subpath that keeps zod out of the main `@lifting-logbook/types` entry (#1695). |
| [Hermes — Language features](https://github.com/facebook/hermes/blob/main/doc/Features.md) | [ADR-056](adr/ADR-056-api-response-validation.md) | The React Native engine the client and its checks must run on (#1695). |

---

## Color Mode

| Source | Cited In | Relevance |
|---|---|---|
| [Media Queries Level 5 — `prefers-color-scheme`](https://www.w3.org/TR/mediaqueries-5/#prefers-color-scheme) | [ADR-057](adr/ADR-057-color-mode-as-dark-theme-variants.md) | The device setting the page follows by default (#1801). |
| [MDN — `color-scheme`](https://developer.mozilla.org/en-US/docs/Web/CSS/color-scheme) | [ADR-057](adr/ADR-057-color-mode-as-dark-theme-variants.md) | Makes native controls and scrollbars dark in a dark theme (#1801). |
| [CSS Color Module Level 5 — `light-dark()`](https://www.w3.org/TR/css-color-5/#light-dark) | [ADR-057](adr/ADR-057-color-mode-as-dark-theme-variants.md) | The one-block alternative not taken (#1801). |
| [Cloud Run pricing](https://cloud.google.com/run/pricing) | [ADR-058](adr/ADR-058-staging-slots.md) | Idle and active rates behind the per-slot cost estimate (#2090). |
| [Secret Manager pricing](https://cloud.google.com/secret-manager/pricing) | [ADR-058](adr/ADR-058-staging-slots.md) | Per-version cost of a slot's secrets (#2090). |
| [Cloud SQL for PostgreSQL pricing](https://cloud.google.com/sql/docs/postgres/pricing) | [ADR-058](adr/ADR-058-staging-slots.md) | Shared-core tier prices for the `db-g1-small` move (#2090). |
| [PostgreSQL 15 — connection settings](https://www.postgresql.org/docs/15/runtime-config-connection.html) | [ADR-058](adr/ADR-058-staging-slots.md) | `max_connections` and reserved superuser connections in the slot arithmetic (#2090). |
| [Fowler — EagerReadDerivation](https://martinfowler.com/bliki/EagerReadDerivation.html) | [ADR-059](adr/ADR-059-standing-equipment-swaps.md) | Deriving ahead of reads, the alternative not taken (#2288). |
| [PostgreSQL 15 — explicit locking](https://www.postgresql.org/docs/15/explicit-locking.html) | [ADR-059](adr/ADR-059-standing-equipment-swaps.md) | The lock that stores a swap once for two simultaneous first sets (#2288). |
| [WCAG 2.2](https://www.w3.org/TR/WCAG22/#contrast-minimum) | [ADR-057](adr/ADR-057-color-mode-as-dark-theme-variants.md) | The contrast ratios the dark themes meet (#1801). |

---

## Analytics and A/B Testing

| Source | Cited In | Relevance |
|---|---|---|
| [Firebase Analytics — Overview](https://firebase.google.com/docs/analytics) | [ADR-012](adr/ADR-012-analytics-and-ab-testing.md) | Official Firebase Analytics docs; covers event logging, user properties, and audience segmentation. |
| [React Native Firebase — Analytics](https://rnfirebase.io/analytics/usage) | [ADR-012](adr/ADR-012-analytics-and-ab-testing.md) | The `@react-native-firebase/analytics` SDK used in the React Native client. |
| [Firebase Analytics for Android](https://firebase.google.com/docs/analytics/get-started?platform=android) | [ADR-012](adr/ADR-012-analytics-and-ab-testing.md) | The `com.google.firebase:firebase-analytics` SDK used in the Kotlin client. |
| [Firebase Crashlytics](https://firebase.google.com/docs/crashlytics) | [ADR-012](adr/ADR-012-analytics-and-ab-testing.md) | Crash reporting SDK used in both clients; crash-free session rate is a primary A/B comparison metric. |
| [Firebase Performance Monitoring](https://firebase.google.com/docs/perf-mon) | [ADR-012](adr/ADR-012-analytics-and-ab-testing.md) | Screen render time and app startup time SDK cited in the A/B metrics table. |
| [Firebase — BigQuery Export](https://firebase.google.com/docs/projects/bigquery-export) | [ADR-012](adr/ADR-012-analytics-and-ab-testing.md) | How Firebase Analytics data is streamed to BigQuery for deeper analysis. |
| [Optimizely Feature Experimentation — Welcome](https://docs.developers.optimizely.com/feature-experimentation/docs/welcome) | [ADR-012](adr/ADR-012-analytics-and-ab-testing.md) | Official Optimizely docs; covers experiment configuration, variation assignment, and event tracking. |
| [Optimizely — JavaScript (React) SDK](https://docs.developers.optimizely.com/feature-experimentation/docs/javascript-react-sdk) | [ADR-012](adr/ADR-012-analytics-and-ab-testing.md) | The `@optimizely/react-sdk` used in the React Native client. |
| [Optimizely — Android SDK](https://docs.developers.optimizely.com/feature-experimentation/docs/android-sdk) | [ADR-012](adr/ADR-012-analytics-and-ab-testing.md) | The `com.optimizely.sdk:android-sdk` used in the Kotlin client. |

---

## Compliance

| Source | Cited In | Relevance |
|---|---|---|
| [GDPR — Article 17: Right to Erasure](https://gdpr-info.eu/art-17-gdpr/) | [ADR-010](adr/ADR-010-multi-tenancy-data-isolation.md) | The regulatory requirement driving the erasure complexity comparison between shared-schema and schema-per-tenant strategies. |
| [HHS — HIPAA Security Rule](https://www.hhs.gov/hipaa/for-professionals/security/index.html) | [ADR-010](adr/ADR-010-multi-tenancy-data-isolation.md) | US healthcare data protection regulation discussed in the HIPAA section; relevant if the application is extended to clinical contexts. |

---

## Security Standards

| Source | Cited In | Relevance |
|---|---|---|
| [Google Cloud KMS — Key Rotation](https://cloud.google.com/kms/docs/key-rotation) | [ADR-014](adr/ADR-014-credential-encryption-at-rest.md) | Automatic rotation scheduling, prior key version behaviour after rotation, and audit logging for version-level decrypt calls used in the re-encryption procedure. |
| [Google Tink — AES-GCM AEAD](https://developers.google.com/tink/aead) | [ADR-014](adr/ADR-014-credential-encryption-at-rest.md) | Recommended implementation library for AEAD encryption on GCP; covers AES-256-GCM key generation, encrypt/decrypt API, and key rotation via keyset handles. |
| [NIST SP 800-38D — Recommendation for Block Cipher Modes of Operation: GCM and GMAC](https://csrc.nist.gov/publications/detail/sp/800-38d/final) | [ADR-014](adr/ADR-014-credential-encryption-at-rest.md), [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | NIST normative recommendation for GCM mode; documents the 12-byte nonce requirement and authentication tag validation used for `config_ciphertext` integrity. ADR-047 binds each refresh token to its user through the additional authenticated data (#1380). |
| [OWASP — Server-Side Request Forgery Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html) | [ADR-040](adr/ADR-040-google-sheets-link-import.md) | The Google Sheets fetch builds its URL from a validated spreadsheet ID and allowlists every redirect host. |
| [WHATWG Fetch — request redirect mode](https://fetch.spec.whatwg.org/#concept-request-redirect-mode) | [ADR-040](adr/ADR-040-google-sheets-link-import.md) | `redirect: 'manual'` hands each redirect back so its host can be checked before it is followed. |
| [OWASP — Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html) | [ADR-047](adr/ADR-047-supplement-sheet-mirror.md) | Central secret storage, least privilege, envelope encryption and never logging secrets (#1380). |

---

## Security Review

References from [`docs/security-review-checklist.md`](security-review-checklist.md).

| Source | Cited In | Relevance |
|---|---|---|
| [OWASP Top 10 (2021)](https://owasp.org/Top10/) | [Security Review Checklist](security-review-checklist.md) | The ten most critical web application security risks; used as the framework for the OWASP applicability section. |
| [OWASP Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html) | [Security Review Checklist](security-review-checklist.md) | Practical guidance for implementing and reviewing authentication mechanisms; informs the token handling and session checklist items. |
| [OWASP SQL Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html) | [Security Review Checklist](security-review-checklist.md) | Parameterised query requirements referenced in the A03 (Injection) OWASP applicability row. |
| [NestJS — Security](https://docs.nestjs.com/security/helmet) | [Security Review Checklist](security-review-checklist.md) | Official NestJS docs covering Helmet, CORS, rate limiting, and CSRF protection; informs Section 6 (Security Headers and Transport). |
| [Clerk — Security](https://clerk.com/docs/security/overview) | [Security Review Checklist](security-review-checklist.md) | Clerk's security model; documents token verification, session management, and compliance posture. |

---

## LLM Integration

| Source | Cited In | Relevance |
|---|---|---|
| [Anthropic — Tool Use (Function Calling)](https://docs.anthropic.com/en/docs/tool-use) | [ADR-016](adr/ADR-016-cycle-planning-agent.md) | The Anthropic guide to tool use with the Messages API; documents the tool schema format, the agentic loop pattern, and the `propose_<output>` tool pattern for structured output. |
| [Anthropic Node.js SDK (`@anthropic-ai/sdk`)](https://github.com/anthropics/anthropic-sdk-node) | [ADR-016](adr/ADR-016-cycle-planning-agent.md) | The SDK used in the cycle planning adapter; documents `client.messages.create()` and the `tool_use` / `tool_result` message block types. |
| [Anthropic — Model Deprecation Policy](https://docs.anthropic.com/en/docs/deprecations) | [ADR-016](adr/ADR-016-cycle-planning-agent.md) | Anthropic's published model deprecation timeline; the `MACROCYCLE_AGENT_MODEL` env var (named `CYCLE_AGENT_MODEL` before ADR-038) must be kept current as model versions age out. |
| [Ollama — OpenAI compatibility](https://github.com/ollama/ollama/blob/main/docs/openai.md) | [ADR-016](adr/ADR-016-cycle-planning-agent.md) | The Chat Completions surface the OpenAI-compatible import suggestions adapter targets, including JSON mode (#1174 addendum). |
| [PostgreSQL — Advisory Lock Functions](https://www.postgresql.org/docs/current/functions-admin.html#FUNCTIONS-ADVISORY-LOCKS) | [ADR-016](adr/ADR-016-cycle-planning-agent.md) | `pg_advisory_xact_lock`, which serializes each lifter's hourly import suggestion count across API instances (#1174 addendum). |

---

## Data Design

| Source | Cited In | Relevance |
|---|---|---|
| [Prisma — `createMany`](https://www.prisma.io/docs/orm/reference/prisma-client-reference#createmany) | [ADR-017](adr/ADR-017-training-max-history-table.md) | Batch insert API used by `PrismaTrainingMaxHistoryRepository.appendHistoryEntries`. |
| [Martin Fowler — Event Sourcing](https://martinfowler.com/eaaDev/EventSourcing.html) | [ADR-017](adr/ADR-017-training-max-history-table.md) | Background pattern: storing state changes as a sequence of events rather than deriving history post-hoc from current state. The `training_max_history` table is a lightweight application of this principle. |
| [PostgreSQL 16 — Serial types](https://www.postgresql.org/docs/16/datatype-numeric.html#DATATYPE-SERIAL) | [ADR-017](adr/ADR-017-training-max-history-table.md) | Amendment 1: `SERIAL` creates a sequence owned by the column, which gives `seq` its values. |
| [PostgreSQL 16 — GRANT](https://www.postgresql.org/docs/16/sql-grant.html), [ALTER DEFAULT PRIVILEGES](https://www.postgresql.org/docs/16/sql-alterdefaultprivileges.html) | [ADR-017](adr/ADR-017-training-max-history-table.md) | Amendment 1: `USAGE` on a sequence lets a role call `nextval`; default privileges extend it to later sequences. |
| [E. F. Codd — A Relational Model of Data for Large Shared Data Banks (1970)](https://doi.org/10.1145/362384.362685) | [ADR-037](adr/ADR-037-schedule-dates-program-days.md) | §2 defines redundancy (data derivable from other data) and the consistency problems it causes. This is why ADR-037 derives a scheduled workout's `(week, offset)` from the program instead of storing a copy on `cycle_scheduled_workout` (renamed `macrocycle_scheduled_workout` by ADR-038). |
| [PostgreSQL 16 — ALTER TABLE](https://www.postgresql.org/docs/16/sql-altertable.html), [ALTER POLICY](https://www.postgresql.org/docs/16/sql-alterpolicy.html) | [ADR-038](adr/ADR-038-training-time-vocabulary.md) | `RENAME`, `RENAME COLUMN` and `RENAME CONSTRAINT` keep data, grants and RLS policies attached, so the cycle→macrocycle rename is a rename-only migration. |
| [Prisma — Customizing migrations](https://www.prisma.io/docs/orm/prisma-migrate/workflows/customizing-migrations) | [ADR-038](adr/ADR-038-training-time-vocabulary.md) | Hand-editing a migration to rename a field instead of Prisma's default drop-and-create. |
| [E. F. Codd — A Relational Model of Data for Large Shared Data Banks (1970)](https://doi.org/10.1145/362384.362685) | [ADR-039](adr/ADR-039-focus-block-persistence.md) | §2 redundancy again: a focus block's status is derived from its dates on every read rather than stored. |
| [PostgreSQL 16 — JSON Types](https://www.postgresql.org/docs/16/datatype-json.html) | [ADR-039](adr/ADR-039-focus-block-persistence.md) | `jsonb` for a focus block's pool and timer and for the per-workout focus day state, each read and written whole. |
| [Prisma — `createMany` / `skipDuplicates`](https://www.prisma.io/docs/orm/reference/prisma-client-reference#createmany) | [ADR-039](adr/ADR-039-focus-block-persistence.md) | Idempotent creation of auto-roll successors on read, against the `(userId, series, start)` unique constraint. |
| [PostgreSQL 16 — Row Security Policies](https://www.postgresql.org/docs/16/ddl-rowsecurity.html) | [ADR-039](adr/ADR-039-focus-block-persistence.md) | Forced RLS and an isolation policy on `focus_block` and `focus_day_state`. |
| [ECMA-402 — `Intl.DateTimeFormat` `timeZone` option](https://tc39.es/ecma402/#sec-createdatetimeformat) | [ADR-039](adr/ADR-039-focus-block-persistence.md) | Amendment 1: the web server turns the browser's recorded IANA zone into the user's calendar day, falling back to UTC on an unknown zone. |
| [RFC 6265 — HTTP State Management Mechanism](https://www.rfc-editor.org/rfc/rfc6265) | [ADR-039](adr/ADR-039-focus-block-persistence.md) | Amendment 1: the `tz` cookie that carries the browser's time zone to Server Components. |
| [PostgreSQL 16 — `ALTER TABLE`](https://www.postgresql.org/docs/16/sql-altertable.html) | [ADR-039](adr/ADR-039-focus-block-persistence.md) | Amendment 2: the progression migration turns `FORCE ROW LEVEL SECURITY` off around its UPDATE and back on. |
| [PostgreSQL 16 — Multiple Statements in a Simple Query](https://www.postgresql.org/docs/16/protocol-flow.html#PROTOCOL-FLOW-MULTI-STATEMENT) | [ADR-039](adr/ADR-039-focus-block-persistence.md) | Amendment 2: a migration file sent as one query string runs as one transaction, so a failure leaves FORCE on. |
| [PostgreSQL 16 — Explicit locking, row-level locks](https://www.postgresql.org/docs/16/explicit-locking.html#LOCKING-ROWS), [Read Committed isolation](https://www.postgresql.org/docs/16/transaction-iso.html#XACT-READ-COMMITTED) | [ADR-039](adr/ADR-039-focus-block-persistence.md) | Amendment 5: a pool write reads its block under `FOR UPDATE`, so a concurrent edit to the block lands first and the write's next statement sees it (#1230). |
| [Martin Fowler — Optimistic Offline Lock](https://martinfowler.com/eaaCatalog/optimisticOfflineLock.html) | [ADR-039](adr/ADR-039-focus-block-persistence.md) | Amendment 5: the version-check alternative, rejected for #1230 because every block-writing client would have to send a version and retry. Amendment 7 adopts it as an optional version on `PATCH /focus/blocks/:id`, refused with a 409 when stale (#1287). |
| [Bell et al. — Integrating Deloading into Strength and Physique Sports Training Programmes: Delphi consensus (2023)](https://pmc.ncbi.nlm.nih.gov/articles/PMC10511399/) | [ADR-039](adr/ADR-039-focus-block-persistence.md) | Amendment 8: coaches accept reducing or removing accessory work in a deload, the basis for a focus block's Reduce and Skip (#2234). |
| [Jim Wendler — Boring But Big](https://www.jimwendler.com/blogs/jimwendler-com/101077382-boring-but-big) | [ADR-039](adr/ADR-039-focus-block-persistence.md) | Amendment 8: the deload week's 5×10 → 3×10, which the deload Reduce's halving rounded up matches (#2234). |
| [Coleman et al. — a one-week deload period during resistance training (2024)](https://pmc.ncbi.nlm.nih.gov/articles/PMC10809978/) | [ADR-039](adr/ADR-039-focus-block-persistence.md) | Amendment 8: a full week off cost strength gains, so the suggestion prefers Reduce unless missed reps call for Skip (#2234). |
| [Martin Fowler — Event Sourcing](https://martinfowler.com/eaaDev/EventSourcing.html) | [ADR-046](adr/ADR-046-supplement-storage.md) | The rejected alternative: the supplement change log as the only source of truth, replayed for the current stack (#1374). |
| [Martin Fowler — Audit Log](https://martinfowler.com/eaaDev/AuditLog.html) | [ADR-046](adr/ADR-046-supplement-storage.md) | The simpler log for display, which can't rebuild a past stack or restore a removed item (#1374). |
| [PostgreSQL 16 — Row Security Policies](https://www.postgresql.org/docs/16/ddl-rowsecurity.html), [Unique constraints and primary keys](https://www.postgresql.org/docs/16/ddl-constraints.html#DDL-CONSTRAINTS-PRIMARY-KEYS) | [ADR-046](adr/ADR-046-supplement-storage.md) | Forced RLS on every supplement table; the `(userId, seq)` key, the backstop against a writer that skips the supplement write lock (#1374). |
| [Prisma — Interactive transactions](https://www.prisma.io/docs/orm/prisma-client/queries/transactions#interactive-transactions) | [ADR-046](adr/ADR-046-supplement-storage.md) | A supplement save's state and log entries commit together (#1374). |
| [Prisma — Relation queries (nested `select`)](https://www.prisma.io/docs/orm/prisma-client/queries/relation-queries) | [ADR-048](adr/ADR-048-custom-program-length-on-spec-rows.md) | Reads a custom program's length and its spec rows in one call (#1552). |
| [class-validator — Validation decorators](https://github.com/typestack/class-validator#validation-decorators) | [ADR-048](adr/ADR-048-custom-program-length-on-spec-rows.md) | The `@IsInt`, `@Min` and `@Max` bounds on a custom program's length (#1552). |
| [Alistair Cockburn — Hexagonal Architecture (2005)](https://alistair.cockburn.us/hexagonal-architecture/) | [ADR-048](adr/ADR-048-custom-program-length-on-spec-rows.md) | The spec repository adapter, not each caller, looks up the length (#1552). |
| [PostgreSQL 16 — Advisory lock functions](https://www.postgresql.org/docs/16/functions-admin.html#FUNCTIONS-ADVISORY-LOCKS) | [ADR-046](adr/ADR-046-supplement-storage.md) | The per-user supplement write lock, `pg_advisory_xact_lock`, that serializes writes (#1374). |
| [PostgreSQL 16 — Row Security Policies](https://www.postgresql.org/docs/16/ddl-rowsecurity.html) | [ADR-049](adr/ADR-049-per-lifter-lift-aliases.md) | The `lift_alias_user_isolation` policy, forced for the table owner too (#1574). |
| [Prisma — CRUD, create multiple records](https://www.prisma.io/docs/orm/prisma-client/queries/crud#create-multiple-records) | [ADR-049](adr/ADR-049-per-lifter-lift-aliases.md) | `createMany` with `skipDuplicates`, after deleting the names being saved: remembering a spelling again points it at the lift chosen last (#1574). |
| [PostgreSQL 16 — GRANT](https://www.postgresql.org/docs/16/sql-grant.html), [REVOKE](https://www.postgresql.org/docs/16/sql-revoke.html) | [ADR-046](adr/ADR-046-supplement-storage.md) | The supplement change log is append-only for `lifting_app` (#1374). |
| [Google Drive Help — Share files from Google Drive](https://support.google.com/drive/answer/2494822) | [ADR-040](adr/ADR-040-google-sheets-link-import.md) | "Anyone with the link" sharing, the access the Google Sheets import relies on instead of OAuth. |
| [Google Visualization API — Query Language data types](https://developers.google.com/chart/interactive/docs/querylanguage#data-types) | [ADR-040](adr/ADR-040-google-sheets-link-import.md) | One data type per column, which is why the `gviz` CSV endpoint was rejected for the logbook's mixed Notes column. |
| [ECMA-376 — Office Open XML File Formats](https://ecma-international.org/publications-and-standards/standards/ecma-376/) | [ADR-040](adr/ADR-040-google-sheets-link-import.md) | The SpreadsheetML parts, cell types and built-in number formats `xlsx-to-tables.ts` reads. |
| [fflate](https://github.com/101arrowz/fflate) | [ADR-040](adr/ADR-040-google-sheets-link-import.md) | `unzipSync` with a per-file `filter`, used to inflate only the needed XLSX parts after checking each part's size. |
| [@xmldom/xmldom](https://github.com/xmldom/xmldom) | [ADR-040](adr/ADR-040-google-sheets-link-import.md) | W3C DOM `DOMParser` for Node, used to read the XLSX parts' XML. |
| [PostgreSQL 16 — Row Security Policies](https://www.postgresql.org/docs/16/ddl-rowsecurity.html) | [ADR-041](adr/ADR-041-lift-modification-storage.md) | Forced RLS and an isolation policy on `lift_modification`. |
| [PostgreSQL 16 — `ALTER TABLE`, Notes](https://www.postgresql.org/docs/16/sql-altertable.html#SQL-ALTERTABLE-NOTES), [Arrays](https://www.postgresql.org/docs/16/arrays.html) | [ADR-041](adr/ADR-041-lift-modification-storage.md) | `lift_record.modifications` is a `text[]`, and adding it with a constant default doesn't rewrite the table. |
| [Prisma — `createManyAndReturn`](https://www.prisma.io/docs/orm/reference/prisma-client-reference#createmanyandreturn) | [ADR-041](adr/ADR-041-lift-modification-storage.md) | The bulk write a join table would need, one reason `text[]` was chosen over it. |
| [PostgreSQL 16 — Row Security Policies](https://www.postgresql.org/docs/16/ddl-rowsecurity.html) | [ADR-042](adr/ADR-042-macrocycle-table-and-numbering.md) | Forced RLS and an isolation policy on `macrocycle`. |
| [Prisma — Error message reference, `P2002`](https://www.prisma.io/docs/orm/reference/error-reference#p2002) | [ADR-042](adr/ADR-042-macrocycle-table-and-numbering.md) | The unique-key violation the adapter maps to a 409 `macrocycle-number-taken`. |
| [PostgreSQL 16 — `INSERT`, `ON CONFLICT`](https://www.postgresql.org/docs/16/sql-insert.html#SQL-ON-CONFLICT), [PL/pgSQL `GET DIAGNOSTICS`](https://www.postgresql.org/docs/16/plpgsql-statements.html#PLPGSQL-STATEMENTS-DIAGNOSTICS) | [ADR-042](adr/ADR-042-macrocycle-table-and-numbering.md) | `macrocycle_backfill_rows()` skips existing rows and reports how many it inserted, so it can run again. |
| [PostgreSQL 16 — Explicit locking, row-level locks](https://www.postgresql.org/docs/16/explicit-locking.html#LOCKING-ROWS) | [ADR-042](adr/ADR-042-macrocycle-table-and-numbering.md) | A second insert of a key held by an uncommitted transaction waits, then fails, which the concurrency test relies on. |
| [PostgreSQL 16 — Advisory lock functions](https://www.postgresql.org/docs/16/functions-admin.html#FUNCTIONS-ADVISORY-LOCKS) | [ADR-042](adr/ADR-042-macrocycle-table-and-numbering.md) | Macrocycle writes take a per-user advisory lock shared without waiting, and imports take it exclusive, waiting for shared holders; both release at transaction end (#1198). |
| [PostgreSQL 16 — `lock_timeout`](https://www.postgresql.org/docs/16/runtime-config-client.html#GUC-LOCK-TIMEOUT), [`set_config`](https://www.postgresql.org/docs/16/functions-admin.html#FUNCTIONS-ADMIN-SET), [error codes](https://www.postgresql.org/docs/16/errcodes-appendix.html) | [ADR-042](adr/ADR-042-macrocycle-table-and-numbering.md) | An import waits up to 5 seconds for the lock, under a `lock_timeout` set for its transaction only; a wait that runs out is SQLSTATE `55P03`, answered with a 409 `macrocycle-busy` (#1198). |
| [PostgreSQL 16 source — lock manager README](https://github.com/postgres/postgres/blob/REL_16_STABLE/src/backend/storage/lmgr/README) | [ADR-042](adr/ADR-042-macrocycle-table-and-numbering.md) | A shared request queues behind a waiting exclusive one, so page writes get `import-in-progress` while an import waits (#1198). |
| [PostgreSQL 16 — `CREATE TABLE`, non-deferred uniqueness constraints](https://www.postgresql.org/docs/16/sql-createtable.html#SQL-CREATETABLE-COMPATIBILITY) | [ADR-042](adr/ADR-042-macrocycle-table-and-numbering.md) | A non-deferrable unique key is checked row by row, so the renumbering moves rows through temporary negative numbers (#1199). |
| [PostgreSQL 16 — Explicit locking, deadlocks](https://www.postgresql.org/docs/16/explicit-locking.html#LOCKING-DEADLOCKS) | [ADR-042](adr/ADR-042-macrocycle-table-and-numbering.md) | Two shared holders upgrading the lock at once deadlock, and the aborted one gets a 409 `macrocycle-busy` (#1199). |
| [Prisma CLI reference, `migrate deploy`](https://www.prisma.io/docs/orm/reference/prisma-cli-reference#migrate-deploy) | [ADR-042](adr/ADR-042-macrocycle-table-and-numbering.md) | It applies only pending migrations, so the renumbering moved to a new name after staging applied a draft under the old one (#1200). |
| [PostgreSQL 16 — `max_locks_per_transaction`](https://www.postgresql.org/docs/16/runtime-config-locks.html#GUC-MAX-LOCKS-PER-TRANSACTION), [advisory locks](https://www.postgresql.org/docs/16/explicit-locking.html#ADVISORY-LOCKS) | [ADR-042](adr/ADR-042-macrocycle-table-and-numbering.md) | The migration holds one advisory lock per user until it commits, bounded by the shared lock table (#1200). |
| [PostgreSQL 16 — Role membership](https://www.postgresql.org/docs/16/role-membership.html), [role attributes](https://www.postgresql.org/docs/16/role-attributes.html) | [ADR-042](adr/ADR-042-macrocycle-table-and-numbering.md) | The migrator's `cloudsqlsuperuser` membership doesn't make it bypass row-level security, so the renumbering turns FORCE off for its tables (#1200). |
| [PostgreSQL 16 — System information functions, `row_security_active`](https://www.postgresql.org/docs/16/functions-info.html#FUNCTIONS-INFO-ACCESS-TABLE) | [ADR-042](adr/ADR-042-macrocycle-table-and-numbering.md) | The renumbering steps refuse to run while row-level security would hide their rows from the caller (#1200). |
| [PostgreSQL 16 — Row Security Policies](https://www.postgresql.org/docs/16/ddl-rowsecurity.html) | [ADR-043](adr/ADR-043-lift-progression-resolution-and-storage.md) | The new progression columns inherit the forced RLS on `lift_metadata`, `user_settings` and `custom_program_spec`. |
| [PostgreSQL 16 — `ALTER TABLE`, Notes](https://www.postgresql.org/docs/16/sql-altertable.html#SQL-ALTERTABLE-NOTES), [`UPDATE`](https://www.postgresql.org/docs/16/sql-update.html) | [ADR-043](adr/ADR-043-lift-progression-resolution-and-storage.md) | Nullable columns added without a rewrite, and an idempotent `UPDATE ... WHERE progression IS NULL` backfill. |
| [Prisma — Customizing migrations](https://www.prisma.io/docs/orm/prisma-migrate/workflows/customizing-migrations) | [ADR-043](adr/ADR-043-lift-progression-resolution-and-storage.md) | The `amrap_gated` backfill is a hand-written data migration of its own, so a db e2e test can run it. |
| [class-validator — decorators and custom validation classes](https://github.com/typestack/class-validator#validation-decorators) | [ADR-043](adr/ADR-043-lift-progression-resolution-and-storage.md) | `@IsIn` rejects an unknown type or `rpe`; the `IsAtMostSibling` constraint rejects a range whose bottom is above its top. |
| [Prisma — Aggregation, grouping, and summarizing](https://www.prisma.io/docs/orm/prisma-client/queries/aggregation-grouping-summarizing#group-by) | [ADR-043](adr/ADR-043-lift-progression-resolution-and-storage.md) | `groupBy` emits SQL `GROUP BY`, so `getLastSessions` finds each lift's latest session without reading its sets (#1252 amendment). |
| [PostgreSQL 16 — `ALTER TABLE`](https://www.postgresql.org/docs/16/sql-altertable.html) | [ADR-043](adr/ADR-043-lift-progression-resolution-and-storage.md) | The backfill rerun turns `FORCE ROW LEVEL SECURITY` off for the owner and back on in one transaction, since the migrator isn't superuser or `BYPASSRLS` (#1236 amendment). |
| [PostgreSQL 16 — Row Security Policies](https://www.postgresql.org/docs/16/ddl-rowsecurity.html), [`CREATE POLICY`](https://www.postgresql.org/docs/16/sql-createpolicy.html) | [ADR-044](adr/ADR-044-data-snapshots-and-expiry-job.md) | Forced policies bind the table owner, so the expiry job reads expired snapshots through owner-only `SELECT` and `DELETE` policies that combine with the isolation policy by `OR` (#1309). |
| [PostgreSQL 16 — `ALTER TABLE`](https://www.postgresql.org/docs/16/sql-altertable.html), [System information functions](https://www.postgresql.org/docs/16/functions-info.html) | [ADR-044](adr/ADR-044-data-snapshots-and-expiry-job.md) | Toggling `FORCE` takes an `ACCESS EXCLUSIVE` lock, the rejected route; the policies read the owner with `pg_get_userbyid` (#1309). |
| [Prisma — `createMany`](https://www.prisma.io/docs/orm/reference/prisma-client-reference#createmany), [Google Cloud — Execute jobs](https://cloud.google.com/run/docs/execute/jobs), [Node.js — `zlib`](https://nodejs.org/api/zlib.html) | [ADR-044](adr/ADR-044-data-snapshots-and-expiry-job.md) | Restore inserts with `skipDuplicates`; the daily workflow runs the job with `--wait`; snapshots are gzip-compressed JSON, compressed off the event loop (#1309). |
| [PostgreSQL 16 — Repeatable Read](https://www.postgresql.org/docs/16/transaction-iso.html#XACT-REPEATABLE-READ), [Row-Level Locks](https://www.postgresql.org/docs/16/explicit-locking.html#LOCKING-ROWS), [`AT TIME ZONE`](https://www.postgresql.org/docs/16/functions-datetime.html#FUNCTIONS-DATETIME-ZONECONVERT) | [ADR-044](adr/ADR-044-data-snapshots-and-expiry-job.md) | Clear stays `READ COMMITTED`, since `REPEATABLE READ` would fix its view before the lock wait, and locks the rows it saves with `FOR UPDATE`; expiry compares the UTC wall-clock `expiresAt` in UTC whatever the session's zone (#1309). |

---

## Training Science

| Source | Cited In | Relevance |
|---|---|---|
| [Pelland et al. (2025), *The Resistance Training Dose Response*, Sports Medicine](https://link.springer.com/article/10.1007/s40279-025-02344-w) | [ADR-036](adr/ADR-036-muscle-group-defaults-and-fractional-set-counts.md) | Meta-regression that compares three ways to count indirect sets: direct (0), fractional (0.5) and total (1). ADR-036's weekly counts use the fractional method: primary muscle 1, secondary ½. |
| [Rodríguez-Ridao et al. (2020), IJERPH 17(19):7339](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7579505/) | [ADR-036](adr/ADR-036-muscle-group-defaults-and-fractional-set-counts.md) | EMG study of five bench inclinations. Upper-chest activity peaks at 30°, and above 45° the anterior deltoid takes over. This is why incline pressing is treated as a chest-emphasis question rather than a separate movement direction. |
| [r/bodyweightfitness — Recommended Routine](https://redditbwf.github.io/wiki/recommended_routine.html) | [ADR-036](adr/ADR-036-muscle-group-defaults-and-fractional-set-counts.md) | A community convention, not research. It pairs dips with pull-ups and push-ups with rows, which supports classifying the dip as a vertical push relative to the torso. |
| Bompa & Buzzichelli (2018), *Periodization: Theory and Methodology of Training*, 6th ed., Human Kinetics, ISBN 978-1-4925-4480-7 | [ADR-038](adr/ADR-038-training-time-vocabulary.md) | The macrocycle / mesocycle / microcycle hierarchy the code and UI adopt. |
| [Issurin (2010), *New Horizons for the Methodology and Physiology of Training Periodization*, Sports Medicine 40(3):189–206](https://doi.org/10.2165/11319770-000000000-00000) | [ADR-038](adr/ADR-038-training-time-vocabulary.md) | Block periodization: why "block" is a synonym for mesocycle, used as the UI label. |
| Wendler (2011), *5/3/1*, 2nd ed., Jim Wendler LLC | [ADR-038](adr/ADR-038-training-time-vocabulary.md) | Defines the 5/3/1 "cycle" as a 4-week block with a deload — the lifter usage that made the old "Cycle" label ambiguous. |

---

## Observability

| Source | Cited In | Relevance |
|---|---|---|
| [OpenTelemetry — Specification](https://opentelemetry.io/docs/specs/otel/) | [ADR-018](adr/ADR-018-observability-stack.md) | Normative OTel protocol and SDK contract; the wire format every exporter and collector implements. |
| [OpenTelemetry — JavaScript / Node.js SDK](https://opentelemetry.io/docs/languages/js/) | [ADR-018](adr/ADR-018-observability-stack.md) | The `@opentelemetry/sdk-node` package documentation used by `apps/api/src/otel.ts`. |
| [OpenTelemetry — Collector](https://opentelemetry.io/docs/collector/) | [ADR-018](adr/ADR-018-observability-stack.md) | Collector receiver/processor/exporter pipeline model; supports the DaemonSet vs. sidecar topology decision. |
| [Grafana Cloud — Send data via OTLP](https://grafana.com/docs/grafana-cloud/send-data/otlp/) | [ADR-018](adr/ADR-018-observability-stack.md) | Ingestion contract for the chosen backend; defines the OTLP endpoint, authentication model, and per-signal limits. |
| [Grafana Tempo — Documentation](https://grafana.com/docs/tempo/latest/) | [ADR-018](adr/ADR-018-observability-stack.md) | The trace store; covers OTLP ingest and Grafana integration used by the local docker-compose verification path. |
| [Grafana Loki — Documentation](https://grafana.com/docs/loki/latest/) | [ADR-018](adr/ADR-018-observability-stack.md) | The log store; covers LogQL and the `traceID` derived field used to jump from log lines to traces. |
| [Grafana Mimir — Documentation](https://grafana.com/docs/mimir/latest/) | [ADR-018](adr/ADR-018-observability-stack.md) | The Prometheus-compatible metrics store; alert rule format is identical to upstream Prometheus. |
| [W3C — Trace Context](https://www.w3.org/TR/trace-context/) | [ADR-018](adr/ADR-018-observability-stack.md), [ADR-033](adr/ADR-033-log-header-allowlist.md) | The `traceparent` / `tracestate` HTTP header format used to propagate trace context from `apps/web` to `apps/api`; ADR-033 allowlists both for logging as non-credential correlation IDs. |
| [Prisma — OpenTelemetry tracing](https://www.prisma.io/docs/orm/prisma-client/observability-and-logging/opentelemetry-tracing) | [ADR-018](adr/ADR-018-observability-stack.md) | Documents `previewFeatures = ["tracing"]` in `schema.prisma`, required for `@prisma/instrumentation` to attach. |
| [`nestjs-pino` README](https://github.com/iamolegga/nestjs-pino) | [ADR-018](adr/ADR-018-observability-stack.md) | The pino integration for NestJS; documents the `formatters` hook used to inject `trace_id` / `span_id`. |
| [NestJS — Techniques: Logger](https://docs.nestjs.com/techniques/logger) | [ADR-018](adr/ADR-018-observability-stack.md) | Official NestJS guide for replacing the built-in logger, which is what `nestjs-pino` does. |
| [Pino — Documentation](https://getpino.io/) | [ADR-018](adr/ADR-018-observability-stack.md) | The underlying JSON logger; covers serialization performance and the formatter API. |
| [`@vercel/otel`](https://vercel.com/docs/observability/otel-overview) | [ADR-018](adr/ADR-018-observability-stack.md) | Next.js's officially-recommended OTel wrapper; integrates with Next.js's instrumentation hook. |
| [Next.js — OpenTelemetry](https://nextjs.org/docs/app/building-your-application/optimizing/open-telemetry) | [ADR-018](adr/ADR-018-observability-stack.md) | The instrumentation API in Next.js 16 used by `apps/web/instrumentation.ts`. |
| [Google SRE Book — Monitoring Distributed Systems](https://sre.google/sre-book/monitoring-distributed-systems/) | [ADR-018](adr/ADR-018-observability-stack.md) | The RED/USE framing the initial alert rules are built on. |
| [Prometheus — Alerting Rules](https://prometheus.io/docs/prometheus/latest/configuration/alerting_rules/) | [ADR-018](adr/ADR-018-observability-stack.md) | The alert rule syntax used in `infra/observability/alerts/api.yaml`. |
| [CNCF — OpenTelemetry project page](https://www.cncf.io/projects/opentelemetry/) | [ADR-018](adr/ADR-018-observability-stack.md) | Supports the "de facto standard" framing of the OTel decision. |
| [Google SRE Workbook — Chapter 5: Alerting on SLOs](https://sre.google/workbook/alerting-on-slos/) | [ADR-019](adr/ADR-019-slo-methodology.md) | Canonical burn-rate alerting methodology; defines the burn-rate concept, two-window strategy, and the 14×/6×/3× rate thresholds. |
| [Google SRE Book — Chapter 4: Service Level Objectives](https://sre.google/sre-book/service-level-objectives/) | [ADR-019](adr/ADR-019-slo-methodology.md) | Foundational SLO framing: SLI → SLO → error budget chain, measurement window semantics, and conservative target rationale. |
| [Google SRE Book — Chapter 6: Monitoring Distributed Systems](https://sre.google/sre-book/monitoring-distributed-systems/) | [ADR-018](adr/ADR-018-observability-stack.md), [ADR-019](adr/ADR-019-slo-methodology.md) | The four golden signals and symptom-vs-cause alert framing. |
| [Prometheus — Recording Rules](https://prometheus.io/docs/prometheus/latest/configuration/recording_rules/) | [ADR-019](adr/ADR-019-slo-methodology.md) | Required for efficient evaluation of 28-day burn-rate expressions; authoritative syntax reference. |
| [OpenSLO — Specification](https://openslo.com/) | [ADR-019](adr/ADR-019-slo-methodology.md) | YAML open standard for SLO definition; informs the `docs/operations/slo.md` format. |
| [OpenTelemetry Collector contrib — `tail_sampling` processor](https://github.com/open-telemetry/opentelemetry-collector-contrib/tree/main/processor/tailsamplingprocessor) | [ADR-020](adr/ADR-020-tail-based-sampling-policy.md) | Authoritative documentation for the `tail_sampling` processor; covers all policy types, `decision_wait` semantics, and known limitations. |
| [OpenTelemetry — Sampling](https://opentelemetry.io/docs/concepts/sampling/) | [ADR-020](adr/ADR-020-tail-based-sampling-policy.md) | Conceptual overview of head-based vs. tail-based sampling; basis for the Rationale framing in ADR-020. |
| [W3C Trace Context — `traceparent` and the sampled flag](https://www.w3.org/TR/trace-context/#sampled-flag) | [ADR-020](adr/ADR-020-tail-based-sampling-policy.md) | Defines the `-00`/`-01` flag as the caller's recording hint; basis for the #1343 addendum. |
| [OpenTelemetry — SDK specification: built-in samplers](https://opentelemetry.io/docs/specs/otel/trace/sdk/#built-in-samplers) | [ADR-020](adr/ADR-020-tail-based-sampling-policy.md) | Defines `AlwaysOn`, `ParentBased` and the `OTEL_TRACES_SAMPLER` values chosen between in the #1343 addendum. |
| [WHATWG Fetch Standard — CORS protocol & the `Origin` header](https://fetch.spec.whatwg.org/#origin-header) | [ADR-020](adr/ADR-020-tail-based-sampling-policy.md) | Primary spec behind the #806 addendum: when browsers attach `Origin` and which requests are CORS-"simple" (no preflight); why `sendBeacon` reaches the sink cross-origin and why the same-origin guard keys on `Origin`. |
| [MDN — `Navigator.sendBeacon()`](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/sendBeacon) | [ADR-020](adr/ADR-020-tail-based-sampling-policy.md) | The browser API `apps/web` uses to post client errors; its fire-and-forget, unload-surviving, CORS-simple semantics, referenced by the #806 addendum. |
| [npm — `overrides` configuration](https://docs.npmjs.com/cli/v10/configuring-npm/package-json#overrides) | [ADR-024](adr/ADR-024-prisma-otel-sdk-override.md) | Official npm docs for the `overrides` field; covers the scoped `{ "package": { "dep": "version" } }` syntax used to force a single `@opentelemetry/sdk-trace-base` version for `@prisma/instrumentation`. |
| [Prisma — OpenTelemetry tracing](https://www.prisma.io/docs/orm/prisma-client/observability-and-logging/opentelemetry-tracing) | [ADR-024](adr/ADR-024-prisma-otel-sdk-override.md) | Documents `@prisma/instrumentation` setup and the `previewFeatures = ["tracing"]` requirement in `schema.prisma`. |
| [OpenTelemetry JavaScript — Changelog (v2.0)](https://github.com/open-telemetry/opentelemetry-js/blob/main/CHANGELOG.md) | [ADR-024](adr/ADR-024-prisma-otel-sdk-override.md) | Documents the v1 → v2 breaking changes to `sdk-trace-base` that produce the `getActiveSpanProcessor` crash when two SDK versions coexist. |
| [Pino — Redaction](https://getpino.io/#/docs/redaction) | [ADR-033](adr/ADR-033-log-header-allowlist.md) | The `redact.paths` mechanism and its path syntax; establishes that redaction is denylist-only and that wildcards match all keys at a level, not a name pattern — the limitation that motivates the allowlist serializer. |
| [Pino — `serializers` option](https://getpino.io/#/docs/api?id=serializers-object) | [ADR-033](adr/ADR-033-log-header-allowlist.md) | The serializer hook used to filter `req` / `res` headers down to an allowlist before serialization. |
| [pino-std-serializers — README](https://github.com/pinojs/pino-std-serializers#readme) | [ADR-033](adr/ADR-033-log-header-allowlist.md) | `pino.stdSerializers.req` / `.res`, the standard serializers the config runs first and then post-processes to replace `headers` while preserving method / url / statusCode. |
| [pino-http — Custom serializers](https://github.com/pinojs/pino-http#custom-serializers) | [ADR-033](adr/ADR-033-log-header-allowlist.md) | Default wrapping of custom serializers around the standard ones, and the `wrapSerializers: false` option the config sets (#1127). |
| [pino-http — `customProps` option](https://github.com/pinojs/pino-http#pinohttpopts-stream) | [ADR-033](adr/ADR-033-log-header-allowlist.md) | The hook that adds `user_tag` to the request log line, called again when the response finishes, after `AuthGuard` has run (#1759). |
| [OpenTelemetry semantic conventions — End user](https://opentelemetry.io/docs/specs/semconv/registry/attributes/enduser/) | [ADR-033](adr/ADR-033-log-header-allowlist.md) | Defines `enduser.pseudo.id`, the span attribute for a pseudonymous user identifier (#1759). |
| [RFC 2104 — HMAC](https://www.rfc-editor.org/rfc/rfc2104) | [ADR-033](adr/ADR-033-log-header-allowlist.md) | The keyed hash that makes the user tag stable per user but irreversible without the key (#1759). |
| [OWASP — Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) | [ADR-033](adr/ADR-033-log-header-allowlist.md) | Normative guidance that access tokens, session identifiers, and authorization headers must never be written to logs — the rule ADR-033 enforces by default. |
| [Terraform provider `grafana/grafana`](https://registry.terraform.io/providers/grafana/grafana/latest/docs), [Grafana Cloud — Infrastructure as code with Terraform](https://grafana.com/docs/grafana-cloud/developer-resources/infrastructure-as-code/terraform/) | [ADR-045](adr/ADR-045-monitoring-source-of-truth.md) | The chosen single writer of Grafana Cloud alert rules, Alertmanager config and dashboards (#843). |
| [Grafana Mimir — `mimirtool`](https://grafana.com/docs/mimir/latest/manage/tools/mimirtool/) | [ADR-045](adr/ADR-045-monitoring-source-of-truth.md) | `rules load` / `alertmanager load`: the interim manual procedure, and the rejected deploy-step option (#843). |
| [Terraform — `terraform plan`](https://developer.hashicorp.com/terraform/cli/commands/plan) | [ADR-045](adr/ADR-045-monitoring-source-of-truth.md) | A plan reports drift between state, real infrastructure and configuration, the reason option B was chosen (#843). |

---

## Deployment Pipeline

| Source | Cited In | Relevance |
|---|---|---|
| [Next.js — Configuring Environment Variables](https://nextjs.org/docs/app/building-your-application/configuring/environment-variables) | [ADR-025](adr/ADR-025-web-image-per-env-build.md), [ADR-028](adr/ADR-028-web-runtime-public-config.md) | Authoritative on `NEXT_PUBLIC_*` build-time inlining; values are inlined into JavaScript sent to the browser and fixed at build time. ADR-025 cites it as the root cause forcing per-env builds; ADR-028 as the constraint the rename works around to inject config at runtime. |
| [Next.js — Route Segment Config: `dynamic`](https://nextjs.org/docs/app/api-reference/file-conventions/route-segment-config#dynamic) | [ADR-028](adr/ADR-028-web-runtime-public-config.md) | `force-dynamic` opts the root layout out of static prerendering so server-side `process.env` reads happen per request rather than being baked at build. |
| [Clerk — `<ClerkProvider>` `publishableKey` prop](https://clerk.com/docs/components/clerk-provider) | [ADR-028](adr/ADR-028-web-runtime-public-config.md) | The publishable key can be passed as a prop (runtime-key pattern) instead of relying on build-time env inlining — the mechanism that unblocks Clerk's synchronous client mount under runtime injection. |
| [OWASP — XSS Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html) | [ADR-028](adr/ADR-028-web-runtime-public-config.md) | Rationale for escaping `<` when serializing JSON into an inline `<script>` element (prevents `</script>` breakout), applied defensively in `publicConfigScript`. |
| [Docker — `ARG` and build-time variables](https://docs.docker.com/engine/reference/builder/#arg) | [ADR-025](adr/ADR-025-web-image-per-env-build.md) | Build-arg semantics; a build-arg change invalidates downstream layer cache, which is why the staging and prod web builds re-execute `RUN npx turbo run build` despite sharing the install layers. |
| [Clerk — Publishable Key](https://clerk.com/docs/deployments/clerk-environment-variables#clerk-publishable-key) | [ADR-025](adr/ADR-025-web-image-per-env-build.md) | Documents that the publishable key is environment-bound (one key per Clerk instance) and is required by `<ClerkProvider>` at client mount. |
| [`docker/build-push-action`](https://github.com/docker/build-push-action) | [ADR-025](adr/ADR-025-web-image-per-env-build.md), [ADR-029](adr/ADR-029-per-env-artifact-registry-push.md) | GitHub Action used to invoke `docker build`; `cache-from`/`cache-to: type=gha` semantics for GitHub Actions layer cache reuse. ADR-029 reuses the cached build to push the same image to the prod AR (a cache-resolve + push, not a rebuild). |
| [GitHub — Security hardening for GitHub Actions § Using third-party actions](https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions#using-third-party-actions) | [ADR-026](adr/ADR-026-ci-action-version-pinning.md) | GitHub's guidance on pinning third-party actions to a commit SHA vs. trusting first-party `actions/*` at tag level; the basis for keeping floating major tags. |
| [GitHub — Workflow syntax: `uses`](https://docs.github.com/en/actions/using-workflows/workflow-syntax-for-github-actions#jobsjob_idstepsuses) | [ADR-026](adr/ADR-026-ci-action-version-pinning.md) | Defines the `@ref` pinning forms (branch, tag, SHA) and their resolution semantics. |
| [GitHub Changelog — Actions: Node 16 → Node 20](https://github.blog/changelog/2023-09-22-github-actions-transitioning-from-node-16-to-node-20/) | [ADR-026](adr/ADR-026-ci-action-version-pinning.md) | The runner runtime-deprecation mechanism that drives ADR-026's re-audit trigger. |
| [Dependabot — Keeping your actions up to date](https://docs.github.com/en/code-security/dependabot/working-with-dependabot/keeping-your-actions-up-to-date-with-dependabot) | [ADR-026](adr/ADR-026-ci-action-version-pinning.md) | The config required to make a digest-pin strategy maintainable; its absence supports choosing floating tags. |
| [Prisma — Deploying database changes (production & testing)](https://www.prisma.io/docs/orm/prisma-migrate/workflows/development-and-production#production-and-testing-environments) | [ADR-027](adr/ADR-027-deploy-pipeline-migrations.md) | Establishes `prisma migrate deploy` as the production/CI command (applies pending migrations, never resets, no prompts); the command the migration job runs. |
| [Prisma — CLI reference: `migrate status`](https://www.prisma.io/docs/orm/reference/prisma-cli-reference#migrate-status) | [ADR-027](adr/ADR-027-deploy-pipeline-migrations.md) | Exit-code semantics used as the deploy-time drift guard appended after `migrate deploy`. |
| [Prisma — CLI reference: `migrate reset`](https://www.prisma.io/docs/orm/reference/prisma-cli-reference#migrate-reset) | [ADR-027](adr/ADR-027-deploy-pipeline-migrations.md) | Drops the schema and reapplies every migration; the staging PR database's migrate job runs it on each `pull_request` run (#1540). |
| [Prisma — Fixing failed migrations with `migrate resolve`](https://www.prisma.io/docs/orm/prisma-migrate/workflows/patching-and-hotfixing#fixing-failed-migrations-with-migrate-resolve) | [ADR-027](adr/ADR-027-deploy-pipeline-migrations.md) | The recovery path for a failed migration (forward-only model) cited under Consequences. |
| [Prisma — Error reference: P1001](https://www.prisma.io/docs/orm/reference/error-reference#p1001) | [ADR-027](adr/ADR-027-deploy-pipeline-migrations.md) | The "can't reach database server" error; one of the two migrate failures `staging.yml` (#2382) and `deploy.yml` (#2418) retry. |
| [Prisma — Advisory locking](https://www.prisma.io/docs/orm/prisma-migrate/workflows/development-and-production#advisory-locking) | [ADR-027](adr/ADR-027-deploy-pipeline-migrations.md) | `migrate deploy` takes a lock, so `deploy.yml` needn't wait out a leftover execution before it migrates (#2418). |
| [GitHub Docs — Using conditions to control job execution](https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/using-conditions-to-control-job-execution) | [ADR-027](adr/ADR-027-deploy-pipeline-migrations.md) | A job skipped by its `if` reports success, so a pull_request staging run that leaves staging alone still passes the required check (#3215). |
| [dorny/paths-filter — `predicate-quantifier`](https://github.com/dorny/paths-filter#usage) | [ADR-027](adr/ADR-027-deploy-pipeline-migrations.md) | With `every`, a file matches only if it matches all of a filter's negated patterns; what Preflight's `staging-filter` uses (#3215). |
| [Google Cloud — Create and execute Cloud Run jobs](https://cloud.google.com/run/docs/create-jobs) | [ADR-027](adr/ADR-027-deploy-pipeline-migrations.md) | The job resource and `gcloud run jobs execute --wait` semantics the pipeline relies on. |
| [Google Cloud — Cloud Run Admin API: `ExecutionStatus`](https://cloud.google.com/run/docs/reference/rest/v1/namespaces.executions#ExecutionStatus) | [ADR-027](adr/ADR-027-deploy-pipeline-migrations.md) | What an execution's `Completed` and `Started` conditions mean; how the migrate steps tell one Cloud Run never started, the other failure they retry, from a running one (#2428). |
| [Google Cloud — Connect from Cloud Run to Cloud SQL using private IP](https://cloud.google.com/sql/docs/postgres/connect-run#private-ip) | [ADR-027](adr/ADR-027-deploy-pipeline-migrations.md) | The in-VPC connectivity model that lets the job reach the private-IP-only database. |
| [Google Cloud — Configure Serverless VPC Access](https://cloud.google.com/vpc/docs/configure-serverless-vpc-access) | [ADR-027](adr/ADR-027-deploy-pipeline-migrations.md) | The connector that routes the job to the database's private IP. |
| [Google Cloud — Configure private IP for Cloud SQL](https://cloud.google.com/sql/docs/postgres/configure-private-ip) | [ADR-027](adr/ADR-027-deploy-pipeline-migrations.md) | Why a GitHub-hosted runner cannot reach the instance directly — the constraint driving the decision. |
| [Google Cloud — Artifact Registry: push and pull images](https://cloud.google.com/artifact-registry/docs/docker/pushing-and-pulling) | [ADR-029](adr/ADR-029-per-env-artifact-registry-push.md) | Authenticating to and pushing images to a Docker repository; the direct per-registry push ADR-029 adopts in place of a cross-project registry-to-registry copy. |
| [Google Cloud — Artifact Registry access control with IAM](https://cloud.google.com/artifact-registry/docs/access-control) | [ADR-029](adr/ADR-029-per-env-artifact-registry-push.md) | Defines `roles/artifactregistry.reader`/`writer`; the basis for asserting the prod SA needs only *write* on the prod AR and no longer *read* on the staging AR (least privilege). |
| [Docker — `docker buildx imagetools create`](https://docs.docker.com/reference/cli/docker/buildx/imagetools/create/) | [ADR-029](adr/ADR-029-per-env-artifact-registry-push.md) | The registry-to-registry copy command ADR-029 replaces; its source-manifest read is what required the cross-project reader grant. |
| [Docker — GitHub Actions cache backend (`type=gha`)](https://docs.docker.com/build/cache/backends/gha/) | [ADR-029](adr/ADR-029-per-env-artifact-registry-push.md) | The GHA cache backend (`cache-from`/`cache-to mode=max`) that lets the staging build's exported cache make the subsequent prod-AR push a cache-resolve rather than a rebuild. |

---

## Testing and CI

| Source | Cited In | Relevance |
|---|---|---|
| [Martin Fowler — The Practical Test Pyramid](https://martinfowler.com/articles/practical-test-pyramid.html) | [ADR-013](adr/ADR-013-testing-strategy.md) | The authoritative modern treatment of the test pyramid: what belongs at each layer and why lower layers should dominate by count; the unit/integration/e2e split and keeping business-logic assertions at the lowest viable layer come from here. |
| [Martin Fowler — Mocks Aren't Stubs](https://martinfowler.com/articles/mocksArentStubs.html) | [ADR-013](adr/ADR-013-testing-strategy.md) | Distinguishes the test-double types and explains why classical (state-based) testing with real or in-memory collaborators is preferred over mockist testing for repository adapters; the "no mocks for adapter tests" decision maps to the classical school described here. |
| [Martin Fowler — TestPyramid](https://martinfowler.com/bliki/TestPyramid.html) | [ADR-013](adr/ADR-013-testing-strategy.md) | The original bliki entry coining the pyramid shape and naming the "ice-cream cone" anti-pattern that results from inverting it with too many E2E tests. |
| [Testcontainers for Node.js](https://node.testcontainers.org/) | [ADR-013](adr/ADR-013-testing-strategy.md) | The library used to spin up ephemeral Postgres instances for repository adapter integration tests; each run gets a clean container with no shared state between runs. |
| [Jest](https://jestjs.io/) | [ADR-013](adr/ADR-013-testing-strategy.md) | The test runner used across all workspaces; chosen for first-class TypeScript support, snapshot testing, and compatibility with the Turborepo `test` pipeline task. |
| [Playwright](https://playwright.dev/) | [ADR-013](adr/ADR-013-testing-strategy.md) | The E2E test framework used in `apps/web/e2e/`; chosen over Cypress for multi-browser support, network interception, and stronger headless reliability in containerised CI. |
| [Clerk Backend API — Sign-in Tokens](https://clerk.com/docs/reference/backend-api/tag/Sign-in-Tokens) | [ADR-023](adr/ADR-023-staging-integration-test-design.md), [ADR-050](adr/ADR-050-mobile-client-architecture.md) | Official documentation for `createSignInToken`; describes the ticket strategy and the `strategy: 'ticket'` parameter used to bypass all auth factors including MFA. |
| [Clerk Testing — `@clerk/testing` Playwright overview](https://clerk.com/docs/testing/playwright/overview) | [ADR-023](adr/ADR-023-staging-integration-test-design.md) | Official guide for Playwright integration: `clerkSetup()`, `setupClerkTestingToken()`, and the recommended `storageState` pattern for session reuse. |
| [Playwright — Storage State (reuse signed-in state)](https://playwright.dev/docs/auth#reuse-signed-in-state) | [ADR-023](adr/ADR-023-staging-integration-test-design.md) | Canonical pattern for sharing auth state across tests; the global setup / `use.storageState` pairing implements this directly. |
| [GitHub — Managing a merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue) | [ADR-030](adr/ADR-030-github-merge-queue-adoption.md) | States plainly that merge queue requires organization ownership (any visibility), not just public visibility — the eligibility gate this repo currently fails (see #729). Also documents the required `merge_group` workflow trigger and the Build Concurrency / Merge limits settings. |
| [GitHub Actions — Events that trigger workflows § `merge_group`](https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/events-that-trigger-workflows#merge_group) | [ADR-030](adr/ADR-030-github-merge-queue-adoption.md) | The `checks_requested` activity type and `GITHUB_SHA`/`GITHUB_REF` semantics for merge-queue runs. |
| [dorny/paths-filter — README](https://github.com/dorny/paths-filter#readme) | [ADR-030](adr/ADR-030-github-merge-queue-adoption.md) | Confirms `merge_group` needs a real checkout + explicit `base` input, unlike the API-based `pull_request` diff. |
| [Google Cloud — Rollbacks, gradual rollouts, and traffic migration § revision tags](https://cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration#tags) | [ADR-030](adr/ADR-030-github-merge-queue-adoption.md) | A tag gives one revision its own URL; the alternative the 2026-11-15 amendment (#1052) rejected in favour of running the staging smoke test under the staging lock. |
| [GitHub Actions — Using conditions to control job execution](https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/using-conditions-to-control-job-execution) | [ADR-030](adr/ADR-030-github-merge-queue-adoption.md) | A job skipped by its `if` reports success and doesn't block a merge as a required check; the 2027-01-01 mobile-only fast lane skips Playwright, the DB tests and staging this way (#3548). |
| [GitHub REST API — Commit statuses](https://docs.github.com/en/rest/commits/statuses) | [ADR-031](adr/ADR-031-mandatory-review-gate.md) | The API Review Gate reports through; needs only `statuses: write` regardless of triggering event. |
| [GitHub REST API — Checks](https://docs.github.com/en/rest/checks) | [ADR-031](adr/ADR-031-mandatory-review-gate.md) | The alternative to the Commit Status API considered and not used, for reliability reasons across `issue_comment`-triggered runs. |
| [GitHub Docs — About status checks](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repository-settings/about-status-checks) | [ADR-031](adr/ADR-031-mandatory-review-gate.md) | Confirms required-check matching is by context/check name, independent of which API reported it. |
| [GitHub Actions — Events that trigger workflows § `issue_comment`](https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/events-that-trigger-workflows#issue_comment) | [ADR-031](adr/ADR-031-mandatory-review-gate.md) | Confirms PR comments (where the `/review` marker is posted) fire `issue_comment`, not `pull_request`. |

---

## Specification

| Source | Cited In | Relevance |
|---|---|---|
| [Chad Fowler — The Phoenix Primitives](https://chadfowler.com/regenerative-software/3mjfruwwuck2d/) | [ADR-060](adr/ADR-060-specification-catalogue.md) | The specification, evaluations, boundaries and provenance as what must survive deleting the code: the test that showed this repo's specification was scattered (#2645). |
| [Chad Fowler — The Specification Is Not a Document](https://chadfowler.com/regenerative-software/3mtgs36dnq22o/) | [ADR-060](adr/ADR-060-specification-catalogue.md) | Claims carry explicit authority and status, while vocabulary stays cheap to change: why each entry names its authority and why definitions get no IDs. |
| [Chad Fowler — The Generative Stack](https://chadfowler.com/regenerative-software/3miwhqqvwxc2x/) | [ADR-060](adr/ADR-060-specification-catalogue.md) | Evaluations as contracts that outlive an implementation: why tests cite catalogue IDs. |
| [Phoenix reference implementation — architecture](https://tangled.org/chadfowler.com/phoenix/blob/main/docs/ARCHITECTURE.md) | [ADR-060](adr/ADR-060-specification-catalogue.md) | The canonical graph of requirements, constraints, invariants and definitions the four catalogue files mirror; adopting the toolchain is a rejected alternative. |
| [Cucumber — Gherkin reference](https://cucumber.io/docs/gherkin/reference/) | [ADR-060](adr/ADR-060-specification-catalogue.md) | The `.feature` format the rejected Gherkin alternative would have used. |

---

## Case Studies

Empirical evidence from practitioners. Full case studies are in [`docs/case-studies.md`](case-studies.md).

| Source | Cited In | Relevance |
|---|---|---|
| [Trilon.io Blog](https://trilon.io/blog) | [ADR-011](adr/ADR-011-api-server-nestjs-and-express.md) | Posts from NestJS core contributors on module design, DI patterns, circular dependency resolution, and production deployment; primary source for NestJS startup overhead characterisation. |
| [Next.js 15 Upgrade Guide](https://nextjs.org/docs/app/building-your-application/upgrading/version-15) | [ADR-007](adr/ADR-007-nextjs-app-router-web-frontend.md) | Documents the reversal of the default `fetch` caching behaviour between Next.js 14 and 15; the primary production pain point identified in the App Router case study. |
| [Vercel Engineering Blog](https://vercel.com/blog/engineering) | [ADR-007](adr/ADR-007-nextjs-app-router-web-frontend.md) | Posts by the Next.js team on App Router adoption patterns and production operational experience. |
| [Introducing GKE Autopilot (GA announcement, February 2021)](https://cloud.google.com/blog/products/containers-kubernetes/introducing-gke-autopilot) | [ADR-009](adr/ADR-009-infrastructure-kubernetes-cloud-run.md) | Google's GA announcement documenting the Autopilot design rationale; supplements the overview docs with the motivation for the fully-managed node model. |
| [Cloud Run — Concurrency](https://cloud.google.com/run/docs/about-concurrency) | [ADR-009](adr/ADR-009-infrastructure-kubernetes-cloud-run.md) | Covers the concurrency model, CPU allocation, and minimum instances; directly relevant to cold start mitigation and cost profile. |
| [Cloud Run — Pricing](https://cloud.google.com/run/pricing) | [ADR-009](adr/ADR-009-infrastructure-kubernetes-cloud-run.md) | Authoritative source for the per-request cost model used in the ADR-009 A/B comparison table. |
| [ThoughtWorks Technology Radar — Hexagonal Architecture](https://www.thoughtworks.com/radar/techniques/hexagonal-architecture) | [ADR-002](adr/ADR-002-ports-and-adapters.md) | ThoughtWorks's ongoing assessment of the pattern; documents adapter proliferation and enforcement failure modes at team scale. |
| [Martin Fowler — BoundedContext](https://martinfowler.com/bliki/BoundedContext.html) | [ADR-002](adr/ADR-002-ports-and-adapters.md) | Relevant context on where adapter boundaries should align with domain boundaries. |
| [GitHub — The GitHub GraphQL API (September 2016)](https://github.blog/2016-09-14-the-github-graphql-api/) | [ADR-006](adr/ADR-006-rest-and-graphql-dual-transport.md) | The canonical production example of dual REST + GraphQL transport; documents the overfetching driver, client migration pattern, and permanent-commitment risk. |
| [Shopify Engineering Blog](https://shopify.engineering/) | [ADR-006](adr/ADR-006-rest-and-graphql-dual-transport.md) | Documents Shopify's GraphQL-first API strategy maintained alongside REST; covers N+1 batching and query complexity scoring. |
