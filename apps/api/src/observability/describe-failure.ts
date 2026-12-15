import { PrismaClientKnownRequestError, PrismaClientUnknownRequestError } from '@prisma/client/runtime/library';

/** What a failure log may say about an error. */
export interface Failure {
  error: string;
  code?: string;
  dbCode?: string;
  target?: unknown;
  message?: string;
}

/**
 * What a failure log may say about `err`: its name, Prisma and Postgres codes and target. A Prisma error's
 * message can quote the call's arguments, which here are the lifter's rows, so only other errors'
 * messages are logged.
 */
export function describeFailure(err: unknown): Failure {
  if (err instanceof PrismaClientKnownRequestError) {
    // A raw query's failure (P2010) carries the Postgres error code; its message quotes the query.
    const dbCode = err.meta?.['code'];
    return { error: err.name, code: err.code, target: err.meta?.['target'], ...(typeof dbCode === 'string' ? { dbCode } : {}) };
  }
  if (err instanceof PrismaClientUnknownRequestError) {
    // Prisma 5 gives a Postgres error it has no code for, such as a client query's deadlock
    // (40P01, #2054), only as text in the message: `PostgresError { code: "40P01", message: ...`.
    const dbCode = /PostgresError \{ code: "([0-9A-Z]{5})"/.exec(err.message)?.[1];
    return { error: err.name, ...(dbCode === undefined ? {} : { dbCode }) };
  }
  if (!(err instanceof Error)) return { error: typeof err };
  return err.name.startsWith('PrismaClient') ? { error: err.name } : { error: err.name, message: err.message };
}
