import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, getAsync, runAsync } from '@/db';
import { getAuthContext } from '@/app/lib/api-utils';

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
        const { gym_name, gym_address, gym_phone, gym_email, whatsapp_message_template, whatsapp_mode, api_key, available_credits, show_transaction_id } = body;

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
            (show_transaction_id !== undefined && show_transaction_id !== existing?.show_transaction_id);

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

        await runAsync(
            db,
            'UPDATE gym_settings SET gym_name = ?, gym_address = ?, gym_phone = ?, gym_email = ?, whatsapp_message_template = ?, whatsapp_mode = ?, api_key = ?, available_credits = ?, show_transaction_id = ? WHERE id = 1',
            [mergedGymName, mergedGymAddress, mergedGymPhone, mergedGymEmail, mergedTemplate, mergedMode, mergedApiKey, mergedCredits, mergedShowTxId]
        );

        return NextResponse.json({ message: 'Settings updated successfully' });
    } catch (error) {
        console.error('Error updating gym settings:', error);
        return NextResponse.json({ error: 'Failed to update settings' }, { status: 500 });
    }
}
