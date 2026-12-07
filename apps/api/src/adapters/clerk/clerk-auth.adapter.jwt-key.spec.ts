import { Logger } from '@nestjs/common';
import { ClerkAuthProvider } from './clerk-auth.adapter';

// Both Clerk verifiers are replaced so each test can read which one the adapter calls and with
// what options (#1753).
const mockVerifyToken = jest.fn();
const mockVerifyJwt = jest.fn();

jest.mock('@clerk/backend', () => ({
  verifyToken: (...args: unknown[]) => mockVerifyToken(...args),
}));
jest.mock('@clerk/backend/jwt', () => ({
  verifyJwt: (...args: unknown[]) => mockVerifyJwt(...args),
}));

const PEM = '-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA\n-----END PUBLIC KEY-----';

describe('ClerkAuthProvider jwtKey from CLERK_JWT_KEY (#1753)', () => {
  const saved = process.env.CLERK_JWT_KEY;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    for (const mock of [mockVerifyToken, mockVerifyJwt]) {
      mock.mockReset();
      mock.mockResolvedValue({ sub: 'user_1' });
    }
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    if (saved === undefined) delete process.env.CLERK_JWT_KEY;
    else process.env.CLERK_JWT_KEY = saved;
    warn.mockRestore();
  });

  async function verify(): Promise<void> {
    await new ClerkAuthProvider().verifyToken('t');
  }

  function expectFetchedKeys(): void {
    expect(mockVerifyJwt).not.toHaveBeenCalled();
    expect(mockVerifyToken).toHaveBeenCalledTimes(1);
    expect(mockVerifyToken.mock.calls[0][1]).not.toHaveProperty('jwtKey');
  }

  it('verifies with the PEM key, and never through verifyToken, when the variable is set', async () => {
    process.env.CLERK_JWT_KEY = PEM;
    await verify();
    // verifyToken's own jwtKey option caches a key per token key id and never evicts.
    expect(mockVerifyToken).not.toHaveBeenCalled();
    expect(mockVerifyJwt).toHaveBeenCalledWith('t', { key: PEM });
    expect(warn).not.toHaveBeenCalled();
  });

  it('passes the authorized party to the local check too', async () => {
    process.env.CLERK_JWT_KEY = PEM;
    const party = process.env.CLERK_AUTHORIZED_PARTY;
    process.env.CLERK_AUTHORIZED_PARTY = 'https://app.example.com';
    try {
      await verify();
    } finally {
      if (party === undefined) delete process.env.CLERK_AUTHORIZED_PARTY;
      else process.env.CLERK_AUTHORIZED_PARTY = party;
    }
    expect(mockVerifyJwt).toHaveBeenCalledWith('t', { key: PEM, authorizedParties: ['https://app.example.com'] });
  });

  it('trims surrounding whitespace, such as a trailing newline from the secret file', async () => {
    process.env.CLERK_JWT_KEY = `\n${PEM}\n`;
    await verify();
    expect(mockVerifyJwt).toHaveBeenCalledWith('t', { key: PEM });
  });

  it('fetches keys as before when the variable is unset', async () => {
    delete process.env.CLERK_JWT_KEY;
    await verify();
    expectFetchedKeys();
    expect(warn).not.toHaveBeenCalled();
  });

  it('fetches keys as before when the variable is empty', async () => {
    process.env.CLERK_JWT_KEY = '  ';
    await verify();
    expectFetchedKeys();
    expect(warn).not.toHaveBeenCalled();
  });

  it('fetches keys as before, with a warning, for the Terraform placeholder', async () => {
    process.env.CLERK_JWT_KEY = 'REPLACE_ME';
    await verify();
    expectFetchedKeys();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('CLERK_JWT_KEY is not a PEM public key');
  });
});
