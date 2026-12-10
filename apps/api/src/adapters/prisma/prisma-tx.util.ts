import { Prisma, PrismaClient } from '@prisma/client';

/**
 * A Prisma client capable of running queries: either the base client (which can open
 * transactions) or an interactive-transaction client (which cannot — it is already inside a
 * transaction). The RLS request interceptor (rls.interceptor.ts) routes every repository through
 * a per-request transaction client so the `app.current_user_id` GUC stays in scope; outside an
 * HTTP request (in-memory factory, standalone unit tests) repositories get the base client.
 */
export type PrismaExecutor = PrismaClient | Prisma.TransactionClient;

/**
 * The base client can start transactions; Prisma's interactive transaction client cannot
 * (it exposes no `$transaction`). This is the runtime discriminator between the two.
 */
export function canStartTransaction(client: PrismaExecutor): client is PrismaClient {
  return typeof (client as PrismaClient).$transaction === 'function';
}

/**
 * Run a set of writes atomically. With the base client this opens a batch transaction; with a
 * request-scoped transaction client the writes are already inside a transaction, so they run
 * sequentially on it (Prisma's tx client supports no nested `$transaction`). Either way the caller
 * gets all-or-nothing semantics — for the request-scoped case, because the enclosing request
 * transaction rolls back on any thrown error.
 */
export async function runBatch(
  client: PrismaExecutor,
  build: (c: PrismaExecutor) => Prisma.PrismaPromise<unknown>[],
): Promise<void> {
  const ops = build(client);
  if (canStartTransaction(client)) {
    await client.$transaction(ops);
  } else {
    for (const op of ops) {
      await op;
    }
  }
}

/**
 * Transaction budget for batch import writes (#532). A large (but within-limit)
 * import can exceed Prisma's 5s default interactive-tx timeout and throw P2028, so
 * imports get a wider window than the {@link DEFAULT_RLS_TX_TIMEOUT_MS} default.
 *
 * It governs both import paths, with one exception:
 * - **Request path** (the production HTTP import): `runInteractive` reuses the RLS
 *   request transaction and ignores the options below, so every HTTP import handler
 *   carries `@RlsTxTimeout(IMPORT_TX_TIMEOUT_MS)` to widen that enclosing transaction,
 *   except the import wizard's import and undo routes, which can replace or restore stored
 *   history and carry {@link IMPORT_REPLACE_TX_TIMEOUT_MS} instead (#1182).
 *   Current carriers are asserted individually by `import.controller.spec.ts` and
 *   `lift-records.controller.spec.ts` — check those specs, not this comment, for the
 *   up-to-date set (a prose list here already went stale once, #911 review, ninth pass).
 * - **Self-opened path** (system-DB factory / unit tests, where the repository holds
 *   the base client): `runInteractive` opens its own transaction with the options below.
 *
 * Request-path carriers pass {@link IMPORT_TX_MAX_WAIT_MS} as `@RlsTxTimeout`'s second argument,
 * so the request transaction gets the same connection wait as the self-opened one (#924), and
 * the upload-reading routes carry `@ReadBeforeRlsTransaction` so the client's upload is read
 * before the transaction opens, leaving only DB work inside it (#925).
 */
export const IMPORT_TX_TIMEOUT_MS = 30_000;

/** How long an import's transaction waits for a pooled connection (#532, #924). */
export const IMPORT_TX_MAX_WAIT_MS = 5_000;

/**
 * Transaction budget for the import and undo routes, which can replace stored history with an
 * import and restore it on undo (#1182). Those do a restore's work on top of an import's: clear
 * and restore measured 15.7 s for a 78,000-set history on 2026-11-15 and get 60 s
 * (`TRAINING_DATA_TX_TIMEOUT_MS`), so these routes get the same. A budget is a ceiling, so an
 * import that replaces nothing takes no longer for it.
 */
export const IMPORT_REPLACE_TX_TIMEOUT_MS = 60_000;

/**
 * `runInteractive` options for the self-opened-tx path. `timeout` matches
 * {@link IMPORT_TX_TIMEOUT_MS}; `maxWait` is raised in step so a busy pool does not
 * P2028 while acquiring the connection.
 */
export const IMPORT_BATCH_TX_OPTIONS = { timeout: IMPORT_TX_TIMEOUT_MS, maxWait: IMPORT_TX_MAX_WAIT_MS } as const;

/**
 * Run an interactive transaction. With the base client this opens one; with a request-scoped
 * transaction client it reuses the current transaction (Prisma does not nest interactive
 * transactions, and reusing the request transaction keeps the RLS GUC in scope).
 *
 * `options` (timeout / maxWait) apply only when this opens its own transaction; on the
 * reuse path the enclosing request transaction's own timeout governs.
 */
export async function runInteractive<T>(
  client: PrismaExecutor,
  fn: (tx: PrismaExecutor) => Promise<T>,
  options?: { timeout?: number; maxWait?: number },
): Promise<T> {
  if (canStartTransaction(client)) {
    return client.$transaction((tx) => fn(tx), options);
  }
  return fn(client);
}
