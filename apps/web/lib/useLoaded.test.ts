import { act, renderHook, waitFor } from '@testing-library/react';
import { useLoaded } from './useLoaded';

jest.mock('./log-client-error', () => ({ logClientError: jest.fn() }));

it('drops a save that ends after the key has changed', async () => {
  const load = (key: string) => Promise.resolve(`read ${key}`);
  const { result, rerender } = renderHook(({ key }) => useLoaded('read', key, load), { initialProps: { key: 'a' } });
  await waitFor(() => expect(result.current.data).toBe('read a'));
  const saveForA = result.current.setData;

  rerender({ key: 'b' });
  await waitFor(() => expect(result.current.data).toBe('read b'));
  act(() => saveForA('saved a'));
  expect(result.current.data).toBe('read b');

  act(() => result.current.setData('saved b'));
  expect(result.current.data).toBe('saved b');
});
