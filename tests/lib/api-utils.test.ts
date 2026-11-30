import { describe, it, expect, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import {
  isSecureRequest,
  getAuthContext,
  getAuthUserContext,
  getUserRole,
  getAuthUserId,
  invalidateAuthCache,
  invalidateAuthCacheForUser,
  clearAuthCache,
} from '@/app/lib/api-utils';
import { runAsync, closeDatabase } from '@/db';
import { createToken } from '@/app/lib/auth';
import { createIsolatedSqliteTestEnv, makeNextRequest, seedOwnerAndTrainer } from '../helpers/testDb';

describe('app/lib/api-utils', () => {
  let cleanupEnv: (() => Promise<void>) | null = null;

  afterEach(async () => {
    clearAuthCache();
    if (cleanupEnv) {
      await cleanupEnv();
      cleanupEnv = null;
    }
  });

  it('isSecureRequest checks x-forwarded-proto first then request URL protocol', () => {
    const httpsForwarded = new NextRequest('http://localhost:3000/api/test', {
      headers: { 'x-forwarded-proto': 'https, http' },
    });
    expect(isSecureRequest(httpsForwarded)).toBe(true);

    const httpForwarded = new NextRequest('https://example.com/api/test', {
      headers: { 'x-forwarded-proto': 'http' },
    });
    expect(isSecureRequest(httpForwarded)).toBe(false);

    expect(isSecureRequest(new NextRequest('https://gymease.workers.dev/api/test'))).toBe(true);
    expect(isSecureRequest(new NextRequest('http://localhost:3000/api/test'))).toBe(false);
  });

  it('getAuthContext returns null when DB is not configured or token is invalid/missing', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: false });
    cleanupEnv = env.cleanup;

    expect(await getAuthContext(makeNextRequest('/api/test'))).toBeNull();
    expect(await getAuthContext(makeNextRequest('/api/test', { token: 'bad-jwt' }))).toBeNull();

    const orphanToken = createToken('u_any', 'a@b.com', 'owner');
    expect(await getAuthContext(makeNextRequest('/api/test', { token: orphanToken }))).toBeNull();
    expect(await getUserRole('u_any')).toBeNull();
  });

  it('getAuthContext validates DB users/tokens, supports caching, invalidation, and sync helpers', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);

    const reqBearer = makeNextRequest('/api/test', { token: seeded.ownerToken });
    const reqCookie = makeNextRequest('/api/test', { cookieToken: seeded.trainerToken });

    // Synchronous JWT helpers
    expect(getAuthUserContext(reqBearer)).toMatchObject({ userId: seeded.ownerId, role: 'owner' });
    expect(getAuthUserContext(makeNextRequest('/api/test'))).toBeNull();
    expect(getAuthUserId(reqCookie)).toBe(seeded.trainerId);
    expect(getAuthUserId(makeNextRequest('/api/test'))).toBeNull();

    // getUserRole falls back to DB profile
    expect(await getUserRole(seeded.ownerId)).toBe('owner');
    expect(await getUserRole('missing_user')).toBeNull();

    // Full DB auth check + 30s cache hit
    expect(await getAuthContext(reqBearer)).toEqual({ userId: seeded.ownerId, role: 'owner' });
    expect(await getAuthContext(reqCookie)).toEqual({ userId: seeded.trainerId, role: 'trainer' });

    // Deactivate trainer in DB -> cached hit returns until invalidated
    await runAsync(env.db, 'UPDATE user_profiles SET is_active = 0 WHERE user_id = ?', [seeded.trainerId]);
    expect(await getAuthContext(reqCookie)).toEqual({ userId: seeded.trainerId, role: 'trainer' });

    invalidateAuthCacheForUser(seeded.trainerId);
    expect(await getAuthContext(reqCookie)).toBeNull();

    // Token invalidation + single token cache clear
    await runAsync(env.db, 'INSERT INTO invalidated_tokens (token) VALUES (?)', [seeded.ownerToken]);
    invalidateAuthCache(seeded.ownerToken);
    expect(await getAuthContext(reqBearer)).toBeNull();

    // Non-existent user fails auth
    const ghostToken = createToken('user_ghost', 'ghost@gym.test', 'owner');
    expect(await getAuthContext(makeNextRequest('/api/test', { token: ghostToken }))).toBeNull();

    // Database generation change clears cache cleanly
    const freshTrainerToken = createToken(seeded.trainerId, seeded.trainerEmail, 'trainer');
    await runAsync(env.db, 'UPDATE user_profiles SET is_active = 1 WHERE user_id = ?', [seeded.trainerId]);
    expect(await getAuthContext(makeNextRequest('/api/test', { token: freshTrainerToken }))).toEqual({
      userId: seeded.trainerId,
      role: 'trainer',
    });
    await closeDatabase();
  });
});
