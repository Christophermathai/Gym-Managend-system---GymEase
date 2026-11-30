import { describe, it, expect, afterEach } from 'vitest';
import { GET as ownerDashboardGET } from '@/app/api/dashboard/owner/route';
import { GET as trainerDashboardGET } from '@/app/api/dashboard/trainer/route';
import { batchAsync } from '@/db';
import { createIsolatedSqliteTestEnv, makeNextRequest, seedOwnerAndTrainer } from '../helpers/testDb';

describe('API dashboard routes (owner & trainer)', () => {
  let cleanupEnv: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanupEnv) {
      await cleanupEnv();
      cleanupEnv = null;
    }
  });

  it('computes accurate owner & trainer dashboard KPIs and enforces role access control', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);

    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;

    await batchAsync(env.db, [
      {
        sql: 'INSERT INTO fee_plans (id, name, duration, monthly_fee, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?)',
        params: ['plan_d', 'Monthly', 1, 1000, 1, seeded.ownerId],
      },
      // Member 1: paid, expiring in 3 days
      {
        sql: 'INSERT INTO members (id, member_id, name, phone, admission_date, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['m_paid', 'GM1', 'Paid Member', '9000000011', now, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO subscriptions (id, member_id, fee_plan_id, start_date, end_date, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['s_paid', 'm_paid', 'plan_d', now - 25 * dayMs, now + 3 * dayMs, 'active', seeded.ownerId],
      },
      {
        sql: 'INSERT INTO payments (id, member_id, subscription_id, amount, amount_due, balance, payment_type, payment_mode, payment_date, status, recorded_by, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        params: ['pay_paid', 'm_paid', 's_paid', 1000, 1000, 0, 'membership', 'upi', now, 'completed', seeded.ownerId, 1],
      },
      // Member 2: active sub + partial balance 400
      {
        sql: 'INSERT INTO members (id, member_id, name, phone, admission_date, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['m_part', 'GM2', 'Partial Member', '9000000012', now, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO subscriptions (id, member_id, fee_plan_id, start_date, end_date, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['s_part', 'm_part', 'plan_d', now - 5 * dayMs, now + 20 * dayMs, 'active', seeded.ownerId],
      },
      {
        sql: 'INSERT INTO payments (id, member_id, subscription_id, amount, amount_due, balance, payment_type, payment_mode, payment_date, status, recorded_by, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        params: ['pay_part', 'm_part', 's_part', 600, 1000, 400, 'membership', 'cash', now, 'partial', seeded.ownerId, 1],
      },
      // Member 3: expired subscription
      {
        sql: 'INSERT INTO members (id, member_id, name, phone, admission_date, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['m_exp', 'GM3', 'Expired Member', '9000000013', now - 40 * dayMs, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO subscriptions (id, member_id, fee_plan_id, start_date, end_date, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['s_exp', 'm_exp', 'plan_d', now - 40 * dayMs, now - 5 * dayMs, 'active', seeded.ownerId],
      },
      {
        sql: 'INSERT INTO expenses (id, category, description, amount, expense_date, payment_mode, recorded_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['exp_d1', 'utilities', 'Power', 250, now, 'cash', seeded.ownerId],
      },
      {
        sql: 'INSERT INTO leads (id, name, phone, source, interest_level, status, assigned_to, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        params: ['lead_t1', 'Lead One', '9000000099', 'walk_in', 'hot', 'new', seeded.trainerId, seeded.trainerId],
      },
    ]);

    // Role checks
    expect((await ownerDashboardGET(makeNextRequest('/api/dashboard/owner', { token: seeded.trainerToken }))).status).toBe(403);
    expect((await trainerDashboardGET(makeNextRequest('/api/dashboard/trainer', { token: seeded.ownerToken }))).status).toBe(403);

    // Owner dashboard
    const ownerRes = await ownerDashboardGET(makeNextRequest('/api/dashboard/owner', { token: seeded.ownerToken }));
    expect(ownerRes.status).toBe(200);
    const ownerJson = await ownerRes.json();
    expect(ownerJson.overview).toMatchObject({
      totalActiveMembers: 3,
      todayRevenue: 1000,
      monthRevenue: 1000,
      yearRevenue: 1000,
      monthExpenses: 250,
      yearExpenses: 250,
      netProfitMonth: 750,
      netProfitYear: 750,
      pendingPaymentsAmount: 400,
      pendingPaymentsCount: 1,
      paidMembersCount: 1,
      partialMembersCount: 1,
      newAdmissionsMonth: 2,
      expiringMemberships: 1,
    });
    expect(ownerJson.recentPayments).toHaveLength(1);
    expect(ownerJson.expiringMembers).toHaveLength(1);
    expect(ownerJson.expiredMembersWithUnpaid).toHaveLength(1);
    expect(ownerJson.expiredMembersWithUnpaid[0].id).toBe('m_exp');

    // Trainer dashboard
    const trainerRes = await trainerDashboardGET(makeNextRequest('/api/dashboard/trainer', { token: seeded.trainerToken }));
    expect(trainerRes.status).toBe(200);
    const trainerJson = await trainerRes.json();
    expect(trainerJson.overview).toMatchObject({
      totalActiveMembers: 3,
      pendingPaymentsCount: 2, // m_part (partial balance) + m_exp (no active current subscription)
      paidMembersCount: 1,
      partialMembersCount: 1,
      newAdmissionsMonth: 2,
      expiringMemberships: 1,
    });
    expect(trainerJson.pendingMembers.map((m: any) => m.id).sort()).toEqual(['m_exp', 'm_part']);
    expect(trainerJson.recentLeads).toHaveLength(1);
  });
});
