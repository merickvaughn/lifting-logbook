import { act, fireEvent, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Text } from 'react-native';

import AuthedLayout, { AUTH_LOAD_TIMEOUT_MS, AUTO_RETRY_MS, CANT_CONNECT_MESSAGE, unstable_settings } from './app/(authed)/_layout';
import RootLayout from './app/_layout';

// Jest applies __mocks__/@clerk/expo.tsx to every mobile test; `clerk` steers it.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { clerk, clerkInstance, finishLoading, resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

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
    jest.restoreAllMocks();
    resetClerk();
  });

  it('shows only the spinner until the wait is up', () => {
    renderRouter(ROUTES, { initialUrl: '/' });
    act(() => jest.advanceTimersByTime(AUTH_LOAD_TIMEOUT_MS - 1));
    expect(screen.getByLabelText('Loading')).toBeTruthy();
    expect(screen.queryByText(CANT_CONNECT_MESSAGE)).toBeNull();
  });

  it('then says it can’t connect, within 10 seconds, with a Retry that asks Clerk to load again', () => {
    expect(AUTH_LOAD_TIMEOUT_MS).toBeLessThan(10_000);
    renderRouter(ROUTES, { initialUrl: '/' });
    act(() => jest.advanceTimersByTime(AUTH_LOAD_TIMEOUT_MS));
    expect(screen.getByRole('alert')).toHaveTextContent(CANT_CONNECT_MESSAGE);
    expect(screen.queryByLabelText('Loading')).toBeNull();
    expect(clerkInstance.__internal_reloadInitialResources).not.toHaveBeenCalled();

    // Clerk doesn't load again by itself once the connection is back; Retry asks it to.
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(clerkInstance.__internal_reloadInitialResources).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Loading')).toBeTruthy();
    expect(screen.queryByText(CANT_CONNECT_MESSAGE)).toBeNull();
  });

  it('says it again after a Retry that still can’t connect', async () => {
    const failure = new Error('Network request failed');
    clerkInstance.__internal_reloadInitialResources.mockRejectedValueOnce(failure);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    renderRouter(ROUTES, { initialUrl: '/' });
    act(() => jest.advanceTimersByTime(AUTH_LOAD_TIMEOUT_MS));
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    // The rejected reload is left to the wait: no crash, no unhandled rejection.
    await act(async () => {});
    expect(warn).toHaveBeenCalledWith('[auth] Clerk reload failed', failure);
    expect(screen.getByLabelText('Loading')).toBeTruthy();
    act(() => jest.advanceTimersByTime(AUTH_LOAD_TIMEOUT_MS));
    expect(screen.getByText(CANT_CONNECT_MESSAGE)).toBeTruthy();
  });

  it('asks Clerk to load again by itself while the message shows, without logging each failure', async () => {
    clerkInstance.__internal_reloadInitialResources.mockRejectedValue(new Error('Network request failed'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    renderRouter(ROUTES, { initialUrl: '/' });
    act(() => jest.advanceTimersByTime(AUTH_LOAD_TIMEOUT_MS));
    expect(clerkInstance.__internal_reloadInitialResources).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(AUTO_RETRY_MS));
    expect(clerkInstance.__internal_reloadInitialResources).toHaveBeenCalledTimes(1);
    act(() => jest.advanceTimersByTime(AUTO_RETRY_MS));
    expect(clerkInstance.__internal_reloadInitialResources).toHaveBeenCalledTimes(2);
    await act(async () => {});
    // The message stays up between tries, rather than flashing the spinner every 10 seconds.
    expect(screen.getByText(CANT_CONNECT_MESSAGE)).toBeTruthy();
    expect(warn).not.toHaveBeenCalled();
  });

  it('opens the signed-in screens once an automatic try loads Clerk, and stops trying', async () => {
    // The connection is back: the automatic try loads Clerk, with no tap.
    clerkInstance.__internal_reloadInitialResources.mockImplementationOnce(async () => finishLoading());
    renderRouter(ROUTES, { initialUrl: '/' });
    act(() => jest.advanceTimersByTime(AUTH_LOAD_TIMEOUT_MS));
    expect(screen.getByText(CANT_CONNECT_MESSAGE)).toBeTruthy();
    await act(async () => jest.advanceTimersByTime(AUTO_RETRY_MS));
    expect(clerkInstance.__internal_reloadInitialResources).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Today')).toBeTruthy();
    act(() => jest.advanceTimersByTime(3 * AUTO_RETRY_MS));
    expect(clerkInstance.__internal_reloadInitialResources).toHaveBeenCalledTimes(1);
  });

  it('shows the signed-in screens when Clerk has loaded', () => {
    clerk.isLoaded = true;
    renderRouter(ROUTES, { initialUrl: '/' });
    act(() => jest.advanceTimersByTime(AUTH_LOAD_TIMEOUT_MS));
    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.queryByText(CANT_CONNECT_MESSAGE)).toBeNull();
  });
});
