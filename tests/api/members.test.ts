import { describe, it, expect, afterEach } from 'vitest';
import { GET as membersGET, POST as membersPOST } from '@/app/api/members/route';
import { GET as memberByIdGET, PATCH as memberByIdPATCH, DELETE as memberByIdDELETE } from '@/app/api/members/[id]/route';
import { batchAsync, getAsync } from '@/db';
import { createIsolatedSqliteTestEnv, makeNextRequest, seedOwnerAndTrainer } from '../helpers/testDb';

describe('API members & members/[id] routes', () => {
  let cleanupEnv: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanupEnv) {
      await cleanupEnv();
      cleanupEnv = null;
    }
  });

  it('POST /api/members validates input and creates member + optional subscription atomically', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);

    await batchAsync(env.db, [
      {
        sql: 'INSERT INTO fee_plans (id, name, duration, monthly_fee, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?)',
        params: ['plan_m1', 'Monthly Plan', 1, 1200, 1, seeded.ownerId],
      },
    ]);

    expect((await membersPOST(makeNextRequest('/api/members', { method: 'POST' }))).status).toBe(401);
    expect(
      (await membersPOST(makeNextRequest('/api/members', { method: 'POST', token: seeded.ownerToken, body: { name: 'A' } }))).status
    ).toBe(400);

    const createRes = await membersPOST(
      makeNextRequest('/api/members', {
        method: 'POST',
        token: seeded.trainerToken,
        body: {
          name: 'Rahul Sharma',
          phone: ' 9876543210 ',
          email: 'rahul@test.com',
          gender: 'male',
          bloodGroup: 'O+',
          feePlanId: 'plan_m1',
          admissionDate: Date.now(),
        },
      })
    );
    expect(createRes.status).toBe(201);
    const { memberDocId } = await createRes.json();
    expect(memberDocId).toBeTruthy();

    // Duplicate trimmed phone rejected
    expect(
      (await membersPOST(
        makeNextRequest('/api/members', {
          method: 'POST',
          token: seeded.ownerToken,
          body: { name: 'Dup', phone: '9876543210', admissionDate: Date.now() },
        })
      )).status
    ).toBe(400);

    // Invalid plan rejected
    expect(
      (await membersPOST(
        makeNextRequest('/api/members', {
          method: 'POST',
          token: seeded.ownerToken,
          body: { name: 'Bad Plan', phone: '9876543299', feePlanId: 'missing', admissionDate: Date.now() },
        })
      )).status
    ).toBe(400);
  });

  it('GET /api/members runs CTE payment batching and GET/PATCH/DELETE /api/members/[id] cascade cleanly', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);

    const now = Date.now();
    await batchAsync(env.db, [
      {
        sql: 'INSERT INTO fee_plans (id, name, duration, monthly_fee, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?)',
        params: ['plan_1', 'Std 1M', 1, 1000, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO members (id, member_id, name, phone, admission_date, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['m1', 'GM1', 'Vikram Verma', '9001112222', now, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO subscriptions (id, member_id, fee_plan_id, start_date, end_date, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['s1', 'm1', 'plan_1', now, now + 86400000, 'active', seeded.ownerId],
      },
      {
        sql: 'INSERT INTO payments (id, member_id, subscription_id, amount, amount_due, balance, payment_type, payment_mode, payment_date, status, recorded_by, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        params: ['p_adm', 'm1', 's1', 500, 500, 0, 'admission', 'cash', now - 10000, 'completed', seeded.ownerId, 1],
      },
      {
        sql: 'INSERT INTO payments (id, member_id, subscription_id, amount, amount_due, balance, payment_type, payment_mode, payment_date, status, recorded_by, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        params: ['p_old', 'm1', 's1', 1000, 1000, 0, 'membership', 'cash', now - 5000, 'completed', seeded.ownerId, 1],
      },
      {
        sql: 'INSERT INTO payments (id, member_id, subscription_id, amount, amount_due, balance, payment_type, payment_mode, payment_date, status, recorded_by, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        params: ['p_part', 'm1', 's1', 600, 1000, 400, 'membership', 'upi', now - 1000, 'partial', seeded.ownerId, 1],
      },
    ]);

    // Compact mode keeps admission + partial/latest (excludes middle p_old)
    const listRes = await membersGET(makeNextRequest('/api/members?search=vikram&isActive=true', { token: seeded.ownerToken }));
    expect(listRes.status).toBe(200);
    const { members } = await listRes.json();
    expect(members).toHaveLength(1);
    expect(members[0].subscription.plan_name).toBe('Std 1M');
    expect(members[0].payments.map((p: any) => p.id)).toEqual(['p_part', 'p_adm']);

    // includeAllPayments=true returns all 3 payments
    const fullRes = await membersGET(
      makeNextRequest('/api/members?includeAllPayments=true', { token: seeded.ownerToken })
    );
    expect((await fullRes.json()).members[0].payments).toHaveLength(3);

    // GET /api/members/[id]
    const detailRes = await memberByIdGET(makeNextRequest('/api/members/m1', { token: seeded.ownerToken }), {
      params: Promise.resolve({ id: 'm1' }),
    });
    expect(detailRes.status).toBe(200);
    expect((await detailRes.json()).subscription.plan_name).toBe('Std 1M');

    // PATCH /api/members/[id]
    const patchRes = await memberByIdPATCH(
      makeNextRequest('/api/members/m1', {
        method: 'PATCH',
        token: seeded.ownerToken,
        body: { name: 'Vikram V.', bloodGroup: 'B+' },
      }),
      { params: Promise.resolve({ id: 'm1' }) }
    );
    expect(patchRes.status).toBe(200);

    // DELETE /api/members/[id] blocked for trainer, allowed for owner with FK cascade
    expect(
      (await memberByIdDELETE(makeNextRequest('/api/members/m1', { method: 'DELETE', token: seeded.trainerToken }), {
        params: Promise.resolve({ id: 'm1' }),
      })).status
    ).toBe(403);

    const delRes = await memberByIdDELETE(
      makeNextRequest('/api/members/m1', { method: 'DELETE', token: seeded.ownerToken }),
      { params: Promise.resolve({ id: 'm1' }) }
    );
    expect(delRes.status).toBe(200);
    expect(await getAsync(env.db, 'SELECT id FROM payments WHERE member_id = ?', ['m1'])).toBeUndefined();
    expect(await getAsync(env.db, 'SELECT id FROM subscriptions WHERE member_id = ?', ['m1'])).toBeUndefined();
  });
});
