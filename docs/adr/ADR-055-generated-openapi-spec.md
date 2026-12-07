# ADR-055: An OpenAPI Spec Generated From the TypeScript Contract

**Status:** Accepted
**Date:** 2026-12-06
**Issue:** [#1660](https://github.com/merickvaughn/lifting-logbook/issues/1660) (part of [#1617](https://github.com/merickvaughn/lifting-logbook/issues/1617), finding 7)
**Related:** [ADR-050](ADR-050-mobile-client-architecture.md) (mobile client), [ADR-052](ADR-052-api-route-versioning.md) (`/v1` routes), [ADR-053](ADR-053-api-error-body-and-codes.md) (error body)

---

## Context

A shipped mobile binary keeps calling the API long after it was built, so it needs a contract it
can be checked against. The contract lived in three hand-synced places: the request and response
types in `packages/types`, the class-validator DTOs in `apps/api`, and `packages/api-client`.
Nothing failed when they drifted, and a client outside the monorepo had no machine-readable
description at all.

The response types are TypeScript interfaces. Interfaces are erased at compile time, so
`@nestjs/swagger` can't see them at runtime: it lists routes, paths and status codes, but it needs
an `@ApiProperty` on every field of a class, or its CLI plugin at build time, to describe a schema.

## Decision

1. **The spec is generated, committed and checked.** `npm run openapi -w @lifting-logbook/api`
   writes [`apps/api/openapi/v1.json`](../../apps/api/openapi/v1.json). CI runs
   `npm run openapi:check -w @lifting-logbook/api`, which regenerates it and fails when the
   committed copy differs, naming the paths and schemas that changed and the command to run.
2. **Routes come from the running app.** The generator builds `AppModule` with `configureApp`, as
   `main.ts` does, and asks `@nestjs/swagger` for the routes. The spec lists the `/v1` paths, the
   method and the success status of each, exactly as served. The unversioned copies that
   `VERSION_NEUTRAL` serves until [#1709](https://github.com/merickvaughn/lifting-logbook/issues/1709)
   are left out; the probes and the Cloud Tasks webhook stay unversioned.
3. **Schemas come from the TypeScript type checker.** `scripts/openapi/scan-controllers.ts` reads
   each handler's `@Body`, `@Query`, `@Param` and `@Headers` parameter types and its return type,
   and `schema-registry.ts` turns them into schemas. A named interface, class or type alias becomes
   a component; `Pick`, `Omit`, unions and inherited DTO fields come out as TypeScript resolves
   them. Request bodies are described by their DTO classes, which validate them. A handler whose
   return type is `any` or `unknown`, or that reads `@Req()` without one of the known upload
   helpers, stops the generator.
4. **Errors use the ADR-053 body.** Every operation lists `400`, `401` (unless public) and
   `default`, each an `ApiErrorBody` or Nest's uncoded `FrameworkErrorBody`. A route is public
   when it is `@Public` and has no `@UseGuards` of its own: the Cloud Tasks webhook skips the Clerk
   guard but checks a Google OIDC bearer token, so it keeps the bearer requirement and its `401`.
5. **Every request DTO `implements` its `packages/types` request type.** The supplement bodies
   `packages/api-client` declared moved to `packages/types`, and the bodies that had no type got
   one, so the DTO, the shared type and the client's body are checked against each other by the
   compiler.
6. **The output is stable.** JSON, OpenAPI 3.0.3, at that path. Components are sorted by name,
   union members and enum values are sorted, and doc comments and class-validator rules are not
   carried over, so a reworded comment or a change elsewhere in the program doesn't change the
   file. A later API version gets `openapi/v2.json`.
7. **`packages/api-client` is not generated from the spec.** Its request types already come from
   `packages/types`, which the spec is generated from, so generated types would be a second copy of
   the same source. What it adds by hand (auth headers, timeouts, `null` on a 404 or 409, blob
   downloads, the macrocycle header) is behaviour a generator doesn't know. Response validation
   ([#1695](https://github.com/merickvaughn/lifting-logbook/issues/1695)) can use the spec's
   schemas instead.

## Alternatives considered

- **`@ApiProperty` on every DTO and response class.** The usual `@nestjs/swagger` setup. The
  responses are interfaces, so each would need a duplicate class kept in step by hand, which is
  the drift this ADR removes.
- **The `@nestjs/swagger` CLI plugin.** It reads DTO classes at build time, but not interfaces, and
  it runs inside `nest build`, so the check would need a full build.
- **`ts-json-schema-generator`.** It converts named types but not a handler's return type, and it
  would add a dependency for what the type checker already does.
- **A Jest spec as the drift check.** It would run on every `npm test`, but building the app and the
  type-checker program in a Jest worker takes most of a minute and a lot of heap; a separate CI step
  keeps the test suite as it was.

## Consequences

- Changing a route, a DTO, or a type a route takes or returns now needs `npm run openapi` and the
  regenerated file in the same PR, or CI fails.
- The spec describes types, not validation rules: a DTO's `@MaxLength` or `@Min` doesn't appear.
- A handler that reads its body from `@Req()` is described only for the two upload helpers in
  `import-file.util.ts`; any other `@Req()` handler fails the generator until a line for it is
  added to `scan-controllers.ts`.
- `UpdateUserSettingsRequest.defaultProgression` was narrower than what the API accepts (it required
  `increment`); it now takes `DefaultProgressionRequest`, the shape the DTO validates.

## References

- [OpenAPI Specification 3.0.3](https://spec.openapis.org/oas/v3.0.3) — the document format, `nullable`, `$ref` siblings and response ranges.
- [NestJS — OpenAPI introduction](https://docs.nestjs.com/openapi/introduction) — `SwaggerModule.createDocument`, which lists the routes.
- [NestJS — OpenAPI CLI plugin](https://docs.nestjs.com/openapi/cli-plugin) — the build-time alternative considered.
- [TypeScript Compiler API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) — the type checker the schemas are read from.
