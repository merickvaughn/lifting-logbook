import { act, fireEvent, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Text } from 'react-native';

import AuthedLayout, { AUTH_LOAD_TIMEOUT_MS, CANT_CONNECT_MESSAGE, unstable_settings } from './app/(authed)/_layout';
import RootLayout from './app/_layout';

// Jest applies __mocks__/@clerk/expo.tsx to every mobile test; `clerk` steers it.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { clerk, resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

const ROUTES = {
  _layout: RootLayout,
  '(authed)/_layout': { default: AuthedLayout, unstable_settings },
  '(authed)/(tabs)/index': () => <Text>Today</Text>,
};

// Offline, Clerk never finishes loading: the spinner has to give way to a message (#3133).
// spec: requirement-352
describe('launching while Clerk can’t load (#3133)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    clerk.isLoaded = false;
  });
  afterEach(() => {
    jest.useRealTimers();
    resetClerk();
  });

  it('shows only the spinner until the wait is up', () => {
    renderRouter(ROUTES, { initialUrl: '/' });
    act(() => jest.advanceTimersByTime(AUTH_LOAD_TIMEOUT_MS - 1));
    expect(screen.getByLabelText('Loading')).toBeTruthy();
    expect(screen.queryByText(CANT_CONNECT_MESSAGE)).toBeNull();
  });

  it('then says it can’t connect, within 10 seconds, with a Retry that waits again', () => {
    expect(AUTH_LOAD_TIMEOUT_MS).toBeLessThan(10_000);
    renderRouter(ROUTES, { initialUrl: '/' });
    act(() => jest.advanceTimersByTime(AUTH_LOAD_TIMEOUT_MS));
    expect(screen.getByRole('alert')).toHaveTextContent(CANT_CONNECT_MESSAGE);
    expect(screen.queryByLabelText('Loading')).toBeNull();

    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(screen.getByLabelText('Loading')).toBeTruthy();
    expect(screen.queryByText(CANT_CONNECT_MESSAGE)).toBeNull();
    act(() => jest.advanceTimersByTime(AUTH_LOAD_TIMEOUT_MS));
    expect(screen.getByText(CANT_CONNECT_MESSAGE)).toBeTruthy();
  });

  it('shows the signed-in screens when Clerk has loaded', () => {
    clerk.isLoaded = true;
    renderRouter(ROUTES, { initialUrl: '/' });
    act(() => jest.advanceTimersByTime(AUTH_LOAD_TIMEOUT_MS));
    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.queryByText(CANT_CONNECT_MESSAGE)).toBeNull();
  });
});
