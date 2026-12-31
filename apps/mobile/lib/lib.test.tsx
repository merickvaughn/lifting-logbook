import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Alert, Linking } from 'react-native';

import { ENVIRONMENTS } from '../config';
import { openWeb } from './openWeb';
import { useLatestRequest } from './useLatestRequest';
import { useRead } from './useRead';
import { useSingleFlight } from './useSingleFlight';
import { useUserSettings } from './useUserSettings';

describe('useLatestRequest', () => {
  it('lets only the newest request through', () => {
    const { result } = renderHook(() => useLatestRequest());
    const first = result.current.begin();
    const second = result.current.begin();
    expect(result.current.isLatest(first)).toBe(false);
    expect(result.current.isLatest(second)).toBe(true);
    expect(result.current.latest()).toBe(second);
  });

  it('makes every request stale on invalidate and on unmount', () => {
    const { result, unmount } = renderHook(() => useLatestRequest());
    const id = result.current.begin();
    act(() => result.current.invalidate());
    expect(result.current.isLatest(id)).toBe(false);
    const next = result.current.begin();
    const { isLatest } = result.current;
    unmount();
    expect(isLatest(next)).toBe(false);
  });

  it('keeps the same functions across renders, so effects that use them don’t rerun', () => {
    const { result, rerender } = renderHook(() => useLatestRequest());
    const before = result.current;
    rerender({});
    expect(result.current).toBe(before);
  });
});

describe('openWeb', () => {
  it('opens the web app’s page in the browser', () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    openWeb('/settings/units');
    expect(open).toHaveBeenCalledWith(`${ENVIRONMENTS.staging.webUrl}/settings/units`);
  });

  it('gives the address when no browser opens', async () => {
    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no browser'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    openWeb('/history');
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Couldn’t open your browser', expect.stringContaining(`${ENVIRONMENTS.staging.webUrl}/history`)));
  });
});

describe('useUserSettings', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });
  const respond = (status: number, body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  const wrapper = ({ children }: { children: ReactNode }) => <>{children}</>;

  it('reads the lifter’s settings and their weight unit', async () => {
    global.fetch = jest.fn(() => respond(200, { unit: 'kg', lengthUnit: 'cm' }));
    const { result } = renderHook(() => useUserSettings(), { wrapper });
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('loaded'));
    expect(result.current.unit).toBe('kg');
    expect(result.current.settings?.lengthUnit).toBe('cm');
    expect(String(jest.mocked(global.fetch).mock.calls[0][0])).toMatch(/\/users\/me\/settings$/);
  });

  it('falls back to the default unit when the lifter has none', async () => {
    global.fetch = jest.fn(() => respond(200, { unit: null, lengthUnit: 'in' }));
    const { result } = renderHook(() => useUserSettings(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('loaded'));
    expect(result.current.unit).toBe('lbs');
  });

  it('reports a failed read, and reload reads again', async () => {
    global.fetch = jest
      .fn()
      .mockImplementationOnce(() => respond(500, { code: 'internal-error', message: 'boom' }))
      .mockImplementation(() => respond(200, { unit: 'kg', lengthUnit: 'cm' }));
    const { result } = renderHook(() => useUserSettings(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.unit).toBe('lbs');
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.status).toBe('loaded'));
    expect(result.current.unit).toBe('kg');
  });
});

describe('useSingleFlight', () => {
  it('runs one task at a time, busy while it runs', async () => {
    const { result } = renderHook(() => useSingleFlight());
    let finish: () => void = () => {};
    const task = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    let first = Promise.resolve(false);
    let second = Promise.resolve(true);
    // Both before React renders, as a quick double tap lands.
    act(() => {
      first = result.current.run(task);
      second = result.current.run(task);
    });
    expect(task).toHaveBeenCalledTimes(1);
    expect(result.current.busy).toBe(true);
    await expect(second).resolves.toBe(false);
    await act(async () => finish());
    await expect(first).resolves.toBe(true);
    expect(result.current.busy).toBe(false);
  });

  it('passes a task’s error on, and runs the next task after it', async () => {
    const { result } = renderHook(() => useSingleFlight());
    await act(async () => {
      await expect(result.current.run(() => Promise.reject(new Error('lost')))).rejects.toThrow('lost');
    });
    expect(result.current.busy).toBe(false);
    await act(async () => {
      await expect(result.current.run(() => Promise.resolve())).resolves.toBe(true);
    });
  });
});

describe('useRead (#3451)', () => {
  it('drops a save that answers after the read moved to another key', async () => {
    const load = (key: string) => () => Promise.resolve([`${key}-read`]);
    const { result, rerender } = renderHook(({ key }: { key: string }) => useRead(key, 'goal', load(key)), {
      initialProps: { key: 'a' },
    });
    await waitFor(() => expect(result.current.data).toEqual(['a-read']));
    const saveForA = result.current.setData;
    rerender({ key: 'b' });
    await waitFor(() => expect(result.current.data).toEqual(['b-read']));
    act(() => saveForA(['a-saved']));
    expect(result.current.data).toEqual(['b-read']);
    act(() => result.current.setData(['b-saved']));
    expect(result.current.data).toEqual(['b-saved']);
  });
});
