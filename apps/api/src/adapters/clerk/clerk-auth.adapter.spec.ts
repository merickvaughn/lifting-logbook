import { createSign, generateKeyPairSync } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { ClerkAuthProvider, parseAuthorizedParties } from './clerk-auth.adapter';

// Clerk's real verifyToken does the azp check. The test signs its own tokens, so it hands
// verifyToken the matching public key (jwtKey) in place of the secret key, which would
// fetch Clerk's JWKS over the network. Everything the adapter passes, including
// authorizedParties, reaches the real implementation unchanged.
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

jest.mock('@clerk/backend', () => {
  const actual = jest.requireActual('@clerk/backend');
  return {
    ...actual,
    verifyToken: (token: string, options: Record<string, unknown>) =>
      actual.verifyToken(token, { ...options, secretKey: undefined, jwtKey: publicPem }),
  };
});

function base64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function signToken(azp: string): string {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64url({ alg: 'RS256', typ: 'JWT', kid: 'test' })}.${base64url({
    sub: 'user_1',
    azp,
    iat: now - 10,
    nbf: now - 10,
    exp: now + 60,
  })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(privateKey).toString('base64url');
  return `${unsigned}.${signature}`;
}

const WEB = 'https://web.example.com';
const MOBILE = 'https://mobile.example.com';

describe('ClerkAuthProvider authorized parties (#1620)', () => {
  const saved = process.env.CLERK_AUTHORIZED_PARTY;
  afterEach(() => {
    // Assigning undefined to process.env stores the string "undefined", so delete instead.
    if (saved === undefined) delete process.env.CLERK_AUTHORIZED_PARTY;
    else process.env.CLERK_AUTHORIZED_PARTY = saved;
  });

  it('accepts a token from any party in a comma-separated CLERK_AUTHORIZED_PARTY', async () => {
    process.env.CLERK_AUTHORIZED_PARTY = ` ${WEB} , ${MOBILE},`;
    const provider = new ClerkAuthProvider();
    await expect(provider.verifyToken(signToken(WEB))).resolves.toMatchObject({ id: 'user_1' });
    await expect(provider.verifyToken(signToken(MOBILE))).resolves.toMatchObject({ id: 'user_1' });
  });

  it('rejects a token from a party not in the list with a 401', async () => {
    process.env.CLERK_AUTHORIZED_PARTY = `${WEB},${MOBILE}`;
    const provider = new ClerkAuthProvider();
    await expect(provider.verifyToken(signToken('https://evil.example.com'))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('applies the list on the networkless CLERK_JWT_KEY path too (#1753)', async () => {
    const savedKey = process.env.CLERK_JWT_KEY;
    process.env.CLERK_JWT_KEY = publicPem;
    process.env.CLERK_AUTHORIZED_PARTY = `${WEB},${MOBILE}`;
    try {
      const provider = new ClerkAuthProvider();
      await expect(provider.verifyToken(signToken(MOBILE))).resolves.toMatchObject({ id: 'user_1' });
      await expect(provider.verifyToken(signToken('https://evil.example.com'))).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    } finally {
      if (savedKey === undefined) delete process.env.CLERK_JWT_KEY;
      else process.env.CLERK_JWT_KEY = savedKey;
    }
  });

  it('leaves the check off when CLERK_AUTHORIZED_PARTY is unset', async () => {
    delete process.env.CLERK_AUTHORIZED_PARTY;
    const provider = new ClerkAuthProvider();
    await expect(provider.verifyToken(signToken('https://anything.example.com'))).resolves.toMatchObject({
      id: 'user_1',
    });
  });
});

describe('parseAuthorizedParties', () => {
  it('splits on commas, trims, and drops empty entries', () => {
    expect(parseAuthorizedParties(` ${WEB} ,,${MOBILE} , `)).toEqual([WEB, MOBILE]);
    expect(parseAuthorizedParties(WEB)).toEqual([WEB]);
    expect(parseAuthorizedParties('')).toEqual([]);
    expect(parseAuthorizedParties(undefined)).toEqual([]);
  });
});
