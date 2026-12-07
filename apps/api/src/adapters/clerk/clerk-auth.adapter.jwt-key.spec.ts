import { Logger } from '@nestjs/common';
import { ClerkAuthProvider } from './clerk-auth.adapter';

// The real verifyToken is replaced so each test can read the options the adapter passes (#1753).
const mockVerifyToken = jest.fn();

jest.mock('@clerk/backend', () => ({
  verifyToken: (...args: unknown[]) => mockVerifyToken(...args),
}));

const PEM = '-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA\n-----END PUBLIC KEY-----';

describe('ClerkAuthProvider jwtKey from CLERK_JWT_KEY (#1753)', () => {
  const saved = process.env.CLERK_JWT_KEY;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    mockVerifyToken.mockReset();
    mockVerifyToken.mockResolvedValue({ sub: 'user_1' });
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    if (saved === undefined) delete process.env.CLERK_JWT_KEY;
    else process.env.CLERK_JWT_KEY = saved;
    warn.mockRestore();
  });

  async function optionsPassed(): Promise<Record<string, unknown>> {
    await new ClerkAuthProvider().verifyToken('t');
    return mockVerifyToken.mock.calls[0][1];
  }

  it('passes the PEM key as jwtKey when the variable is set', async () => {
    process.env.CLERK_JWT_KEY = PEM;
    expect(await optionsPassed()).toMatchObject({ jwtKey: PEM });
    expect(warn).not.toHaveBeenCalled();
  });

  it('trims surrounding whitespace, such as a trailing newline from the secret file', async () => {
    process.env.CLERK_JWT_KEY = `\n${PEM}\n`;
    expect(await optionsPassed()).toMatchObject({ jwtKey: PEM });
  });

  it('leaves jwtKey out when the variable is unset', async () => {
    delete process.env.CLERK_JWT_KEY;
    expect(await optionsPassed()).not.toHaveProperty('jwtKey');
    expect(warn).not.toHaveBeenCalled();
  });

  it('leaves jwtKey out when the variable is empty', async () => {
    process.env.CLERK_JWT_KEY = '  ';
    expect(await optionsPassed()).not.toHaveProperty('jwtKey');
    expect(warn).not.toHaveBeenCalled();
  });

  it('leaves jwtKey out, with a warning, for the Terraform placeholder', async () => {
    process.env.CLERK_JWT_KEY = 'REPLACE_ME';
    expect(await optionsPassed()).not.toHaveProperty('jwtKey');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('CLERK_JWT_KEY is not a PEM public key');
  });
});
