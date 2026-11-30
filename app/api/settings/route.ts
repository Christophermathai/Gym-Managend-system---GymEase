import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, getAsync, runAsync } from '@/db';
import { loadDatabaseConfig } from '@/db/config';
import { ensureNeonSchema, isPgMissingSchemaError } from '@/db/drivers/neon';
import { getAuthContext } from '@/app/lib/api-utils';
import { invalidateMessagingApiKeyCache } from '@/app/lib/messageProxy';

interface GymSettingsRow {
    id: number;
    gym_name: string;
    gym_address: string | null;
    gym_phone: string | null;
    gym_email: string | null;
    whatsapp_message_template: string | null;
    whatsapp_mode: string | null;
    api_key: string | null;
    available_credits: number | null;
    show_transaction_id: number | null;
    auto_reminders_enabled: number | null;
    last_auto_reminder_date: string | null;
    last_reminder_summary: string | null;
    send_pre_expiry_reminders: number | null;
    send_post_expiry_reminders: number | null;
}

export async function GET(request: NextRequest) {
    try {
        const authCtx = await getAuthContext(request);
        if (!authCtx) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const db = await getDatabase();
        const settings = await getAsync(db, 'SELECT * FROM gym_settings WHERE id = 1', []);

        return NextResponse.json(settings || { gym_name: 'Gym Ease' });
    } catch (error) {
        console.error('Error fetching gym settings:', error);
        return NextResponse.json({ error: 'Failed to fetch settings' }, { status: 500 });
    }
}

export async function PUT(request: NextRequest) {
    try {
        const authCtx = await getAuthContext(request);
        if (!authCtx) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const body = await request.json();
        const {
            gym_name,
            gym_address,
            gym_phone,
            gym_email,
            whatsapp_message_template,
            whatsapp_mode,
            api_key,
            available_credits,
            show_transaction_id,
            auto_reminders_enabled,
            send_pre_expiry_reminders,
            send_post_expiry_reminders,
        } = body;

        const db = await getDatabase();
        const existing = (await getAsync(db, 'SELECT * FROM gym_settings WHERE id = 1', [])) as GymSettingsRow | undefined;

        // Check if any protected field is being modified
        const isUpdatingProtectedField =
            (gym_name !== undefined && gym_name !== existing?.gym_name) ||
            (gym_address !== undefined && gym_address !== existing?.gym_address) ||
            (gym_phone !== undefined && gym_phone !== existing?.gym_phone) ||
            (gym_email !== undefined && gym_email !== existing?.gym_email) ||
            (whatsapp_message_template !== undefined && whatsapp_message_template !== existing?.whatsapp_message_template) ||
            (whatsapp_mode !== undefined && whatsapp_mode !== existing?.whatsapp_mode) ||
            (api_key !== undefined && api_key !== existing?.api_key) ||
            (show_transaction_id !== undefined && show_transaction_id !== existing?.show_transaction_id) ||
            (auto_reminders_enabled !== undefined && Number(Boolean(auto_reminders_enabled)) !== (existing?.auto_reminders_enabled ?? 0)) ||
            (send_pre_expiry_reminders !== undefined && Number(Boolean(send_pre_expiry_reminders)) !== (existing?.send_pre_expiry_reminders ?? 1)) ||
            (send_post_expiry_reminders !== undefined && Number(Boolean(send_post_expiry_reminders)) !== (existing?.send_post_expiry_reminders ?? 1));

        // Only owners may modify protected configuration fields. Trainers may only update available_credits.
        if (authCtx.role !== 'owner' && isUpdatingProtectedField) {
            return NextResponse.json({ error: 'Forbidden: Owner role required' }, { status: 403 });
        }

        // Merge incoming fields with existing values to safely support partial updates
        const mergedGymName = (gym_name !== undefined ? gym_name : existing?.gym_name) || 'Gym Ease';
        const mergedGymAddress = gym_address !== undefined ? gym_address : (existing?.gym_address ?? null);
        const mergedGymPhone = gym_phone !== undefined ? gym_phone : (existing?.gym_phone ?? null);
        const mergedGymEmail = gym_email !== undefined ? gym_email : (existing?.gym_email ?? null);
        const mergedTemplate = whatsapp_message_template !== undefined ? whatsapp_message_template : (existing?.whatsapp_message_template ?? null);
        const mergedMode = whatsapp_mode !== undefined ? whatsapp_mode : (existing?.whatsapp_mode ?? 'manual');
        const mergedApiKey = api_key !== undefined ? api_key : (existing?.api_key ?? null);
        const mergedCredits = available_credits !== undefined ? available_credits : (existing?.available_credits ?? 0);
        const mergedShowTxId = show_transaction_id !== undefined ? show_transaction_id : (existing?.show_transaction_id ?? 1);
        const mergedAutoReminders =
            auto_reminders_enabled !== undefined
                ? (auto_reminders_enabled ? 1 : 0)
                : (existing?.auto_reminders_enabled ?? 0);
        const mergedPreExpiry =
            send_pre_expiry_reminders !== undefined
                ? (send_pre_expiry_reminders ? 1 : 0)
                : (existing?.send_pre_expiry_reminders ?? 1);
        const mergedPostExpiry =
            send_post_expiry_reminders !== undefined
                ? (send_post_expiry_reminders ? 1 : 0)
                : (existing?.send_post_expiry_reminders ?? 1);

        const updateSql =
            'UPDATE gym_settings SET gym_name = ?, gym_address = ?, gym_phone = ?, gym_email = ?, whatsapp_message_template = ?, whatsapp_mode = ?, api_key = ?, available_credits = ?, show_transaction_id = ?, auto_reminders_enabled = ?, send_pre_expiry_reminders = ?, send_post_expiry_reminders = ? WHERE id = 1';
        const updateParams = [
            mergedGymName,
            mergedGymAddress,
            mergedGymPhone,
            mergedGymEmail,
            mergedTemplate,
            mergedMode,
            mergedApiKey,
            mergedCredits,
            mergedShowTxId,
            mergedAutoReminders,
            mergedPreExpiry,
            mergedPostExpiry,
        ];

        try {
            await runAsync(db, updateSql, updateParams);
        } catch (err) {
            if (db.provider === 'neon' && isPgMissingSchemaError(err)) {
                const cfg = await loadDatabaseConfig();
                if (cfg.provider === 'neon' && cfg.connectionString) {
                    await ensureNeonSchema(cfg.connectionString, { force: true });
                    await runAsync(db, updateSql, updateParams);
                } else {
                    throw err;
                }
            } else {
                throw err;
            }
        }

        invalidateMessagingApiKeyCache();

        return NextResponse.json({ message: 'Settings updated successfully' });
    } catch (error) {
        console.error('Error updating gym settings:', error);
        return NextResponse.json({ error: 'Failed to update settings' }, { status: 500 });
    }
}
