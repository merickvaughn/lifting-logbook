import { RATE_LIMIT_DEFAULTS, rateLimitOptionsFromEnv } from './rate-limit';

describe('rateLimitOptionsFromEnv', () => {
  it('uses the defaults when nothing is set', () => {
    expect(rateLimitOptionsFromEnv({})).toEqual(RATE_LIMIT_DEFAULTS);
  });

  it('reads each limit from its variable', () => {
    expect(
      rateLimitOptionsFromEnv({
        API_RATE_LIMIT_USER_MAX: '50',
        API_RATE_LIMIT_ADDRESS_MAX: '10',
        API_RATE_LIMIT_WINDOW_MS: '30000',
      }),
    ).toEqual({ userMax: 50, addressMax: 10, windowMs: 30_000 });
  });

  it.each(['0', '-5', '1.5', 'many'])('refuses %s rather than run without a limit', (raw) => {
    expect(() => rateLimitOptionsFromEnv({ API_RATE_LIMIT_USER_MAX: raw })).toThrow(
      'API_RATE_LIMIT_USER_MAX must be a positive integer',
    );
  });
});
