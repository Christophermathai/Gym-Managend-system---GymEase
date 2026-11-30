import { describe, it, expect, afterEach } from 'vitest';
import { POST as bulkImportPOST } from '@/app/api/members/bulk-import/route';
import { allAsync, batchAsync } from '@/db';
import { createIsolatedSqliteTestEnv, makeNextRequest, seedOwnerAndTrainer } from '../helpers/testDb';

describe('API POST /api/members/bulk-import', () => {
  let cleanupEnv: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanupEnv) {
      await cleanupEnv();
      cleanupEnv = null;
    }
  });

  it('validates duplicates/missing fields, creates single subscriptions, and splits couple packages', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);
    const now = Date.now();

    await batchAsync(env.db, [
      {
        sql: 'INSERT INTO fee_plans (id, name, duration, monthly_fee, is_couple_package, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['plan_single', 'Single 1M', 1, 1500, 0, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO fee_plans (id, name, duration, monthly_fee, is_couple_package, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['plan_couple', 'Couple 1M', 1, 2500, 1, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO members (id, member_id, name, phone, admission_date, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['mem_existing', 'GM0', 'Existing', '9990000000', now, 1, seeded.ownerId],
      },
    ]);

    expect((await bulkImportPOST(makeNextRequest('/api/members/bulk-import', { method: 'POST', body: {} }))).status).toBe(401);
    expect(
      (await bulkImportPOST(
        makeNextRequest('/api/members/bulk-import', {
          method: 'POST',
          token: seeded.ownerToken,
          body: { members: [] },
        })
      )).status
    ).toBe(400);

    // 1. Single plan import with missing phone, existing phone, and intra-batch duplicate
    const singleRes = await bulkImportPOST(
      makeNextRequest('/api/members/bulk-import', {
        method: 'POST',
        token: seeded.ownerToken,
        body: {
          feePlanId: 'plan_single',
          members: [
            { name: 'Valid One', phone: '9111000001', paymentDate: now },
            { name: 'No Phone' },
            { name: 'Existing Dup', phone: '9990000000', paymentDate: now },
            { name: 'Batch Dup', phone: '9111000001', paymentDate: now },
          ],
        },
      })
    );
    expect(singleRes.status).toBe(200);
    const singleJson = await singleRes.json();
    expect(singleJson).toMatchObject({
      success: 1,
      failed: 3,
      subscriptionsCreated: 1,
    });

    // 2. Couple package import splits subscription amount 50/50 across both partner records
    const coupleRes = await bulkImportPOST(
      makeNextRequest('/api/members/bulk-import', {
        method: 'POST',
        token: seeded.ownerToken,
        body: {
          feePlanId: 'plan_couple',
          members: [
            { name: 'Partner A', phone: '9222000001', partnerPhone: '9222000002', paymentDate: now },
            { name: 'Partner B', phone: '9222000002', partnerPhone: '9222000001', paymentDate: now },
          ],
        },
      })
    );
    expect(coupleRes.status).toBe(200);
    const coupleJson = await coupleRes.json();
    expect(coupleJson).toMatchObject({
      success: 2,
      failed: 0,
      subscriptionsCreated: 2,
    });

    const couplePayments = await allAsync<{ amount: number }>(
      env.db,
      'SELECT amount FROM payments WHERE amount = 1250'
    );
    expect(couplePayments).toHaveLength(2);
  });
});
