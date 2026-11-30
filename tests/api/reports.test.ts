import { describe, it, expect, afterEach } from 'vitest';
import { GET as reportsGET } from '@/app/api/reports/generate/route';
import { batchAsync } from '@/db';
import { createIsolatedSqliteTestEnv, makeNextRequest, seedOwnerAndTrainer } from '../helpers/testDb';

describe('API GET /api/reports/generate', () => {
  let cleanupEnv: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanupEnv) {
      await cleanupEnv();
      cleanupEnv = null;
    }
  });

  it('enforces owner role and generates members, payments, expenses, summary, and expiring reports accurately', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;

    await batchAsync(env.db, [
      {
        sql: 'INSERT INTO fee_plans (id, name, duration, monthly_fee, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?)',
        params: ['plan_r', 'Monthly', 1, 1500, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO members (id, member_id, name, phone, admission_date, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['m_r1', 'GM10', 'Report Member', '9555511111', now - dayMs, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO subscriptions (id, member_id, fee_plan_id, start_date, end_date, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['sub_r1', 'm_r1', 'plan_r', now - 27 * dayMs, now + 3 * dayMs, 'active', seeded.ownerId],
      },
      {
        sql: 'INSERT INTO payments (id, member_id, subscription_id, amount, amount_due, balance, payment_type, payment_mode, payment_date, status, recorded_by, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        params: ['pay_r1', 'm_r1', 'sub_r1', 1500, 1500, 0, 'membership', 'upi', now - 1000, 'completed', seeded.ownerId, 1],
      },
      {
        sql: 'INSERT INTO expenses (id, category, description, amount, expense_date, payment_mode, recorded_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['exp_r1', 'equipment', 'Dumbbells', 500, now - 1000, 'cash', seeded.ownerId],
      },
    ]);

    expect((await reportsGET(makeNextRequest('/api/reports/generate?type=summary'))).status).toBe(401);
    expect((await reportsGET(makeNextRequest('/api/reports/generate?type=summary', { token: seeded.trainerToken }))).status).toBe(403);
    expect((await reportsGET(makeNextRequest('/api/reports/generate', { token: seeded.ownerToken }))).status).toBe(400);
    expect((await reportsGET(makeNextRequest('/api/reports/generate?type=unknown', { token: seeded.ownerToken }))).status).toBe(400);

    const membersRep = await (
      await reportsGET(makeNextRequest('/api/reports/generate?type=members', { token: seeded.ownerToken }))
    ).json();
    expect(membersRep.summary).toMatchObject({ total: 1, active: 1, withActiveSubscription: 1 });

    const paymentsRep = await (
      await reportsGET(makeNextRequest(`/api/reports/generate?type=payments&from=${now - dayMs}&to=${now + dayMs}`, { token: seeded.ownerToken }))
    ).json();
    expect(paymentsRep.summary).toMatchObject({ totalRevenue: 1500, completedTransactions: 1 });

    const expensesRep = await (
      await reportsGET(makeNextRequest(`/api/reports/generate?type=expenses&from=${now - dayMs}&to=${now + dayMs}`, { token: seeded.ownerToken }))
    ).json();
    expect(expensesRep.summary).toMatchObject({ totalExpenses: 500, byCategory: { equipment: 500 } });

    const summaryRep = await (
      await reportsGET(makeNextRequest(`/api/reports/generate?type=summary&from=${now - dayMs}&to=${now + dayMs}`, { token: seeded.ownerToken }))
    ).json();
    expect(summaryRep.summary).toMatchObject({
      totalRevenue: 1500,
      totalExpenses: 500,
      netProfit: 1000,
      activeMembers: 1,
      revenueByType: { membership: 1500 },
      expensesByCategory: { equipment: 500 },
    });

    const expiringRep = await (
      await reportsGET(makeNextRequest('/api/reports/generate?type=expiring&days=7', { token: seeded.ownerToken }))
    ).json();
    expect(expiringRep.summary.expiringCount).toBe(1);
    expect(expiringRep.data[0].name).toBe('Report Member');
  });
});
