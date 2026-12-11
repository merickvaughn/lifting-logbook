import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  InternalServerErrorException,
  NestInterceptor,
  UnprocessableEntityException,
} from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import { Observable, defaultIfEmpty, from, lastValueFrom } from 'rxjs';
import type {
  ApiErrorBody,
  UnprocessableErrorCode,
} from '@lifting-logbook/types';
import {
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  MACROCYCLE_ID_HEADER,
} from '@lifting-logbook/types/values';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { DEFAULT_RLS_TX_TIMEOUT_MS, RLS_TX_TIMEOUT_KEY } from '../adapters/prisma/rls-context';

/**
 * How long a request waits for another request with its key to finish before answering 409: a
 * third of the route's request transaction timeout (`@RlsTxTimeout`, else the default), so a
 * request that gets the key late still has most of its transaction left to run, and a waiting
 * request holds its pooled connection briefly.
 */
export function idempotencyKeyWaitMs(txTimeoutMs: number): number {
  return Math.floor(txTimeoutMs / 3);
}

/** The longest key accepted. The draft sets none; a UUID is 36 characters. */
export const MAX_IDEMPOTENCY_KEY_LENGTH = 255;

/** Visible ASCII only, so the key is a plain structured-field string (RFC 8941, section 3.3.3). */
const KEY_PATTERN = /^[\x21-\x7e]+$/;

/**
 * Honours an `Idempotency-Key` header on the write it's applied to (#1662, ADR-051 decision 3,
 * draft-ietf-httpapi-idempotency-key-header). It runs inside RlsInterceptor's request transaction:
 * - the first request with a key runs the handler and stores its response in that transaction, so
 *   a write that fails or rolls back stores nothing and its retry runs again;
 * - a later request with the key and the same method, path and body gets the stored response,
 *   with `Idempotent-Replayed: true`, and the handler doesn't run;
 * - the key with a different request is a 422 `idempotency-key-reused`;
 * - a request sent while another with its key is still running waits for it, then replays or runs
 *   as above, and is a 409 `idempotency-key-in-use` when the wait outlasts
 *   {@link idempotencyKeyWaitMs}.
 * Without the header the write runs as before. A key is kept 7 days, then pruned on the user's
 * next keyed write (#1697, ADR-051 Amendment 2).
 *
 * The fingerprint covers the method, route, path parameters, body and `X-Macrocycle-Id`, which the
 * handler acts on. Where the request names its macrocycle by `X-Macrocycle-Id`, the id stands for
 * it and the macrocycle's number is left out, since the number changes when an earlier macrocycle
 * is deleted: a retry sent to the macrocycle's new number is still the same request.
 * A replay is sent with the route's `@HttpCode`, which is the status stored with it: the routes
 * this is applied to have one success status. A route whose success status varies would also need
 * `reply.status(stored.status)` on replay. It needs the request transaction too: the Postgres store
 * refuses to run without one.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    @Inject(REPOSITORY_FACTORY) private readonly factory: IRepositoryFactory,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
      method: string;
      params: Record<string, string>;
      routeOptions: { url: string };
      body?: unknown;
      user?: AuthUser;
    }>();
    const header = request.headers[IDEMPOTENCY_KEY_HEADER.toLowerCase()];
    if (header === undefined) {
      return next.handle();
    }
    if (!request.user) {
      // Applied only to authenticated routes, so the guard has set the user by now.
      throw new InternalServerErrorException('Idempotency-Key needs an authenticated request');
    }
    const key = Array.isArray(header) ? undefined : header;
    if (!key || key.length > MAX_IDEMPOTENCY_KEY_LENGTH || !KEY_PATTERN.test(key)) {
      throw new BadRequestException(
        `${IDEMPOTENCY_KEY_HEADER} must be one value of 1 to ${MAX_IDEMPOTENCY_KEY_LENGTH} visible ASCII characters`,
      );
    }
    const user = request.user;
    const reply = context.switchToHttp().getResponse<FastifyReply>();
    const status =
      this.reflector.get<number | undefined>(HTTP_CODE_METADATA, context.getHandler()) ??
      (request.method === 'POST' ? HttpStatus.CREATED : HttpStatus.OK);
    const waitMs = idempotencyKeyWaitMs(
      this.reflector.getAllAndOverride<number | undefined>(RLS_TX_TIMEOUT_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? DEFAULT_RLS_TX_TIMEOUT_MS,
    );
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([request.method, ...requestTarget(request), request.body ?? null]))
      .digest('hex');

    return from(
      (async () => {
        const { idempotencyKey } = await this.factory.forUser(user);
        const stored = await idempotencyKey.claim(key, waitMs);
        if (stored) {
          if (stored.fingerprint !== fingerprint) {
            const body: ApiErrorBody<UnprocessableErrorCode> = {
              statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
              message: `This ${IDEMPOTENCY_KEY_HEADER} was already used for a different request`,
              error: 'Unprocessable Entity',
              code: 'idempotency-key-reused',
            };
            throw new UnprocessableEntityException(body);
          }
          void reply.header(IDEMPOTENT_REPLAYED_HEADER, 'true');
          return stored.body;
        }
        // Only a handler that returns stores a response: one that throws rolls the transaction back.
        const body = await lastValueFrom(next.handle().pipe(defaultIfEmpty(undefined)));
        await idempotencyKey.save(key, { fingerprint, status, body });
        return body;
      })(),
    );
  }
}

/**
 * What the request acts on: its route, path parameters and `X-Macrocycle-Id`. With the id, the
 * macrocycle's number is left out, so a retry at the macrocycle's new number matches.
 */
function requestTarget(request: {
  headers: Record<string, string | string[] | undefined>;
  params: Record<string, string>;
  routeOptions: { url: string };
}): unknown[] {
  const macrocycleId = request.headers[MACROCYCLE_ID_HEADER.toLowerCase()] ?? '';
  const { macrocycleNum, ...rest } = request.params;
  return [request.routeOptions.url, macrocycleId ? rest : { ...rest, macrocycleNum }, macrocycleId];
}
