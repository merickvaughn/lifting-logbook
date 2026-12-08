# @lifting-logbook/api-client

Typed client for the Lifting Logbook REST API. It runs in the browser, in Node (the web app's
server) and on React Native, and each caller supplies its own base URL and auth headers.

## Entry points

One entry, `@lifting-logbook/api-client`, built from [`src/index.ts`](src/index.ts):

| # | Export | What it is |
|---|---|---|
| 1 | `createApiClient(config)` | Returns an object with one method per API endpoint. Its type is exported as `ApiClient` |
| 2 | `ApiClientConfig` | `baseUrl` (the API's origin with no version, as a string or a function read per request), `getAuthHeaders()` (merged into every request; the auth headers win over any a call site sets), an optional `requestTimeoutMs` and an optional `onInvalidResponse`, called with each `ApiResponseError` |
| 3 | `ApiClientError` | Thrown for a non-2xx response; carries the status |
| 4 | `DEFAULT_REQUEST_TIMEOUT_MS` | 30 s. Every request without its own `signal` is aborted after this; a few slow endpoints use longer limits |
| 5 | `UploadFile` | A file to upload: a `Blob` in the browser, or `{ uri, name, type }` on React Native |
| 6 | `API_PATH_PREFIX` | `/v1`, the API version this client speaks. It's added between `baseUrl` and every request path, so don't put a version in `baseUrl` ([ADR-052](../../docs/adr/ADR-052-api-route-versioning.md)) |
| 7 | `ApiResponseError` | A 2xx response that doesn't match its route's schema: carries the `route`, the failing `field` and the `problem`, never the response's values. A read throws it; a write, already saved by the server, only passes it to `onInvalidResponse` and returns the body ([ADR-056](../../docs/adr/ADR-056-api-response-validation.md)). Covered so far: lift records, the workout, training maxes and their history ([#1754](https://github.com/merickvaughn/lifting-logbook/issues/1754) covers the rest) |

The web app wraps it in `apps/web/lib/api.ts` (server) and `apps/web/lib/client-api.ts`
(browser), which show how auth headers differ by caller.

## Testing

```bash
npm test -w @lifting-logbook/api-client
npm run typecheck -w @lifting-logbook/api-client
npm run lint -w @lifting-logbook/api-client
```

The tests ([`src/index.test.ts`](src/index.test.ts), and
[`src/response-validation.test.ts`](src/response-validation.test.ts) for response checks) stub
`fetch`. They compile with
[`tsconfig.spec.json`](tsconfig.spec.json), which adds the Node, Jest and DOM types the tests use.

## Import rules

- **Dependencies:** `@lifting-logbook/types` only, including its `response-schemas` entry.
- **Only the platform globals in [`src/platform-globals.d.ts`](src/platform-globals.d.ts).**
  [`tsconfig.json`](tsconfig.json) sets `"lib": ["ES2020"]` and `"types": []`, so neither the DOM
  nor Node types are loaded, and using a global that file doesn't declare is a type error
  ([#1619](https://github.com/merickvaughn/lifting-logbook/issues/1619)). Before adding one there,
  check it exists in browsers, Node and Hermes; if it's missing on one, declare it optional and
  check for it before calling, as `AbortSignal.timeout` is.
- **No framework imports.** No `next`, `react` or `react-native`. Next.js's `next` fetch option is
  modelled locally and passed through.
