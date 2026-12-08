import { KEY_TTL_MS, forgetIdempotencyKey, idempotencyKeyFor, sendWithIdempotencyKey } from './idempotencyKeys';

const ADD = ['5-3-1', 1, 2, 'mc-a', { action: 'add', lift: 'Dips' }];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('idempotency keys (#1662)', () => {
  beforeEach(() => sessionStorage.clear());

  it('gives the same request its key again while it is kept, and another request its own', () => {
    const key = idempotencyKeyFor(ADD, 1_000);
    expect(key).toMatch(UUID);
    expect(idempotencyKeyFor(ADD, 2_000)).toBe(key);
    expect(idempotencyKeyFor(['5-3-1', 1, 2, 'mc-a', { action: 'add', lift: 'Rows' }], 2_000)).not.toBe(key);
    expect(idempotencyKeyFor(['5-3-1', 1, 2, 'mc-b', { action: 'add', lift: 'Dips' }], 2_000)).not.toBe(key);
  });

  it('gives a new key once the old one is past its time, or forgotten', () => {
    const key = idempotencyKeyFor(ADD, 0);
    const later = idempotencyKeyFor(ADD, KEY_TTL_MS);
    expect(later).not.toBe(key);
    forgetIdempotencyKey(ADD);
    expect(idempotencyKeyFor(ADD, KEY_TTL_MS)).not.toBe(later);
  });

  it('keeps the key in sessionStorage, so it outlives the component that made it', () => {
    const key = idempotencyKeyFor(ADD);
    expect(Object.values({ ...sessionStorage }).some((v) => String(v).includes(key))).toBe(true);
  });

  it('makes a UUID where crypto.randomUUID is missing', () => {
    const randomUUID = crypto.randomUUID;
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      expect(idempotencyKeyFor(ADD)).toMatch(UUID);
    } finally {
      Object.defineProperty(crypto, 'randomUUID', { value: randomUUID, configurable: true });
    }
  });

  describe('sendWithIdempotencyKey', () => {
    it('drops the key once the save succeeds', async () => {
      const first = await sendWithIdempotencyKey(ADD, async (key) => key);
      expect(await sendWithIdempotencyKey(ADD, async (key) => key)).not.toBe(first);
    });

    it('keeps the key for the retry of a save that failed, and rethrows', async () => {
      let sent = '';
      await expect(
        sendWithIdempotencyKey(ADD, async (key) => {
          sent = key;
          throw new Error('network');
        }),
      ).rejects.toThrow('network');
      expect(await sendWithIdempotencyKey(ADD, async (key) => key)).toBe(sent);
    });

    it('drops the key the API refused as reused (422)', async () => {
      let sent = '';
      await expect(
        sendWithIdempotencyKey(ADD, async (key) => {
          sent = key;
          throw Object.assign(new Error('reused'), { status: 422 });
        }),
      ).rejects.toThrow('reused');
      expect(await sendWithIdempotencyKey(ADD, async (key) => key)).not.toBe(sent);
    });
  });
});
