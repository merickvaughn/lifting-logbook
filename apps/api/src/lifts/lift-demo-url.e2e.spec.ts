import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { LiftMetadataResponse } from '@lifting-logbook/types';
import { createTestApp } from '../testing/create-test-app';
import { MAX_DEMO_URL_LENGTH } from './patch-lift-metadata.dto';

/**
 * In-memory E2E for the lifter's own how-to link (#2293, part C of #2284): PATCH
 * /lifts/:lift/metadata stores an https URL on any host, clears it with null, and refuses every
 * other scheme and a link over the cap with a 400. The real-Postgres round trip is in
 * progression.db.e2e.spec.ts.
 */
describe('Lift how-to link HTTP (e2e, in-memory adapters, #2293)', () => {
  let app: NestFastifyApplication;
  let userId = '';
  let nextUser = 0;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    userId = `lift-demo-url-e2e-${++nextUser}`;
  });

  const send = (method: 'GET' | 'PATCH', url: string, body?: unknown) =>
    app.getHttpAdapter().getInstance().inject({
      method,
      url,
      headers: {
        authorization: `Bearer ${userId}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });

  const LINK = 'https://www.instagram.com/p/squat-form/';
  const NOT_HTTPS = 'Your how-to video link must be a web address starting with https://';
  const UNUSABLE = 'Your how-to video link can\'t contain a space or any of these characters: " < > \\ ^ ` { | }';

  it('stores an https link on any host, trimmed, and reads it back', async () => {
    const patched = await send('PATCH', '/lifts/Squat/metadata', { demoUrl: `  ${LINK}  ` });
    expect(patched.statusCode).toBe(200);
    expect((patched.json() as LiftMetadataResponse).demoUrl).toBe(LINK);

    const read = (await send('GET', '/lifts/Squat/metadata')).json() as LiftMetadataResponse;
    expect(read.demoUrl).toBe(LINK);
    const listed = (await send('GET', '/lifts/metadata')).json() as LiftMetadataResponse[];
    expect(listed).toEqual([expect.objectContaining({ lift: 'Squat', demoUrl: LINK })]);
  });

  it('keeps the link when a patch leaves it out, and clears it with null', async () => {
    await send('PATCH', '/lifts/Squat/metadata', { demoUrl: LINK });
    await send('PATCH', '/lifts/Squat/metadata', { foundational: true });
    expect((await send('GET', '/lifts/Squat/metadata')).json()).toMatchObject({ demoUrl: LINK, foundational: true });

    const cleared = await send('PATCH', '/lifts/Squat/metadata', { demoUrl: null });
    expect(cleared.statusCode).toBe(200);
    expect((await send('GET', '/lifts/Squat/metadata')).json()).toMatchObject({ demoUrl: null, foundational: true });
  });

  it('reads as null on a lift with no stored metadata', async () => {
    expect(((await send('GET', '/lifts/Deadlift/metadata')).json() as LiftMetadataResponse).demoUrl).toBeNull();
  });

  it.each([
    ['an http link', 'http://www.youtube.com/watch?v=abc'],
    ['a javascript: link', 'javascript:alert(1)'],
    ['a data: link', 'data:text/html,<script>alert(1)</script>'],
    ['text that is not a link', 'squat video'],
    // `new URL` accepts it, but the How to link wouldn't show it.
    ['a link without its slashes', 'https:example.com/squat'],
    ['https:// with no host', 'https://?watch=abc'],
    ['an empty string', '   '],
    ['a number', 42],
    [`a link over ${MAX_DEMO_URL_LENGTH} characters`, `https://example.com/${'a'.repeat(MAX_DEMO_URL_LENGTH)}`],
  ])('refuses %s with a 400 and keeps the stored link', async (_label, demoUrl) => {
    await send('PATCH', '/lifts/Squat/metadata', { demoUrl: LINK });

    const res = await send('PATCH', '/lifts/Squat/metadata', { demoUrl });
    expect(res.statusCode).toBe(400);
    // Worded for the Manage Lifts form, which shows a 400's message as it is.
    expect((res.json() as { message: unknown }).message).toEqual(
      expect.arrayContaining([expect.stringMatching(/^Your how-to video link /)]),
    );
    expect(((await send('GET', '/lifts/Squat/metadata')).json() as LiftMetadataResponse).demoUrl).toBe(LINK);
  });

  it.each(['|', '^', '{', '}', '"', '<', '`', '\\', ' '])(
    'names the characters it refuses for an https link with %p in it, not the scheme',
    async (character) => {
      const res = await send('PATCH', '/lifts/Squat/metadata', { demoUrl: `https://example.com/a${character}b` });
      expect(res.statusCode).toBe(400);
      expect((res.json() as { message: unknown }).message).toEqual([UNUSABLE]);
    },
  );

  it('still asks for https:// when a link with such a character has another scheme', async () => {
    const res = await send('PATCH', '/lifts/Squat/metadata', { demoUrl: 'http://example.com/a|b' });
    expect((res.json() as { message: unknown }).message).toEqual([NOT_HTTPS]);
  });

  it(`accepts a link of exactly ${MAX_DEMO_URL_LENGTH} characters`, async () => {
    const prefix = 'https://example.com/';
    const demoUrl = prefix + 'a'.repeat(MAX_DEMO_URL_LENGTH - prefix.length);
    const res = await send('PATCH', '/lifts/Squat/metadata', { demoUrl });
    expect(res.statusCode).toBe(200);
    expect((res.json() as LiftMetadataResponse).demoUrl).toBe(demoUrl);
  });
});
