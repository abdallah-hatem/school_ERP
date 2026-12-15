import { afterEach, expect, it, vi } from 'vitest';
import { ACCESS_TOKEN_KEY, REFRESH_TOKEN_KEY } from '@/lib/middlewareFunctions';
import { LOGOUT } from './apis';

const jar = vi.hoisted(() => new Map<string, { value: string }>());
vi.mock('next/headers', () => ({
  cookies: async () => jar,
  headers: async () => new Headers({ 'next-action': 'logout' }),
}));

afterEach(() => {
  jar.clear();
  vi.unstubAllGlobals();
});

it.each(['expired-access', undefined])('sends the refresh bearer for logout with access %s', async (access) => {
  if (access) jar.set(ACCESS_TOKEN_KEY, { value: access });
  jar.set(REFRESH_TOKEN_KEY, { value: 'session-refresh' });
  const request = vi.fn().mockResolvedValue(Response.json({ data: {} }));
  vi.stubGlobal('fetch', request);

  await LOGOUT();

  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith(expect.stringMatching(/\/auth\/logout$/), expect.objectContaining({
    method: 'POST',
    headers: expect.objectContaining({ Authorization: 'Bearer session-refresh' }),
  }));
});
