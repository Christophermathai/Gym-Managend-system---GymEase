import { describe, it, expect, afterEach } from 'vitest';
import { GET as staffGET, POST as staffPOST } from '@/app/api/staff/route';
import { PUT as staffPUT, DELETE as staffDELETE } from '@/app/api/staff/[id]/route';
import { POST as resetPasswordPOST } from '@/app/api/staff/[id]/reset-password/route';
import { POST as signInPOST } from '@/app/api/auth/sign-in/route';
import { getAsync } from '@/db';
import { createIsolatedSqliteTestEnv, makeNextRequest, seedOwnerAndTrainer } from '../helpers/testDb';

describe('API staff & staff/[id]/reset-password routes', () => {
  let cleanupEnv: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanupEnv) {
      await cleanupEnv();
      cleanupEnv = null;
    }
  });

  it('manages trainer/non-trainer lifecycle, password reset, and access revocation', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);
    const now = Date.now();

    expect((await staffGET(makeNextRequest('/api/staff', { token: seeded.trainerToken }))).status).toBe(403);

    // Missing trainer email/password rejected
    expect(
      (await staffPOST(
        makeNextRequest('/api/staff', {
          method: 'POST',
          token: seeded.ownerToken,
          body: { name: 'Coach X', role: 'trainer', phone: '9111222333', salary: 15000, joiningDate: now },
        })
      )).status
    ).toBe(400);

    // Create trainer (with PBKDF2 user + profile)
    const createTrainer = await staffPOST(
      makeNextRequest('/api/staff', {
        method: 'POST',
        token: seeded.ownerToken,
        body: {
          name: 'Coach Arjun',
          role: 'trainer',
          email: 'arjun@gym.test',
          password: 'InitialPass1!',
          phone: '9111222334',
          salary: 20000,
          joiningDate: now,
        },
      })
    );
    expect(createTrainer.status).toBe(201);
    const { id: staffId } = await createTrainer.json();

    // Update trainer email & name via PUT /api/staff/[id]
    const updateRes = await staffPUT(
      makeNextRequest(`/api/staff/${staffId}`, {
        method: 'PUT',
        token: seeded.ownerToken,
        body: { name: 'Coach Arjun S', email: 'arjun.updated@gym.test', salary: 22000 },
      }),
      { params: Promise.resolve({ id: staffId }) }
    );
    expect(updateRes.status).toBe(200);

    // Wrong admin password rejected on reset-password
    expect(
      (await resetPasswordPOST(
        makeNextRequest(`/api/staff/${staffId}/reset-password`, {
          method: 'POST',
          token: seeded.ownerToken,
          body: { adminPassword: 'wrong', action: 'reset', newPassword: 'NewPass2!' },
        }),
        { params: Promise.resolve({ id: staffId }) }
      )).status
    ).toBe(401);

    // Admin resets trainer password -> trainer can sign in with new password
    const resetOk = await resetPasswordPOST(
      makeNextRequest(`/api/staff/${staffId}/reset-password`, {
        method: 'POST',
        token: seeded.ownerToken,
        body: { adminPassword: seeded.ownerPassword, action: 'reset', newPassword: 'NewPass2!' },
      }),
      { params: Promise.resolve({ id: staffId }) }
    );
    expect(resetOk.status).toBe(200);

    const newLogin = await signInPOST(
      makeNextRequest('/api/auth/sign-in', {
        method: 'POST',
        body: { email: 'arjun.updated@gym.test', password: 'NewPass2!' },
      })
    );
    expect(newLogin.status).toBe(200);

    // Soft-delete then hard-delete inactive trainer deletes user & profile too
    expect(
      (await staffDELETE(
        makeNextRequest(`/api/staff/${staffId}`, { method: 'DELETE', token: seeded.ownerToken }),
        { params: Promise.resolve({ id: staffId }) }
      )).status
    ).toBe(200);
    expect(await getAsync(env.db, 'SELECT is_active FROM staff WHERE id = ?', [staffId])).toEqual({ is_active: 0 });

    expect(
      (await staffDELETE(
        makeNextRequest(`/api/staff/${staffId}`, { method: 'DELETE', token: seeded.ownerToken }),
        { params: Promise.resolve({ id: staffId }) }
      )).status
    ).toBe(200);
    expect(await getAsync(env.db, 'SELECT id FROM users WHERE email = ?', ['arjun.updated@gym.test'])).toBeUndefined();

    // Create second trainer and test revoke action
    const createTrainer2 = await staffPOST(
      makeNextRequest('/api/staff', {
        method: 'POST',
        token: seeded.ownerToken,
        body: {
          name: 'Coach Priya',
          role: 'trainer',
          email: 'priya@gym.test',
          password: 'Pass123!',
          phone: '9111222335',
          salary: 18000,
          joiningDate: now,
        },
      })
    );
    const { id: staff2Id } = await createTrainer2.json();

    const revokeRes = await resetPasswordPOST(
      makeNextRequest(`/api/staff/${staff2Id}/reset-password`, {
        method: 'POST',
        token: seeded.ownerToken,
        body: { adminPassword: seeded.ownerPassword, action: 'revoke' },
      }),
      { params: Promise.resolve({ id: staff2Id }) }
    );
    expect(revokeRes.status).toBe(200);
    expect(await getAsync(env.db, 'SELECT id FROM users WHERE email = ?', ['priya@gym.test'])).toBeUndefined();
    expect(await getAsync(env.db, 'SELECT is_active FROM staff WHERE id = ?', [staff2Id])).toEqual({ is_active: 0 });

    // ISO date string joiningDate & salary = 0 accepted and coerced to numeric epoch ms (Postgres BIGINT compatible)
    const createIso = await staffPOST(
      makeNextRequest('/api/staff', {
        method: 'POST',
        token: seeded.ownerToken,
        body: {
          name: 'Intern Ravi',
          role: 'receptionist',
          phone: '9111222339',
          salary: 0,
          joiningDate: '2026-11-01',
        },
      })
    );
    expect(createIso.status).toBe(201);
    const { id: isoStaffId } = await createIso.json();
    const insertedRow = await getAsync<{ salary: number; joining_date: number }>(
      env.db,
      'SELECT salary, joining_date FROM staff WHERE id = ?',
      [isoStaffId]
    );
    expect(insertedRow?.salary).toBe(0);
    expect(typeof insertedRow?.joining_date).toBe('number');
    expect(insertedRow?.joining_date).toBe(Date.parse('2026-11-01'));

    const updateIso = await staffPUT(
      makeNextRequest(`/api/staff/${isoStaffId}`, {
        method: 'PUT',
        token: seeded.ownerToken,
        body: { joiningDate: '2026-12-01' },
      }),
      { params: Promise.resolve({ id: isoStaffId }) }
    );
    expect(updateIso.status).toBe(200);
    const updatedRow = await getAsync<{ joining_date: number }>(
      env.db,
      'SELECT joining_date FROM staff WHERE id = ?',
      [isoStaffId]
    );
    expect(updatedRow?.joining_date).toBe(Date.parse('2026-12-01'));
  });
});
