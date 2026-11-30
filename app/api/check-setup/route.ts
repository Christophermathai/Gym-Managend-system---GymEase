import { NextResponse } from 'next/server';
import { getDatabase, getAsync, DatabaseNotConfiguredError } from '@/db';
import { loadDatabaseConfig } from '@/db/config';
import { classifyNeonError } from '@/db/connectionString';
import { ensureNeonSchema, isPgMissingSchemaError } from '@/db/drivers/neon';

export async function GET() {
    let config;
    try {
        config = await loadDatabaseConfig();
    } catch (error) {
        console.error('Error loading database configuration:', error);
        return NextResponse.json(
            {
                runtime: 'web',
                needsDatabaseSetup: true,
                isConfigured: false,
                isLockedByEnv: false,
                provider: null,
                needsSetup: false,
                configError: 'Failed to load database configuration. Please re-enter your connection settings.',
            },
            { status: 200 }
        );
    }

    if (!config.isConfigured || !config.provider) {
        return NextResponse.json({
            runtime: config.runtime,
            needsDatabaseSetup: true,
            isConfigured: false,
            isLockedByEnv: config.isLockedByEnv,
            provider: null,
            needsSetup: false,
            configError: null,
        });
    }

    try {
        const db = await getDatabase();
        let userCount = 0;

        if (config.provider === 'neon') {
            try {
                const result = await getAsync<{ count: number | string; has_latest_schema: boolean }>(
                    db,
                    `SELECT
                        (SELECT COUNT(*) FROM users) AS count,
                        (
                            to_regclass('public.idx_payments_member_date') IS NOT NULL
                            AND to_regclass('public.idx_reminder_logs_sent_date') IS NOT NULL
                            AND EXISTS (
                                SELECT 1
                                FROM information_schema.columns
                                WHERE table_schema = 'public'
                                  AND table_name = 'gym_settings'
                                  AND column_name = 'send_post_expiry_reminders'
                            )
                        ) AS has_latest_schema`
                );
                userCount = Number(result?.count ?? 0);
                if (!result?.has_latest_schema && config.connectionString) {
                    await ensureNeonSchema(config.connectionString, { force: true });
                }
            } catch (queryErr: any) {
                if (isPgMissingSchemaError(queryErr) && config.connectionString) {
                    // Fresh or outdated Neon database: apply schema DDL cleanly
                    await ensureNeonSchema(config.connectionString, { force: true });
                    userCount = 0;
                } else {
                    throw queryErr;
                }
            }
        } else {
            const result = await getAsync<{ count: number | string }>(
                db,
                'SELECT COUNT(*) as count FROM users'
            );
            userCount = Number(result?.count ?? 0);
        }

        return NextResponse.json({
            runtime: config.runtime,
            needsDatabaseSetup: false,
            isConfigured: true,
            isLockedByEnv: config.isLockedByEnv,
            provider: config.provider,
            needsSetup: userCount === 0,
            configError: null,
        });
    } catch (error) {
        if (error instanceof DatabaseNotConfiguredError) {
            return NextResponse.json({
                runtime: config.runtime,
                needsDatabaseSetup: true,
                isConfigured: false,
                isLockedByEnv: config.isLockedByEnv,
                provider: null,
                needsSetup: false,
                configError: null,
            });
        }

        console.error('Error checking setup status:', error);
        const classified = classifyNeonError(error);
        return NextResponse.json({
            runtime: config.runtime,
            needsDatabaseSetup: true,
            isConfigured: true,
            isLockedByEnv: config.isLockedByEnv,
            provider: config.provider,
            needsSetup: false,
            configError: classified.message,
        });
    }
}
