import { withFakeDate } from './with-fake-date';

describe('withFakeDate', () => {
  const NOW = new Date('2024-03-01T12:00:00.000Z');

  it('fakes the date while timers stay real', async () => {
    const seen = await withFakeDate(NOW, async () => {
      const date = new Date().toISOString();
      // A faked setTimeout would never fire without advancing timers, and this would time out.
      await new Promise((resolve) => setTimeout(resolve, 1));
      await new Promise((resolve) => setImmediate(resolve));
      return { date, now: Date.now() };
    });
    expect(seen).toEqual({ date: NOW.toISOString(), now: NOW.getTime() });
  });

  it('lets the callback move the clock', async () => {
    const later = await withFakeDate(NOW, () => {
      jest.setSystemTime(NOW.getTime() + 86_400_000);
      return new Date().toISOString();
    });
    expect(later).toBe('2024-03-02T12:00:00.000Z');
  });

  it('restores the real clock afterwards, even when the callback throws', async () => {
    await expect(
      withFakeDate(NOW, () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(Math.abs(Date.now() - NOW.getTime())).toBeGreaterThan(86_400_000);
  });
});
