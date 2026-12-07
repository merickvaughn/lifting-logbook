import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  NestInterceptor,
  UnprocessableEntityException,
} from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import { Observable, defaultIfEmpty, from, lastValueFrom } from 'rxjs';
import {
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  type ApiErrorBody,
  type UnprocessableErrorCode,
} from '@lifting-logbook/types';
import { AuthUser } from '../ports/auth';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';

/**
 * How long a request waits for another request with its key to finish before answering 409. It is
 * shorter than the request transaction's 15 s default, so the 409 comes before that times out.
 */
export const IDEMPOTENCY_KEY_WAIT_MS = 10_000;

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
 *   {@link IDEMPOTENCY_KEY_WAIT_MS}.
 * Without the header the write runs as before. Pruning old keys is #1697.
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
      url: string;
      body?: unknown;
      user?: AuthUser;
    }>();
    const header = request.headers[IDEMPOTENCY_KEY_HEADER.toLowerCase()];
    if (header === undefined || !request.user) {
      return next.handle();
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
    const fingerprint = createHash('sha256')
      .update(`${request.method} ${request.url.split('?')[0]}\n${JSON.stringify(request.body ?? null)}`)
      .digest('hex');

    return from(
      (async () => {
        const { idempotencyKey } = await this.factory.forUser(user);
        const stored = await idempotencyKey.claim(key, IDEMPOTENCY_KEY_WAIT_MS);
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
