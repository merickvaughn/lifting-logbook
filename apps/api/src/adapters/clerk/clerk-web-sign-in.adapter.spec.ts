import { ClerkWebSignInTokenIssuer, WEB_SIGN_IN_TOKEN_SECONDS } from './clerk-web-sign-in.adapter';

const mockCreateSignInToken = jest.fn();
const mockCreateClerkClient = jest.fn((..._args: unknown[]) => ({
  signInTokens: { createSignInToken: mockCreateSignInToken },
}));

jest.mock('@clerk/backend', () => ({
  createClerkClient: (...args: unknown[]) => mockCreateClerkClient(...args),
}));

// The secret key is passed in: jest.env.setup.js blocks writes to process.env.CLERK_SECRET_KEY.
describe('ClerkWebSignInTokenIssuer (#2997)', () => {
  it('asks Clerk for a one-minute token for the user, with the API secret key', async () => {
    mockCreateSignInToken.mockResolvedValue({ id: 'sit_1', token: 'ticket-1', status: 'pending' });

    await expect(new ClerkWebSignInTokenIssuer('sk_test_example').issue('user_1')).resolves.toBe('ticket-1');

    expect(mockCreateClerkClient).toHaveBeenCalledWith({ secretKey: 'sk_test_example' });
    expect(mockCreateSignInToken).toHaveBeenCalledWith({ userId: 'user_1', expiresInSeconds: 60 });
    expect(WEB_SIGN_IN_TOKEN_SECONDS).toBe(60);
  });

  it('passes on a Clerk failure, so the app opens the page without the token', async () => {
    mockCreateSignInToken.mockRejectedValue(new Error('Clerk Backend API unavailable'));
    await expect(new ClerkWebSignInTokenIssuer('sk_test_example').issue('user_1')).rejects.toThrow(
      'Clerk Backend API unavailable',
    );
  });
});
