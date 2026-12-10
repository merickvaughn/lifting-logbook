# ADR-053: One API Error Body and One Kebab-Case Code Union

**Status:** Accepted
**Date:** 2026-12-06
**Issue:** [#1659](https://github.com/merickvaughn/lifting-logbook/issues/1659) (part of [#1617](https://github.com/merickvaughn/lifting-logbook/issues/1617), finding 8)
**Related:** [ADR-050](ADR-050-mobile-client-architecture.md) (mobile client), [ADR-042](ADR-042-macrocycle-table-and-numbering.md) (the first 409 told apart by its code), [ADR-034](ADR-034-edge-rate-limiting-client-errors.md) (edge rate limiting)

---

## Context

A client, the mobile app included, needs to show an API error and branch on its cause without
reading the message. Before #1659 it couldn't rely on one shape:

- The domain not-found filter sent no `code`, so a client couldn't tell a missing program from a
  missing workout. The conflict filter sent a code only for the four errors that had one.
- Response codes were kebab-case (`macrocycle-moved`), while the per-row codes of an import's
  `errors[]` were SCREAMING_CASE (`UNRECOGNIZED_LIFT`).
- No type named the codes. Each one was a string literal at its throw site, and `packages/api-client`
  compared against literals that nothing checked.
- The global filters lived in `apps/api/src/programs/`, though they apply to every route.

## Decision

1. **One body type.** `packages/types/src/errors.ts` exports `ApiErrorBody<C>`:
   `{ statusCode, error, message, code }`. `statusCode` and `error` keep Nest's default error body,
   so an uncoded framework error still reads the same way. A coded `HttpException` may add fields
   (`reason`, `counts`, `macrocycleNum`) on top.
2. **One code union, grouped by status.** `ApiErrorCode` is the union of `NotFoundErrorCode`,
   `ConflictErrorCode`, `BadRequestErrorCode`, `UnavailableErrorCode` and `RateLimitedErrorCode`
   (the `429`, added by [#1693](https://github.com/merickvaughn/lifting-logbook/issues/1693) and
   [ADR-054](ADR-054-api-rate-limiting.md)). A new code joins its status's group; a new status
   adds a group to the union.
3. **Kebab-case everywhere.** Response codes already were. The import row codes
   (`ImportErrorCode`) are renamed to kebab-case too, so a client learns one convention. They stay a
   separate union, since they describe a row of the file rather than the response.
4. **Every domain error carries its code.** Each error in `apps/api/src/ports/errors.ts` that a
   filter maps has a `readonly code`. The filters build a typed `ApiErrorBody<Group>` from it, so an
   error with no code, or one from another status's group, fails to compile. A test per filter
   asserts the body.
5. **The filters live in `apps/api/src/common/filters/`** and are registered once, in
   `configureApp` ([#1657](https://github.com/merickvaughn/lifting-logbook/issues/1657)).
6. **Coded `HttpException`s check their literal against their status's group.** A throw site's
   code is written `'…' satisfies ConflictErrorCode` (or the group matching the exception), so a
   typo, an unlisted code or a code in the wrong group fails to compile. [#1667](https://github.com/merickvaughn/lifting-logbook/issues/1667)
   replaces these throws with domain errors the filters map.
7. **Clients read the code as an `ApiErrorCode`.** `ApiClientError.code` in `packages/api-client`
   is typed `ApiErrorCode`, so a client comparison against a renamed or removed code fails to
   compile too, not only the API's throw.

## Alternatives considered

- **RFC 9457 problem details** (`application/problem+json`, `type`/`title`/`detail`). It's the
  standard shape, but every client and test reads Nest's `statusCode`/`error`/`message` today, and
  the `type` URI adds nothing a code doesn't. A later ADR can map `ApiErrorBody` onto it.
- **One code per filter** (`not-found`, `conflict`). Simpler, but the status already says that.
  A per-record code lets a client tell which record is missing.
- **Keep SCREAMING_CASE import codes.** Fewer files change, but the mixed casing is what #1659
  set out to remove, and no stored data or shipped client holds the old spellings.

## Consequences

- A new domain error must declare a code in the right group before a filter can map it.
- Errors thrown by the framework (the validation pipe, a bare `NotFoundException('…')`) still have
  no `code` until #1667 converts them.
- The web app and `packages/api-client` compare against the renamed import codes.
- `deploy.yml` deploys the API and the web app one after the other, so for the minutes between
  them one side sends the old import codes while the other reads the new ones. In that window the
  import form's Smart Import Wizard link doesn't show for an unrecognized lift. It clears once both
  are deployed, and nothing is stored, so the window is accepted rather than bridged.
- The filter specs check that their cases cover every class the filter's `@Catch` names, so an
  error added to a filter can't go untested.

## Amendment 1: request errors from utils and services (#1667)

**Date:** 2026-12-06

Utils and services threw Nest's `BadRequestException`, `NotFoundException`, `ConflictException`
and `ServiceUnavailableException`, so those rules depended on Nest and couldn't move into
`packages/core`. They now throw one of four domain errors in `apps/api/src/ports/errors.ts`:
`InvalidRequestError` (400), `RecordNotFoundError` (404), `RequestConflictError` (409) and
`RequestUnavailableError` (503). Each extends `RequestError`, whose `kind` names the status.

- **One filter maps all four.** `RequestErrorFilter` in `common/filters/` sends
  `{ statusCode, error, message }`, the body the Nest exception sent, and is registered in
  `configureApp` beside the other filters.
- **The code is optional.** A refusal a client branches on passes `code`, typed to its status's
  group (`InvalidRequestError` takes a `BadRequestErrorCode`), plus any `fields` its body adds
  (`reason`, `counts`, `macrocycleNum`). Most of these errors are validation messages that never had
  a code, and giving each one would change bodies the e2e specs and clients read, so they stay
  uncoded. Decision 4's rule that every mapped error carries a code still holds for the named
  errors the not-found and conflict filters map.
- **Controllers, pipes and guards keep Nest's exceptions.** They are the HTTP layer already. So do
  `import-file.util.ts`, which reads the multipart request, and the Clerk and dev auth adapters,
  which the auth guard calls. The Google Sheets and sheet-mirror services, which built an
  `HttpException` themselves, moved to `GoogleSheetError` in Amendment 2 (#1720).
- **A 500 stays an `InternalServerErrorException`.** `macrocycle-generation.service.ts` throws one
  when the schedule can't date the remaining workouts. There is no 500 kind: a plain `Error` would
  send Nest's generic message in place of this one.

**Alternative considered:** a named class per error, as decision 4 has for not-found and conflict
errors. About seventy throw sites, most of them one-off validation messages, would each need a
class and a code, for no client that branches on them.

## Amendment 2: Google Sheet errors (#1720)

**Date:** 2026-12-10

The Google Sheets link, sheet-mirror and mirror-trigger services built their own `HttpException`,
with a body whose `error` field names the error (`google-sheet-not-linked`, `sheet-mirror-failed`)
rather than a reason phrase. Settings reads that name to show the link's state, Cloud Tasks retries
on the status, and two of the statuses (403 and 502) have no `RequestError` kind. They now throw
`GoogleSheetError` in `apps/api/src/ports/errors.ts`. It is a named domain error carrying its
status, typed to the six these services send, and its error name, typed to the eleven they use.
`GoogleSheetErrorFilter` in `common/filters/` sends `{ statusCode, error, message }`, the same body
as before, and is registered in `configureApp` beside the other filters.

**Alternatives considered:**
- *New `RequestError` kinds for 403 and 502.* `RequestErrorFilter` sends a reason phrase in `error`
  and the name in `code`, so the bodies Settings and the e2e specs read would change for every one
  of these errors.
- *Moving the names into `code` with an `ApiErrorCode` group.* That is the same body change, and it
  is a client contract change, which this refactor doesn't need.

## References

- [NestJS — Exception filters](https://docs.nestjs.com/exception-filters) — global filters, `@Catch`, and the default error body this keeps.
- [TypeScript 4.9 — The `satisfies` operator](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-4-9.html#the-satisfies-operator) — checks a code literal against the union without widening it (decision 6).
- [RFC 9457 — Problem Details for HTTP APIs](https://www.rfc-editor.org/rfc/rfc9457) — the standard error shape considered and deferred.
