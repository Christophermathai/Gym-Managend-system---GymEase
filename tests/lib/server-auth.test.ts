import { describe, it, expect, beforeEach, vi } from 'vitest';

const cookieJar = new Map<string, { value: string; options?: Record<string, unknown> }>();

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => {
      const entry = cookieJar.get(name);
      return entry ? { name, value: entry.value } : undefined;
    },
    set: (name: string, value: string, options?: Record<string, unknown>) => {
      cookieJar.set(name, { value, options });
    },
    delete: (name: string) => {
      cookieJar.delete(name);
    },
  })),
}));

import { getAuthUser, setAuthCookie, clearAuthCookie } from '@/app/lib/server-auth';
import { createToken } from '@/app/lib/auth';

describe('app/lib/server-auth', () => {
  beforeEach(() => {
    cookieJar.clear();
  });

  it('setAuthCookie sets token cookie, getAuthUser decodes it, and clearAuthCookie removes it', async () => {
    expect(await getAuthUser()).toBeNull();

    const token = createToken('u_srv', 'srv@gym.test', 'owner');
    await setAuthCookie(token);

    expect(cookieJar.get('token')?.options).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60,
    });

    const user = await getAuthUser();
    expect(user).toMatchObject({ userId: 'u_srv', email: 'srv@gym.test', role: 'owner' });

    await setAuthCookie('invalid-token');
    expect(await getAuthUser()).toBeNull();

    await clearAuthCookie();
    expect(await getAuthUser()).toBeNull();
  });
});
