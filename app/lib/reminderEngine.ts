import { batchAsync, getDatabase, type BatchStatement } from '@/db';
import { loadDatabaseConfig } from '@/db/config';
import { ensureNeonSchema, isPgMissingSchemaError } from '@/db/drivers/neon';
import { generateId } from './utils';
import { getMessageBackendBaseUrl, invalidateMessagingApiKeyCache } from './messageProxy';

export type ReminderTemplateType = 'expiring' | 'overdue' | 'winback';

export const TEMPLATE_NAMES: Record<ReminderTemplateType, string> = {
  expiring: 'fee_expiring_reminder',
  overdue: 'fee_overdue_reminder',
  winback: 'gym_winback_motivation',
};

export interface MilestoneClassification {
  stageKey: string;
  templateType: ReminderTemplateType;
  templateName: string;
  label: string;
  priority: number;
}

export interface EligibleReminder {
  memberId: string;
  subscriptionId: string | null;
  name: string;
  phone: string;
  referenceDate: number;
  formattedDate: string;
  daysUntilExpiry: number;
  stageKey: string;
  templateType: ReminderTemplateType;
  templateName: string;
  label: string;
  priority: number;
  reason: string;
}

export interface TemplateBatch {
  templateType: ReminderTemplateType;
  templateName: string;
  recipients: Array<{
    memberId: string;
    name: string;
    phone: string;
    date: string;
    stageKey: string;
  }>;
}

export interface SkippedReminder {
  memberId: string;
  name: string;
  phone: string;
  templateType: ReminderTemplateType;
  label: string;
  reason: 'insufficient_credits' | 'send_failed';
}

export interface ReminderBatchResult {
  trigger: 'manual' | 'cron' | 'electron';
  dryRun: boolean;
  ran: boolean;
  skipReason?: 'auto_disabled' | 'manual_mode' | 'missing_api_key' | 'already_ran_today';
  runDate: string;
  gymName: string;
  availableCredits: number;
  remainingCredits: number;
  totalEligible: number;
  sentCount: number;
  skippedCount: number;
  failedCount: number;
  creditsExhausted: boolean;
  usedFallbackSingleSend?: boolean;
  byTemplate: Record<ReminderTemplateType, number>;
  eligible: EligibleReminder[];
  skipped: SkippedReminder[];
  batches: TemplateBatch[];
  error?: string;
}

interface GymSettingsBatchRow {
  gym_name?: string | null;
  whatsapp_mode?: string | null;
  api_key?: string | null;
  available_credits?: number | null;
  auto_reminders_enabled?: number | null;
  last_auto_reminder_date?: string | null;
  send_pre_expiry_reminders?: number | null;
  send_post_expiry_reminders?: number | null;
}

interface MemberCandidateRow {
  id: string;
  name: string;
  phone: string;
  admission_date?: number | null;
  sub_id?: string | null;
  sub_end_date?: number | null;
  sub_status?: string | null;
  last_payment_date?: number | null;
}

interface ReminderLogRow {
  member_id: string;
  subscription_id: string | null;
  stage_key: string;
}

const DAY_MS = 86_400_000;
const FALLBACK_CONCURRENCY = 5;
const MAX_FALLBACK_PER_INVOCATION = 25;
const DEFAULT_REMINDER_TZ_OFFSET_MINUTES = 330; // IST (+05:30)

export function getReminderTzOffsetMs(): number {
  const raw = process.env.REMINDER_TZ_OFFSET_MINUTES;
  if (raw !== undefined && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      return parsed * 60_000;
    }
  }
  return DEFAULT_REMINDER_TZ_OFFSET_MINUTES * 60_000;
}

export function toUtcDayIndex(timestampMs: number): number {
  return Math.floor(timestampMs / DAY_MS);
}

export function formatUtcDateString(timestampMs: number): string {
  return new Date(timestampMs).toISOString().split('T')[0];
}

export function toReminderDayIndex(timestampMs: number): number {
  return Math.floor((timestampMs + getReminderTzOffsetMs()) / DAY_MS);
}

export function formatReminderDateString(timestampMs: number): string {
  return new Date(timestampMs + getReminderTzOffsetMs()).toISOString().split('T')[0];
}

export function formatDisplayDate(timestampMs: number): string {
  return new Date(timestampMs).toLocaleDateString('en-IN');
}

/**
 * Maps days relative to subscription expiry into sparse non-spam milestones:
 * - Pre-expiry: Day -7, -3, 0 (`expiring` -> fee_expiring_reminder)
 * - Overdue Week 1: alternate days +2/+3, +4/+5, +6/+7 (`overdue` -> fee_overdue_reminder)
 * - Overdue Weeks 2-4: weekly +14..+16, +21..+23, +28..+30 (`overdue`)
 * - Win-Back Months 2-4: monthly +60..+63, +90..+93, +120..+123 (`winback` -> gym_winback_motivation)
 * - Stops completely after Day +123
 */
export function classifyReminderMilestone(daysUntilExpiry: number): MilestoneClassification | null {
  if (daysUntilExpiry === 0) {
    return {
      stageKey: 'pre_0',
      templateType: 'expiring',
      templateName: TEMPLATE_NAMES.expiring,
      label: 'Expires Today',
      priority: 0,
    };
  }
  if (daysUntilExpiry === 3) {
    return {
      stageKey: 'pre_3',
      templateType: 'expiring',
      templateName: TEMPLATE_NAMES.expiring,
      label: 'Expires in 3 Days',
      priority: 1,
    };
  }
  if (daysUntilExpiry === 7) {
    return {
      stageKey: 'pre_7',
      templateType: 'expiring',
      templateName: TEMPLATE_NAMES.expiring,
      label: 'Expires in 7 Days',
      priority: 2,
    };
  }

  // Positive days overdue (daysUntilExpiry < 0)
  const daysOverdue = -daysUntilExpiry;
  if (daysOverdue === 2 || daysOverdue === 3) {
    return {
      stageKey: 'overdue_2',
      templateType: 'overdue',
      templateName: TEMPLATE_NAMES.overdue,
      label: `${daysOverdue}d Overdue`,
      priority: 3,
    };
  }
  if (daysOverdue === 4 || daysOverdue === 5) {
    return {
      stageKey: 'overdue_4',
      templateType: 'overdue',
      templateName: TEMPLATE_NAMES.overdue,
      label: `${daysOverdue}d Overdue`,
      priority: 4,
    };
  }
  if (daysOverdue === 6 || daysOverdue === 7) {
    return {
      stageKey: 'overdue_6',
      templateType: 'overdue',
      templateName: TEMPLATE_NAMES.overdue,
      label: `${daysOverdue}d Overdue`,
      priority: 5,
    };
  }
  if (daysOverdue >= 14 && daysOverdue <= 16) {
    return {
      stageKey: 'overdue_14',
      templateType: 'overdue',
      templateName: TEMPLATE_NAMES.overdue,
      label: 'Week 2 Overdue',
      priority: 6,
    };
  }
  if (daysOverdue >= 21 && daysOverdue <= 23) {
    return {
      stageKey: 'overdue_21',
      templateType: 'overdue',
      templateName: TEMPLATE_NAMES.overdue,
      label: 'Week 3 Overdue',
      priority: 7,
    };
  }
  if (daysOverdue >= 28 && daysOverdue <= 30) {
    return {
      stageKey: 'overdue_28',
      templateType: 'overdue',
      templateName: TEMPLATE_NAMES.overdue,
      label: 'Week 4 Overdue',
      priority: 8,
    };
  }
  if (daysOverdue >= 60 && daysOverdue <= 63) {
    return {
      stageKey: 'winback_60',
      templateType: 'winback',
      templateName: TEMPLATE_NAMES.winback,
      label: 'Month 2 Win-Back',
      priority: 9,
    };
  }
  if (daysOverdue >= 90 && daysOverdue <= 93) {
    return {
      stageKey: 'winback_90',
      templateType: 'winback',
      templateName: TEMPLATE_NAMES.winback,
      label: 'Month 3 Win-Back',
      priority: 10,
    };
  }
  if (daysOverdue >= 120 && daysOverdue <= 123) {
    return {
      stageKey: 'winback_120',
      templateType: 'winback',
      templateName: TEMPLATE_NAMES.winback,
      label: 'Month 4 Win-Back',
      priority: 11,
    };
  }

  return null;
}

function makeEmptyResult(
  trigger: 'manual' | 'cron' | 'electron',
  dryRun: boolean,
  runDate: string,
  gymName: string,
  availableCredits: number,
  overrides: Partial<ReminderBatchResult> = {}
): ReminderBatchResult {
  return {
    trigger,
    dryRun,
    ran: false,
    runDate,
    gymName,
    availableCredits,
    remainingCredits: availableCredits,
    totalEligible: 0,
    sentCount: 0,
    skippedCount: 0,
    failedCount: 0,
    creditsExhausted: false,
    byTemplate: { expiring: 0, overdue: 0, winback: 0 },
    eligible: [],
    skipped: [],
    batches: [],
    ...overrides,
  };
}

function buildTemplateBatches(recipients: EligibleReminder[]): TemplateBatch[] {
  const order: ReminderTemplateType[] = ['expiring', 'overdue', 'winback'];
  const grouped = new Map<ReminderTemplateType, TemplateBatch['recipients']>();

  for (const item of recipients) {
    const list = grouped.get(item.templateType) ?? [];
    list.push({
      memberId: item.memberId,
      name: item.name,
      phone: item.phone,
      date: item.formattedDate,
      stageKey: item.stageKey,
    });
    grouped.set(item.templateType, list);
  }

  const batches: TemplateBatch[] = [];
  for (const type of order) {
    const list = grouped.get(type);
    if (list && list.length > 0) {
      batches.push({
        templateType: type,
        templateName: TEMPLATE_NAMES[type],
        recipients: list,
      });
    }
  }
  return batches;
}

async function dispatchBatchToBackend(options: {
  baseUrl: string;
  apiKey: string;
  gymName: string;
  toSend: EligibleReminder[];
  batches: TemplateBatch[];
}): Promise<{
  sentIds: Set<string>;
  failedIds: Set<string>;
  upstreamRemainingCredits?: number;
  usedFallbackSingleSend: boolean;
  errorMessage?: string;
}> {
  const { baseUrl, apiKey, gymName, toSend, batches } = options;
  const timeoutSignal =
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(20_000)
      : undefined;

  const bulkUrl = `${baseUrl}/api/messages/send-bulk`;
  try {
    const res = await fetch(bulkUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ gymName, batches }),
      cache: 'no-store',
      ...(timeoutSignal ? { signal: timeoutSignal } : {}),
    });

    if (res.status !== 404) {
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        sentMemberIds?: unknown;
        failedMemberIds?: unknown;
        remainingCredits?: unknown;
        error?: string;
        message?: string;
      };

      if (res.ok && data.success !== false) {
        const sentIds = Array.isArray(data.sentMemberIds)
          ? new Set(data.sentMemberIds.filter((id): id is string => typeof id === 'string'))
          : new Set(toSend.map((r) => r.memberId));
        const failedIds = Array.isArray(data.failedMemberIds)
          ? new Set(data.failedMemberIds.filter((id): id is string => typeof id === 'string'))
          : new Set<string>();
        const upstreamRemainingCredits =
          typeof data.remainingCredits === 'number' ? data.remainingCredits : undefined;
        return { sentIds, failedIds, upstreamRemainingCredits, usedFallbackSingleSend: false };
      }

      if (res.status === 402) {
        return {
          sentIds: new Set<string>(),
          failedIds: new Set(toSend.map((r) => r.memberId)),
          upstreamRemainingCredits: 0,
          usedFallbackSingleSend: false,
          errorMessage: data.message || data.error || 'Insufficient credits on messaging backend',
        };
      }

      return {
        sentIds: new Set<string>(),
        failedIds: new Set(toSend.map((r) => r.memberId)),
        usedFallbackSingleSend: false,
        errorMessage: data.message || data.error || `Messaging backend returned HTTP ${res.status}`,
      };
    }
  } catch (err) {
    return {
      sentIds: new Set<string>(),
      failedIds: new Set(toSend.map((r) => r.memberId)),
      usedFallbackSingleSend: false,
      errorMessage: err instanceof Error ? err.message : 'Unable to reach messaging backend',
    };
  }

  // Fallback: /api/messages/send-bulk returned 404 (legacy single-send backend)
  const sentIds = new Set<string>();
  const failedIds = new Set<string>();
  let upstreamRemainingCredits: number | undefined;
  let stopDueToCredits = false;
  let lastError: string | undefined;

  const fallbackSlice = toSend.slice(0, MAX_FALLBACK_PER_INVOCATION);
  for (let i = 0; i < fallbackSlice.length; i += FALLBACK_CONCURRENCY) {
    if (stopDueToCredits) break;
    const chunk = fallbackSlice.slice(i, i + FALLBACK_CONCURRENCY);
    await Promise.all(
      chunk.map(async (item) => {
        try {
          const singleRes = await fetch(`${baseUrl}/api/messages/send`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              phone: item.phone,
              parameters: [item.name, gymName, item.formattedDate, item.formattedDate],
              templateType: item.templateType,
              templateName: item.templateName,
            }),
            cache: 'no-store',
          });
          const payload = (await singleRes.json().catch(() => ({}))) as {
            success?: boolean;
            remainingCredits?: unknown;
            code?: string;
            error?: string;
          };
          if (singleRes.ok && payload.success !== false) {
            sentIds.add(item.memberId);
            if (typeof payload.remainingCredits === 'number') {
              upstreamRemainingCredits = payload.remainingCredits;
            }
          } else {
            failedIds.add(item.memberId);
            if (singleRes.status === 402 || payload.code === 'INSUFFICIENT_CREDITS') {
              stopDueToCredits = true;
              upstreamRemainingCredits = 0;
            }
            if (payload.error) lastError = payload.error;
          }
        } catch (err) {
          failedIds.add(item.memberId);
          lastError = err instanceof Error ? err.message : 'Network error';
        }
      })
    );
  }

  // Anything past MAX_FALLBACK_PER_INVOCATION remains unsent (not marked failed in logs)
  for (const item of toSend.slice(MAX_FALLBACK_PER_INVOCATION)) {
    failedIds.add(item.memberId);
  }

  return {
    sentIds,
    failedIds,
    upstreamRemainingCredits,
    usedFallbackSingleSend: true,
    errorMessage: lastError,
  };
}

export async function runReminderBatch(options: {
  trigger: 'manual' | 'cron' | 'electron';
  memberIds?: string[];
  dryRun?: boolean;
  nowMs?: number;
}): Promise<ReminderBatchResult> {
  const nowMs = options.nowMs ?? Date.now();
  const dryRun = Boolean(options.dryRun);
  const runDate = formatReminderDateString(nowMs);
  const todayDayIdx = toReminderDayIndex(nowMs);

  const db = await getDatabase();
  const initialStatements: BatchStatement[] = [
    {
      sql: 'SELECT gym_name, whatsapp_mode, api_key, available_credits, auto_reminders_enabled, last_auto_reminder_date, send_pre_expiry_reminders, send_post_expiry_reminders FROM gym_settings WHERE id = 1',
      params: [],
    },
    {
      sql: `WITH latest_sub AS (
              SELECT id, member_id, end_date, status,
                     ROW_NUMBER() OVER (PARTITION BY member_id ORDER BY end_date DESC, created_at DESC) AS rn
              FROM subscriptions
            ),
            latest_pay AS (
              SELECT member_id, payment_date,
                     ROW_NUMBER() OVER (PARTITION BY member_id ORDER BY payment_date DESC, created_at DESC) AS rn
              FROM payments
              WHERE COALESCE(is_active, 1) = 1
            )
            SELECT m.id, m.name, m.phone, m.admission_date,
                   s.id AS sub_id, s.end_date AS sub_end_date, s.status AS sub_status,
                   p.payment_date AS last_payment_date
            FROM members m
            LEFT JOIN latest_sub s ON m.id = s.member_id AND s.rn = 1
            LEFT JOIN latest_pay p ON m.id = p.member_id AND p.rn = 1
            WHERE m.is_active = 1`,
      params: [],
    },
    {
      sql: 'SELECT member_id, subscription_id, stage_key FROM reminder_logs',
      params: [],
    },
  ];

  let batchResults;
  try {
    batchResults = await batchAsync(db, initialStatements);
  } catch (err) {
    if (db.provider === 'neon' && isPgMissingSchemaError(err)) {
      const cfg = await loadDatabaseConfig();
      if (cfg.provider === 'neon' && cfg.connectionString) {
        await ensureNeonSchema(cfg.connectionString, { force: true });
        batchResults = await batchAsync(db, initialStatements);
      } else {
        throw err;
      }
    } else {
      throw err;
    }
  }
  const [settingsRes, membersRes, logsRes] = batchResults;

  const settings = (settingsRes.rows[0] as GymSettingsBatchRow | undefined) || {};
  const gymName = (settings.gym_name || 'Gym Ease').trim() || 'Gym Ease';
  const whatsappMode = settings.whatsapp_mode || 'manual';
  const apiKey = (settings.api_key || '').trim();
  const availableCredits = Math.max(0, Number(settings.available_credits ?? 0));
  const sendPreExpiry = Number(settings.send_pre_expiry_reminders ?? 1) === 1;
  const sendPostExpiry = Number(settings.send_post_expiry_reminders ?? 1) === 1;
  const lastAutoDate = settings.last_auto_reminder_date || null;

  // Bulk reminder batches (both automated schedule and manual Bulk Remind UI) require Automated mode.
  if (whatsappMode !== 'automated') {
    return makeEmptyResult(options.trigger, dryRun, runDate, gymName, availableCredits, {
      skipReason: 'manual_mode',
    });
  }

  const isScheduled = options.trigger === 'cron' || options.trigger === 'electron';
  if (isScheduled) {
    if (!sendPreExpiry && !sendPostExpiry) {
      return makeEmptyResult(options.trigger, dryRun, runDate, gymName, availableCredits, {
        skipReason: 'auto_disabled',
      });
    }
    if (!apiKey) {
      return makeEmptyResult(options.trigger, dryRun, runDate, gymName, availableCredits, {
        skipReason: 'missing_api_key',
      });
    }
    if (lastAutoDate === runDate) {
      return makeEmptyResult(options.trigger, dryRun, runDate, gymName, availableCredits, {
        skipReason: 'already_ran_today',
      });
    }
  }

  const sentSet = new Set<string>();
  for (const row of logsRes.rows as ReminderLogRow[]) {
    sentSet.add(`${row.member_id}|${row.subscription_id || ''}|${row.stage_key}`);
  }

  const filterSet =
    Array.isArray(options.memberIds) && options.memberIds.length > 0
      ? new Set(options.memberIds)
      : null;

  const eligible: EligibleReminder[] = [];
  for (const m of membersRes.rows as MemberCandidateRow[]) {
    if (filterSet && !filterSet.has(m.id)) continue;
    if (!m.phone || !String(m.phone).trim()) continue;

    const referenceDate =
      typeof m.sub_end_date === 'number' && Number.isFinite(m.sub_end_date)
        ? m.sub_end_date
        : typeof m.last_payment_date === 'number' && Number.isFinite(m.last_payment_date)
          ? m.last_payment_date
          : typeof m.admission_date === 'number' && Number.isFinite(m.admission_date)
            ? m.admission_date
            : null;

    if (referenceDate === null) continue;

    const daysUntilExpiry = toReminderDayIndex(referenceDate) - todayDayIdx;
    const milestone = classifyReminderMilestone(daysUntilExpiry);
    if (!milestone) continue;

    if (milestone.templateType === 'expiring' && !sendPreExpiry) continue;
    if ((milestone.templateType === 'overdue' || milestone.templateType === 'winback') && !sendPostExpiry) {
      continue;
    }

    const dedupeKey = `${m.id}|${m.sub_id || ''}|${milestone.stageKey}`;
    if (sentSet.has(dedupeKey)) continue;

    const formattedDate = formatDisplayDate(referenceDate);
    eligible.push({
      memberId: m.id,
      subscriptionId: m.sub_id ?? null,
      name: m.name,
      phone: m.phone,
      referenceDate,
      formattedDate,
      daysUntilExpiry,
      stageKey: milestone.stageKey,
      templateType: milestone.templateType,
      templateName: milestone.templateName,
      label: milestone.label,
      priority: milestone.priority,
      reason: milestone.label,
    });
  }

  eligible.sort((a, b) => a.priority - b.priority || a.referenceDate - b.referenceDate);

  const byTemplate: Record<ReminderTemplateType, number> = { expiring: 0, overdue: 0, winback: 0 };
  for (const item of eligible) {
    byTemplate[item.templateType] += 1;
  }

  if (dryRun) {
    const previewSend = eligible.slice(0, availableCredits);
    const previewSkipped: SkippedReminder[] = eligible.slice(availableCredits).map((item) => ({
      memberId: item.memberId,
      name: item.name,
      phone: item.phone,
      templateType: item.templateType,
      label: item.label,
      reason: 'insufficient_credits',
    }));
    return {
      trigger: options.trigger,
      dryRun: true,
      ran: false,
      runDate,
      gymName,
      availableCredits,
      remainingCredits: Math.max(0, availableCredits - previewSend.length),
      totalEligible: eligible.length,
      sentCount: 0,
      skippedCount: previewSkipped.length,
      failedCount: 0,
      creditsExhausted: eligible.length > availableCredits,
      byTemplate,
      eligible,
      skipped: previewSkipped,
      batches: buildTemplateBatches(previewSend),
    };
  }

  if (eligible.length === 0) {
    if (isScheduled) {
      const summaryJson = JSON.stringify({
        runDate,
        sentCount: 0,
        skippedCount: 0,
        totalEligible: 0,
        creditsExhausted: false,
      });
      await batchAsync(db, [
        {
          sql: 'UPDATE gym_settings SET last_auto_reminder_date = ?, last_reminder_summary = ? WHERE id = 1',
          params: [runDate, summaryJson],
        },
      ]);
    }
    return makeEmptyResult(options.trigger, false, runDate, gymName, availableCredits, {
      ran: true,
      byTemplate,
    });
  }

  if (!apiKey) {
    return makeEmptyResult(options.trigger, false, runDate, gymName, availableCredits, {
      ran: false,
      skipReason: 'missing_api_key',
      totalEligible: eligible.length,
      byTemplate,
      eligible,
      error: 'WhatsApp API key is not configured.',
    });
  }

  const toSend = eligible.slice(0, availableCredits);
  const skippedDueToCredits: SkippedReminder[] = eligible.slice(availableCredits).map((item) => ({
    memberId: item.memberId,
    name: item.name,
    phone: item.phone,
    templateType: item.templateType,
    label: item.label,
    reason: 'insufficient_credits',
  }));

  const batches = buildTemplateBatches(toSend);

  if (toSend.length === 0) {
    const summaryJson = JSON.stringify({
      runDate,
      sentCount: 0,
      skippedCount: skippedDueToCredits.length,
      totalEligible: eligible.length,
      creditsExhausted: true,
    });
    const stmts: BatchStatement[] = [
      {
        sql: isScheduled
          ? 'UPDATE gym_settings SET last_auto_reminder_date = ?, last_reminder_summary = ? WHERE id = 1'
          : 'UPDATE gym_settings SET last_reminder_summary = ? WHERE id = 1',
        params: isScheduled ? [runDate, summaryJson] : [summaryJson],
      },
    ];
    await batchAsync(db, stmts);

    return {
      trigger: options.trigger,
      dryRun: false,
      ran: true,
      runDate,
      gymName,
      availableCredits,
      remainingCredits: 0,
      totalEligible: eligible.length,
      sentCount: 0,
      skippedCount: skippedDueToCredits.length,
      failedCount: 0,
      creditsExhausted: true,
      byTemplate,
      eligible,
      skipped: skippedDueToCredits,
      batches: [],
    };
  }

  const baseUrl = getMessageBackendBaseUrl();
  const dispatchResult = await dispatchBatchToBackend({
    baseUrl,
    apiKey,
    gymName,
    toSend,
    batches,
  });

  const sentItems = toSend.filter((item) => dispatchResult.sentIds.has(item.memberId));
  const failedItems: SkippedReminder[] = toSend
    .filter((item) => !dispatchResult.sentIds.has(item.memberId))
    .map((item) => ({
      memberId: item.memberId,
      name: item.name,
      phone: item.phone,
      templateType: item.templateType,
      label: item.label,
      reason: 'send_failed',
    }));

  const computedRemaining =
    dispatchResult.upstreamRemainingCredits !== undefined
      ? Math.max(0, dispatchResult.upstreamRemainingCredits)
      : Math.max(0, availableCredits - sentItems.length);

  const allSkipped = [...skippedDueToCredits, ...failedItems];
  const creditsExhausted =
    skippedDueToCredits.length > 0 || (computedRemaining === 0 && eligible.length > sentItems.length);

  const writeStmts: BatchStatement[] = sentItems.map((item) => ({
    sql: `INSERT INTO reminder_logs (id, member_id, subscription_id, stage_key, template_type, sent_date, sent_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
    params: [
      generateId('remlog_'),
      item.memberId,
      item.subscriptionId,
      item.stageKey,
      item.templateType,
      runDate,
      nowMs,
    ],
  }));

  const summaryJson = JSON.stringify({
    runDate,
    sentCount: sentItems.length,
    skippedCount: allSkipped.length,
    failedCount: failedItems.length,
    totalEligible: eligible.length,
    remainingCredits: computedRemaining,
    creditsExhausted,
  });

  // Only mark last_auto_reminder_date if the scheduled run either sent messages, skipped due to 0 credits, or completed cleanly
  if (isScheduled && (sentItems.length > 0 || !dispatchResult.errorMessage)) {
    writeStmts.push({
      sql: 'UPDATE gym_settings SET available_credits = ?, last_auto_reminder_date = ?, last_reminder_summary = ? WHERE id = 1',
      params: [computedRemaining, runDate, summaryJson],
    });
  } else {
    writeStmts.push({
      sql: 'UPDATE gym_settings SET available_credits = ?, last_reminder_summary = ? WHERE id = 1',
      params: [computedRemaining, summaryJson],
    });
  }

  await batchAsync(db, writeStmts);
  invalidateMessagingApiKeyCache();

  return {
    trigger: options.trigger,
    dryRun: false,
    ran: true,
    runDate,
    gymName,
    availableCredits,
    remainingCredits: computedRemaining,
    totalEligible: eligible.length,
    sentCount: sentItems.length,
    skippedCount: allSkipped.length,
    failedCount: failedItems.length,
    creditsExhausted,
    usedFallbackSingleSend: dispatchResult.usedFallbackSingleSend,
    byTemplate,
    eligible,
    skipped: allSkipped,
    batches,
    error: dispatchResult.errorMessage,
  };
}
