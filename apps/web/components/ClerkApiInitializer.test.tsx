import { render } from '@testing-library/react';

const useAuth = jest.fn();
jest.mock('@clerk/nextjs', () => ({ useAuth: () => useAuth() }));
const setAuthTokenGetter = jest.fn();
jest.mock('@/lib/client-api', () => ({ setAuthTokenGetter: (fn: unknown) => setAuthTokenGetter(fn) }));

import { ClerkApiInitializer } from './ClerkApiInitializer';

describe('ClerkApiInitializer (#708)', () => {
  beforeEach(() => {
    useAuth.mockReset();
    setAuthTokenGetter.mockReset();
  });

  it('registers the token getter only once Clerk has loaded', () => {
    const getToken = jest.fn();
    useAuth.mockReturnValue({ isLoaded: false, getToken });
    const { rerender } = render(<ClerkApiInitializer />);
    expect(setAuthTokenGetter).not.toHaveBeenCalled();

    useAuth.mockReturnValue({ isLoaded: true, getToken });
    rerender(<ClerkApiInitializer />);
    expect(setAuthTokenGetter).toHaveBeenCalledTimes(1);
    expect(setAuthTokenGetter).toHaveBeenCalledWith(getToken);
  });
});
