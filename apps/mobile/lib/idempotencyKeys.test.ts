import { forgetIdempotencyKey, idempotencyKeyFor, KEY_TTL_MS } from './idempotencyKeys';

// The native module isn't there under Jest; the platform's own random UUID stands in.
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));

// Keys for writes a lifter may retry (#1662, #3168). Each test uses its own request, as the store lasts for the module's life.
describe('idempotencyKeyFor', () => {
  it('gives the same request the same key until it is forgotten', () => {
    const request = ['5-3-1', 'mc-1', 2, { action: 'add', lift: 'Dips' }];
    const key = idempotencyKeyFor(request, 1000);
    expect(idempotencyKeyFor(request, 2000)).toBe(key);
    forgetIdempotencyKey(request);
    expect(idempotencyKeyFor(request, 3000)).not.toBe(key);
  });

  it('gives a different request a different key', () => {
    const at = 1000;
    expect(idempotencyKeyFor(['p', 1, 1, { action: 'add', lift: 'Dips' }], at)).not.toBe(
      idempotencyKeyFor(['p', 1, 1, { action: 'add', lift: 'Squat' }], at),
    );
  });

  it('keeps a key for 10 minutes, then gives a new one', () => {
    const request = ['5-3-1', 'mc-1', 3, { action: 'add', lift: 'Dips' }];
    const key = idempotencyKeyFor(request, 0);
    expect(idempotencyKeyFor(request, KEY_TTL_MS - 1)).toBe(key);
    expect(idempotencyKeyFor(request, KEY_TTL_MS)).not.toBe(key);
  });
});
