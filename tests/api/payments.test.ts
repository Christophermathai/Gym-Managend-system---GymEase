import { describe, it, expect, afterEach } from 'vitest';
import { GET as paymentsGET, POST as paymentsPOST, PUT as paymentsPUT, PATCH as paymentsPATCH } from '@/app/api/payments/route';
import { allAsync, batchAsync, getAsync } from '@/db';
import { createIsolatedSqliteTestEnv, makeNextRequest, seedOwnerAndTrainer } from '../helpers/testDb';

describe('API payments routes', () => {
  let cleanupEnv: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanupEnv) {
      await cleanupEnv();
      cleanupEnv = null;
    }
  });

  it('handles GET pagination, POST membership/partial/settlement/couple flows, PUT notes, and PATCH soft-delete/restore', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);
    const now = Date.now();

    await batchAsync(env.db, [
      {
        sql: 'INSERT INTO fee_plans (id, name, duration, monthly_fee, is_couple_package, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['plan_1m', 'Std 1M', 1, 1000, 0, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO fee_plans (id, name, duration, monthly_fee, is_couple_package, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['plan_cp', 'Couple 1M', 1, 1800, 1, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO members (id, member_id, name, phone, admission_date, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['m1', 'GM1', 'Member One', '9800000001', now, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO members (id, member_id, name, phone, admission_date, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['m2', 'GM2', 'Member Two', '9800000002', now, 1, seeded.ownerId],
      },
    ]);

    expect((await paymentsGET(makeNextRequest('/api/payments'))).status).toBe(401);
    expect(
      (await paymentsPOST(makeNextRequest('/api/payments', { method: 'POST', token: seeded.ownerToken, body: {} }))).status
    ).toBe(400);

    // 1. Partial payment with explicit startDate
    const partialRes = await paymentsPOST(
      makeNextRequest('/api/payments', {
        method: 'POST',
        token: seeded.ownerToken,
        body: {
          memberId: 'm1',
          feePlanId: 'plan_1m',
          amount: 600,
          amount_due: 1000,
          paymentType: 'membership',
          paymentMode: 'cash',
          paymentDate: now,
          startDate: now,
          notes: 'Initial partial',
        },
      })
    );
    expect(partialRes.status).toBe(201);
    expect((await partialRes.json()).balance).toBe(400);

    const partialPayment = await getAsync<any>(
      env.db,
      "SELECT * FROM payments WHERE member_id = 'm1' AND status = 'partial'"
    );
    expect(partialPayment?.balance).toBe(400);

    // 2. Settle remaining balance
    const settleRes = await paymentsPOST(
      makeNextRequest('/api/payments', {
        method: 'POST',
        token: seeded.ownerToken,
        body: {
          memberId: 'm1',
          amount: 400,
          amount_due: 400,
          paymentType: 'other',
          paymentMode: 'upi',
          paymentDate: now + 1000,
          settlePaymentId: partialPayment.id,
        },
      })
    );
    expect(settleRes.status).toBe(201);

    const settledOriginal = await getAsync<any>(
      env.db,
      'SELECT status, balance FROM payments WHERE id = ?',
      [partialPayment.id]
    );
    expect(settledOriginal).toEqual({ status: 'completed', balance: 0 });

    // 3. Couple payment splits across both members and creates 2 subscriptions
    const coupleRes = await paymentsPOST(
      makeNextRequest('/api/payments', {
        method: 'POST',
        token: seeded.ownerToken,
        body: {
          memberId: 'm1',
          coupleMemberId: 'm2',
          feePlanId: 'plan_cp',
          amount: 1800,
          amount_due: 1800,
          paymentType: 'membership',
          paymentMode: 'card',
          paymentDate: now + 2000,
        },
      })
    );
    expect(coupleRes.status).toBe(201);

    // 4. GET with pagination and memberId filter
    const pagedRes = await paymentsGET(makeNextRequest('/api/payments?limit=2&offset=0', { token: seeded.ownerToken }));
    expect((await pagedRes.json())).toHaveLength(2);

    const m2Payments = await (
      await paymentsGET(makeNextRequest('/api/payments?memberId=m2', { token: seeded.ownerToken }))
    ).json();
    expect(m2Payments).toHaveLength(1);
    expect(m2Payments[0].amount).toBe(900);

    // 5. PUT notes update
    const putRes = await paymentsPUT(
      makeNextRequest('/api/payments', {
        method: 'PUT',
        token: seeded.ownerToken,
        body: { id: partialPayment.id, notes: 'Updated receipt note' },
      })
    );
    expect(putRes.status).toBe(200);

    // 6. PATCH soft-delete cancels linked subscription, restore reactivates it
    const softDel = await paymentsPATCH(
      makeNextRequest('/api/payments', {
        method: 'PATCH',
        token: seeded.ownerToken,
        body: { id: partialPayment.id, is_active: false },
      })
    );
    expect(softDel.status).toBe(200);

    const cancelledSub = await getAsync<{ status: string }>(
      env.db,
      'SELECT status FROM subscriptions WHERE id = ?',
      [partialPayment.subscription_id]
    );
    expect(cancelledSub?.status).toBe('cancelled');

    const restore = await paymentsPATCH(
      makeNextRequest('/api/payments', {
        method: 'PATCH',
        token: seeded.ownerToken,
        body: { id: partialPayment.id, is_active: true },
      })
    );
    expect(restore.status).toBe(200);

    const restoredSub = await getAsync<{ status: string }>(
      env.db,
      'SELECT status FROM subscriptions WHERE id = ?',
      [partialPayment.subscription_id]
    );
    expect(restoredSub?.status).toBe('active');

    const activeM1Payments = await allAsync(env.db, "SELECT id FROM payments WHERE member_id = 'm1' AND is_active = 1");
    expect(activeM1Payments.length).toBeGreaterThanOrEqual(3);
  });
});
