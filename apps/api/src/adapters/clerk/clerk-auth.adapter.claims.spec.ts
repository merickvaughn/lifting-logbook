import { UnauthorizedException } from '@nestjs/common';
import { ClerkAuthProvider } from './clerk-auth.adapter';

// The real verifyToken is replaced so each test chooses the verified claims. getUser is a
// Clerk Backend API call that fails, standing in for a Clerk outage: the adapter must never
// reach it (#1694).
const mockVerifyToken = jest.fn();
const mockGetUser = jest.fn(async () => {
  throw new Error('Clerk Backend API unavailable');
});
const mockCreateClerkClient = jest.fn(() => ({ users: { getUser: mockGetUser } }));

jest.mock('@clerk/backend', () => ({
  verifyToken: (...args: unknown[]) => mockVerifyToken(...args),
  createClerkClient: (...args: unknown[]) => mockCreateClerkClient(...(args as [])),
}));

describe('ClerkAuthProvider profile from session-token claims (#1694)', () => {
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    mockVerifyToken.mockReset();
    mockGetUser.mockClear();
    mockCreateClerkClient.mockClear();
    // Any network call the adapter made after verification would fail here.
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'));
  });

  afterEach(() => fetchSpy.mockRestore());

  it('reads email and name from the claims', async () => {
    mockVerifyToken.mockResolvedValue({ sub: 'user_1', email: 'a@example.com', name: 'Ada Lovelace' });
    await expect(new ClerkAuthProvider().verifyToken('t')).resolves.toEqual({
      id: 'user_1',
      email: 'a@example.com',
      displayName: 'Ada Lovelace',
      provider: 'clerk',
    });
  });

  it('makes no Clerk Backend API call on any request, first or repeated', async () => {
    mockVerifyToken.mockResolvedValue({ sub: 'user_1', email: 'a@example.com' });
    const provider = new ClerkAuthProvider();
    await provider.verifyToken('t');
    await provider.verifyToken('t');
    expect(mockCreateClerkClient).not.toHaveBeenCalled();
    expect(mockGetUser).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('still authenticates a valid token while the Clerk Backend API is down', async () => {
    mockVerifyToken.mockResolvedValue({ sub: 'user_1', email: 'a@example.com' });
    await expect(new ClerkAuthProvider().verifyToken('t')).resolves.toMatchObject({ id: 'user_1' });
  });

  it('gives an empty email and no display name when the claims are absent', async () => {
    mockVerifyToken.mockResolvedValue({ sub: 'user_1' });
    const user = await new ClerkAuthProvider().verifyToken('t');
    expect(user).toEqual({ id: 'user_1', email: '', provider: 'clerk' });
    expect(user).not.toHaveProperty('displayName');
  });

  it('ignores non-string or empty claims', async () => {
    mockVerifyToken.mockResolvedValue({ sub: 'user_1', email: null, name: '' });
    await expect(new ClerkAuthProvider().verifyToken('t')).resolves.toEqual({
      id: 'user_1',
      email: '',
      provider: 'clerk',
    });
  });

  // A browser's token names its origin; a native client's names none (#2997).
  it('reads the authorized party from a browser token, and leaves it out for a native one', async () => {
    mockVerifyToken.mockResolvedValue({ sub: 'user_1', azp: 'https://liftinglogbook.com' });
    await expect(new ClerkAuthProvider().verifyToken('t')).resolves.toEqual({
      id: 'user_1',
      email: '',
      provider: 'clerk',
      authorizedParty: 'https://liftinglogbook.com',
    });
    mockVerifyToken.mockResolvedValue({ sub: 'user_1' });
    expect(await new ClerkAuthProvider().verifyToken('t')).not.toHaveProperty('authorizedParty');
  });

  it('still rejects a token that fails verification with a 401', async () => {
    mockVerifyToken.mockRejectedValue(new Error('bad signature'));
    await expect(new ClerkAuthProvider().verifyToken('t')).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
