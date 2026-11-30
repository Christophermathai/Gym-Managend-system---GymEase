import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  classifyReminderMilestone,
  formatReminderDateString,
  runReminderBatch,
  TEMPLATE_NAMES,
  toReminderDayIndex,
} from '@/app/lib/reminderEngine';
import { allAsync, batchAsync, getAsync, runAsync } from '@/db';
import { createIsolatedSqliteTestEnv, seedOwnerAndTrainer } from '../helpers/testDb';

describe('app/lib/reminderEngine', () => {
  let cleanupEnv: (() => Promise<void>) | null = null;
  const origBackendUrl = process.env.NEXT_PUBLIC_MESSAGE_BACKEND_URL;

  afterEach(async () => {
    vi.unstubAllGlobals();
    if (origBackendUrl === undefined) delete process.env.NEXT_PUBLIC_MESSAGE_BACKEND_URL;
    else process.env.NEXT_PUBLIC_MESSAGE_BACKEND_URL = origBackendUrl;
    if (cleanupEnv) {
      await cleanupEnv();
      cleanupEnv = null;
    }
  });

  it('classifyReminderMilestone enforces exact sparse cadence across pre-expiry, overdue, winback, and stopped windows', () => {
    expect(classifyReminderMilestone(7)).toMatchObject({ stageKey: 'pre_7', templateType: 'expiring', templateName: TEMPLATE_NAMES.expiring });
    expect(classifyReminderMilestone(6)).toBeNull();
    expect(classifyReminderMilestone(5)).toBeNull();
    expect(classifyReminderMilestone(4)).toBeNull();
    expect(classifyReminderMilestone(3)).toMatchObject({ stageKey: 'pre_3', templateType: 'expiring' });
    expect(classifyReminderMilestone(2)).toBeNull();
    expect(classifyReminderMilestone(1)).toBeNull();
    expect(classifyReminderMilestone(0)).toMatchObject({ stageKey: 'pre_0', templateType: 'expiring' });

    // Week 1 alternate days
    expect(classifyReminderMilestone(-1)).toBeNull();
    expect(classifyReminderMilestone(-2)).toMatchObject({ stageKey: 'overdue_2', templateType: 'overdue' });
    expect(classifyReminderMilestone(-4)).toMatchObject({ stageKey: 'overdue_4', templateType: 'overdue' });
    expect(classifyReminderMilestone(-6)).toMatchObject({ stageKey: 'overdue_6', templateType: 'overdue' });

    // Weeks 2-4 weekly
    expect(classifyReminderMilestone(-10)).toBeNull();
    expect(classifyReminderMilestone(-14)).toMatchObject({ stageKey: 'overdue_14', templateType: 'overdue' });
    expect(classifyReminderMilestone(-21)).toMatchObject({ stageKey: 'overdue_21', templateType: 'overdue' });
    expect(classifyReminderMilestone(-28)).toMatchObject({ stageKey: 'overdue_28', templateType: 'overdue' });

    // Months 2-4 monthly Win-Back motivation template
    expect(classifyReminderMilestone(-45)).toBeNull();
    expect(classifyReminderMilestone(-60)).toMatchObject({
      stageKey: 'winback_60',
      templateType: 'winback',
      templateName: 'gym_winback_motivation',
    });
    expect(classifyReminderMilestone(-90)).toMatchObject({ stageKey: 'winback_90', templateType: 'winback' });
    expect(classifyReminderMilestone(-120)).toMatchObject({ stageKey: 'winback_120', templateType: 'winback' });

    // Stopped after 4 months
    expect(classifyReminderMilestone(-150)).toBeNull();
  });

  it('runs template-grouped bulk batches (expiring + overdue + winback), caps to credits, avoids duplicates on recharge, and falls back on 404', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);
    process.env.NEXT_PUBLIC_MESSAGE_BACKEND_URL = 'https://gymease-backend.vercel.app';

    const dayMs = 86_400_000;
    const nowMs = Date.UTC(2026, 10, 30, 6, 0, 0);

    await batchAsync(env.db, [
      {
        sql: 'INSERT OR REPLACE INTO gym_settings (id, gym_name, whatsapp_mode, api_key, available_credits, auto_reminders_enabled) VALUES (1, ?, ?, ?, ?, ?)',
        params: ['Iron Core', 'automated', 'live-key-123', 2, 1],
      },
      {
        sql: 'INSERT INTO fee_plans (id, name, duration, monthly_fee, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?)',
        params: ['fp1', 'Standard', 1, 1000, 1, seeded.ownerId],
      },
      // m1: expires today (priority 0 -> expiring)
      {
        sql: 'INSERT INTO members (id, member_id, name, phone, admission_date, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['m1', 'GM1', 'Expiring Member', '9000000001', nowMs - 30 * dayMs, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO subscriptions (id, member_id, fee_plan_id, start_date, end_date, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['sub1', 'm1', 'fp1', nowMs - 30 * dayMs, nowMs, 'active', seeded.ownerId],
      },
      // m2: overdue 2d (priority 3 -> overdue)
      {
        sql: 'INSERT INTO members (id, member_id, name, phone, admission_date, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['m2', 'GM2', 'Overdue Member', '9000000002', nowMs - 32 * dayMs, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO subscriptions (id, member_id, fee_plan_id, start_date, end_date, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['sub2', 'm2', 'fp1', nowMs - 32 * dayMs, nowMs - 2 * dayMs, 'expired', seeded.ownerId],
      },
      // m3: overdue 60d (priority 9 -> winback)
      {
        sql: 'INSERT INTO members (id, member_id, name, phone, admission_date, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['m3', 'GM3', 'Winback Member', '9000000003', nowMs - 90 * dayMs, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO subscriptions (id, member_id, fee_plan_id, start_date, end_date, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['sub3', 'm3', 'fp1', nowMs - 90 * dayMs, nowMs - 60 * dayMs, 'expired', seeded.ownerId],
      },
      // m4: overdue 90d (priority 10 -> winback)
      {
        sql: 'INSERT INTO members (id, member_id, name, phone, admission_date, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['m4', 'GM4', 'Winback Member 2', '9000000004', nowMs - 120 * dayMs, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO subscriptions (id, member_id, fee_plan_id, start_date, end_date, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['sub4', 'm4', 'fp1', nowMs - 120 * dayMs, nowMs - 90 * dayMs, 'expired', seeded.ownerId],
      },
      // m5: expired 5d? No, day -5 is overdue_4, let's insert quiet day +1 (should NOT be eligible)
      {
        sql: 'INSERT INTO members (id, member_id, name, phone, admission_date, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['m5', 'GM5', 'Quiet Day Member', '9000000005', nowMs - 29 * dayMs, 1, seeded.ownerId],
      },
      {
        sql: 'INSERT INTO subscriptions (id, member_id, fee_plan_id, start_date, end_date, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        params: ['sub5', 'm5', 'fp1', nowMs - 29 * dayMs, nowMs + dayMs, 'active', seeded.ownerId],
      },
    ]);

    // Dry run sees all 4 eligible members across all 3 templates, capped preview to 2 credits
    const preview = await runReminderBatch({ trigger: 'manual', dryRun: true, nowMs });
    expect(preview.totalEligible).toBe(4);
    expect(preview.byTemplate).toEqual({ expiring: 1, overdue: 1, winback: 2 });
    expect(preview.creditsExhausted).toBe(true);
    expect(preview.batches.map((b) => b.templateType)).toEqual(['expiring', 'overdue']);

    // Pre-expiry only vs Post-expiry only vs both disabled
    await runAsync(env.db, 'UPDATE gym_settings SET send_pre_expiry_reminders = 1, send_post_expiry_reminders = 0 WHERE id = 1');
    const preOnly = await runReminderBatch({ trigger: 'manual', dryRun: true, nowMs });
    expect(preOnly.byTemplate).toEqual({ expiring: 1, overdue: 0, winback: 0 });

    await runAsync(env.db, 'UPDATE gym_settings SET send_pre_expiry_reminders = 0, send_post_expiry_reminders = 1 WHERE id = 1');
    const postOnly = await runReminderBatch({ trigger: 'manual', dryRun: true, nowMs });
    expect(postOnly.byTemplate).toEqual({ expiring: 0, overdue: 1, winback: 2 });

    await runAsync(env.db, 'UPDATE gym_settings SET send_pre_expiry_reminders = 0, send_post_expiry_reminders = 0 WHERE id = 1');
    const bothOffCron = await runReminderBatch({ trigger: 'cron', nowMs });
    expect(bothOffCron.skipReason).toBe('auto_disabled');

    await runAsync(env.db, 'UPDATE gym_settings SET send_pre_expiry_reminders = 1, send_post_expiry_reminders = 1 WHERE id = 1');

    // Run 1 (cron): sends top 2 (m1 expiring + m2 overdue), skips m3 & m4 due to credits
    const bulkMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          success: true,
          sentMemberIds: ['m1', 'm2'],
          failedMemberIds: [],
          remainingCredits: 0,
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', bulkMock);

    const run1 = await runReminderBatch({ trigger: 'cron', nowMs });
    expect(run1.ran).toBe(true);
    expect(run1.sentCount).toBe(2);
    expect(run1.skippedCount).toBe(2);
    expect(run1.creditsExhausted).toBe(true);
    expect(run1.remainingCredits).toBe(0);
    expect(bulkMock).toHaveBeenCalledTimes(1);

    // Same-day cron short-circuits cleanly
    const sameDayCron = await runReminderBatch({ trigger: 'cron', nowMs });
    expect(sameDayCron.ran).toBe(false);
    expect(sameDayCron.skipReason).toBe('already_ran_today');

    // Simulate owner recharging credits to 10 and clicking Bulk Remind manually:
    // Only remaining m3 + m4 (both winback!) should be dispatched — zero duplicates for m1/m2!
    await runAsync(env.db, 'UPDATE gym_settings SET available_credits = 10 WHERE id = 1');

    // Exercise 404 fallback to single /api/messages/send
    const fallbackMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/messages/send-bulk')) {
        return new Response('Not Found', { status: 404 });
      }
      if (url.endsWith('/api/messages/send')) {
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fallbackMock);

    const run2 = await runReminderBatch({ trigger: 'manual', nowMs });
    expect(run2.usedFallbackSingleSend).toBe(true);
    expect(run2.totalEligible).toBe(2);
    expect(run2.byTemplate).toEqual({ expiring: 0, overdue: 0, winback: 2 });
    expect(run2.sentCount).toBe(2);
    expect(run2.remainingCredits).toBe(8);

    const logs = await allAsync<{ member_id: string; template_type: string }>(
      env.db,
      'SELECT member_id, template_type FROM reminder_logs ORDER BY sent_at ASC'
    );
    expect(logs).toHaveLength(4);
    expect(logs.map((l) => `${l.member_id}:${l.template_type}`).sort()).toEqual([
      'm1:expiring',
      'm2:overdue',
      'm3:winback',
      'm4:winback',
    ]);

    const settingsAfter = await getAsync<{ available_credits: number }>(
      env.db,
      'SELECT available_credits FROM gym_settings WHERE id = 1'
    );
    expect(settingsAfter?.available_credits).toBe(8);
  });

  it('aligns reminder day boundaries to IST (+05:30) cleanly across midnight IST', () => {
    const midnightIstUtc = Date.UTC(2026, 10, 30, 18, 30, 0); // 2026-12-01 00:00:00 IST
    expect(formatReminderDateString(midnightIstUtc)).toBe('2026-12-01');
    const prevMinuteUtc = Date.UTC(2026, 10, 30, 18, 29, 0); // 2026-11-30 23:59:00 IST
    expect(formatReminderDateString(prevMinuteUtc)).toBe('2026-11-30');
    expect(toReminderDayIndex(midnightIstUtc) - toReminderDayIndex(prevMinuteUtc)).toBe(1);
  });
});
