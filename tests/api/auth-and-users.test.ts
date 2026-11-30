import bcrypt from 'bcryptjs';
import { describe, it, expect, afterEach } from 'vitest';
import { POST as signUpPOST } from '@/app/api/auth/sign-up/route';
import { POST as signInPOST } from '@/app/api/auth/sign-in/route';
import { POST as signOutPOST } from '@/app/api/auth/sign-out/route';
import { GET as currentUserGET, POST as currentUserPOST } from '@/app/api/users/current-user/route';
import { GET as roleGET } from '@/app/api/users/role/route';
import { getAsync, runAsync } from '@/db';
import { needsPasswordRehash } from '@/app/lib/auth';
import { createIsolatedSqliteTestEnv, makeNextRequest, seedOwnerAndTrainer } from '../helpers/testDb';

describe('API auth & user routes', () => {
  let cleanupEnv: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanupEnv) {
      await cleanupEnv();
      cleanupEnv = null;
    }
  });

  it('POST /api/auth/sign-up registers users and rejects duplicates', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;

    expect((await signUpPOST(makeNextRequest('/api/auth/sign-up', { method: 'POST', body: {} }))).status).toBe(400);

    const res = await signUpPOST(
      makeNextRequest('/api/auth/sign-up', {
        method: 'POST',
        body: { email: 'new@gym.test', password: 'Password123!' },
      })
    );
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.token).toBeTruthy();

    const dup = await signUpPOST(
      makeNextRequest('/api/auth/sign-up', {
        method: 'POST',
        body: { email: 'NEW@gym.test', password: 'Password123!' },
      })
    );
    expect(dup.status).toBe(400);
  });

  it('POST /api/auth/sign-in signs in, returns user+profile, auto-upgrades bcrypt hashes, and sign-out invalidates token', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);

    // flow = signUp
    const flowSignUp = await signInPOST(
      makeNextRequest('/api/auth/sign-in', {
        method: 'POST',
        body: { email: 'flowuser@gym.test', password: 'FlowPass1!', flow: 'signUp' },
      })
    );
    expect(flowSignUp.status).toBe(200);
    const flowBody = await flowSignUp.json();
    expect(flowBody.user).toEqual({ id: flowBody.userId, email: 'flowuser@gym.test', profile: null });

    // POST /api/users/current-user creates profile and refreshes cookie
    expect((await currentUserGET(makeNextRequest('/api/users/current-user'))).status).toBe(401);
    expect(
      (await currentUserPOST(
        makeNextRequest('/api/users/current-user', {
          method: 'POST',
          token: flowBody.token,
          body: { name: 'Bad Role', role: 'admin' },
        })
      )).status
    ).toBe(400);

    const createProf = await currentUserPOST(
      makeNextRequest('/api/users/current-user', {
        method: 'POST',
        token: flowBody.token,
        body: { name: 'Flow Trainer', role: 'trainer', phone: '9888877777' },
      })
    );
    expect(createProf.status).toBe(201);

    // Duplicate profile rejected
    expect(
      (await currentUserPOST(
        makeNextRequest('/api/users/current-user', {
          method: 'POST',
          token: flowBody.token,
          body: { name: 'Dup', role: 'trainer' },
        })
      )).status
    ).toBe(400);

    // Create a user with a legacy bcrypt hash and verify transparent upgrade on login
    const legacyHash = await bcrypt.hash('Legacy123!', 4);
    await runAsync(env.db, 'INSERT INTO users (id, email, password) VALUES (?, ?, ?)', [
      'user_legacy',
      'legacy@gym.test',
      legacyHash,
    ]);
    await runAsync(
      env.db,
      'INSERT INTO user_profiles (id, user_id, role, name, is_active) VALUES (?, ?, ?, ?, ?)',
      ['prof_legacy', 'user_legacy', 'trainer', 'Legacy Trainer', 1]
    );

    const badPass = await signInPOST(
      makeNextRequest('/api/auth/sign-in', {
        method: 'POST',
        body: { email: 'legacy@gym.test', password: 'Wrong' },
      })
    );
    expect(badPass.status).toBe(401);

    const legacyLogin = await signInPOST(
      makeNextRequest('/api/auth/sign-in', {
        method: 'POST',
        body: { email: 'LEGACY@gym.test', password: 'Legacy123!' },
      })
    );
    expect(legacyLogin.status).toBe(200);
    const loginPayload = await legacyLogin.json();
    expect(loginPayload.user.profile.role).toBe('trainer');

    const upgradedUser = await getAsync<{ password: string }>(env.db, 'SELECT password FROM users WHERE id = ?', ['user_legacy']);
    expect(needsPasswordRehash(upgradedUser!.password)).toBe(false);

    // Deactivated account gets 403
    await runAsync(env.db, 'UPDATE user_profiles SET is_active = 0 WHERE user_id = ?', ['user_legacy']);
    const inactiveRes = await signInPOST(
      makeNextRequest('/api/auth/sign-in', {
        method: 'POST',
        body: { email: 'legacy@gym.test', password: 'Legacy123!' },
      })
    );
    expect(inactiveRes.status).toBe(403);

    // GET /api/users/current-user & GET /api/users/role
    const cuRes = await currentUserGET(makeNextRequest('/api/users/current-user', { token: seeded.ownerToken }));
    expect(cuRes.status).toBe(200);
    expect((await cuRes.json()).profile.role).toBe('owner');

    const roleRes = await roleGET(makeNextRequest('/api/users/role', { token: seeded.trainerToken }));
    expect(roleRes.status).toBe(200);
    expect(await roleRes.json()).toEqual({ role: 'trainer' });

    // POST /api/auth/sign-out invalidates token
    const outRes = await signOutPOST(makeNextRequest('/api/auth/sign-out', { method: 'POST', token: seeded.ownerToken }));
    expect(outRes.status).toBe(200);

    const afterSignOut = await currentUserGET(makeNextRequest('/api/users/current-user', { token: seeded.ownerToken }));
    expect(afterSignOut.status).toBe(401);
  });
});
