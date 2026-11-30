import { getDatabase, getAsync, batchAsync } from '@/db';
import { loadDatabaseConfig } from '@/db/config';
import { ensureNeonSchema } from '@/db/drivers/neon';
import { generateId } from '@/app/lib/utils';
import { hashPassword } from '@/app/lib/auth';

export async function POST(request: Request) {
    try {
        const body = await request.json();
        const { gymName, adminEmail, adminPassword, adminName, adminPhone, gymAddress, gymPhone, gymEmail } = body;

        const config = await loadDatabaseConfig();
        const db = await getDatabase();

        // Check if any users exist (create Neon schema automatically if initialized on an empty DB)
        let existingUsers: { count: number | string } | undefined;
        try {
            existingUsers = await getAsync<{ count: number | string }>(
                db,
                'SELECT COUNT(*) as count FROM users'
            );
        } catch (err: any) {
            if (err?.code === '42P01' && config.provider === 'neon' && config.connectionString) {
                await ensureNeonSchema(config.connectionString);
                existingUsers = { count: 0 };
            } else {
                throw err;
            }
        }

        if (Number(existingUsers?.count ?? 0) > 0) {
            return Response.json({ message: 'System already initialized' }, { status: 200 });
        }

        // Create default owner account
        const userId = generateId('user_');
        const email = adminEmail || 'admin@gymease.com';
        const password = adminPassword || 'admin123';
        const name = adminName || 'Admin';
        const phone = adminPhone || null;
        const hashedPassword = await hashPassword(password);
        const profileId = generateId('profile_');

        await batchAsync(db, [
            {
                sql: 'UPDATE gym_settings SET gym_name = ?, gym_address = ?, gym_phone = ?, gym_email = ? WHERE id = 1',
                params: [gymName || 'Gym Ease', gymAddress || null, gymPhone || null, gymEmail || null],
            },
            {
                sql: 'INSERT INTO users (id, email, password, created_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)',
                params: [userId, email, hashedPassword],
            },
            {
                sql: 'INSERT INTO user_profiles (id, user_id, role, name, phone, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)',
                params: [profileId, userId, 'owner', name, phone, 1],
            },
        ]);

        return Response.json({
            message: 'System initialized successfully',
            gymName: gymName || 'Gym Ease',
            adminEmail: email,
            adminPassword: password,
            note: 'Please change the password after first login'
        }, { status: 201 });
    } catch (error) {
        console.error('Error initializing system:', error);
        return Response.json({ error: 'Failed to initialize system' }, { status: 500 });
    }
}
