import { createHmac } from 'node:crypto';
import { trace } from '@opentelemetry/api';

// A pseudonymous user tag for request logs and traces (#1759), so Grafana can count requests per
// user (#1752) without the user id reaching long-retention log storage. The tag is an HMAC of the
// user id, so it is stable per user but can't be turned back into the id without the key.
//
// The key is derived from CLERK_SECRET_KEY, which already reaches the API in staging and
// production, so no new secret is needed. Rotating the Clerk key changes every user's tag; a
// per-user query that spans a rotation counts each user twice. With no Clerk key (local dev with
// DevAuthProvider, tests) there is no key and requests carry no tag.

/** Span attribute name, from the OpenTelemetry semantic conventions for a pseudonymous user id. */
export const USER_TAG_SPAN_ATTRIBUTE = 'enduser.pseudo.id';

/** The request property the pino `customProps` reads; set on the raw Node request. */
export interface RequestWithUserTag {
  userTag?: string;
}

export function userTagKeyFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const secret = env.CLERK_SECRET_KEY;
  if (!secret) return undefined;
  return createHmac('sha256', secret).update('lifting-logbook/user-tag/v1').digest('hex');
}

export function userTag(userId: string, key: string): string {
  return createHmac('sha256', key).update(userId).digest('hex').slice(0, 16);
}

/**
 * Tags the request's log line and active span with the user's tag. `request` is the framework
 * request: under Fastify, pino-http sees `request.raw`, so the tag goes there.
 */
export function tagRequestUser(
  request: { raw?: object },
  userId: string,
  key: string | undefined,
): void {
  if (!key) return;
  const tag = userTag(userId, key);
  ((request.raw ?? request) as RequestWithUserTag).userTag = tag;
  trace.getActiveSpan()?.setAttribute(USER_TAG_SPAN_ATTRIBUTE, tag);
}
