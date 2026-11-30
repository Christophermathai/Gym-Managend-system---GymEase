import { NextRequest, NextResponse } from 'next/server';
import { getAuthContext } from '@/app/lib/api-utils';
import { loadDatabaseConfig } from '@/db/config';

export async function GET(request: NextRequest) {
    try {
        const auth = await getAuthContext(request);
        if (!auth) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }
        if (auth.role !== 'owner') {
            return NextResponse.json({ error: 'Only owners can view database backups' }, { status: 403 });
        }

        const cfg = await loadDatabaseConfig();
        if (cfg.provider === 'neon') {
            return NextResponse.json({ managedBy: 'neon', backups: [] });
        }

        // Dynamic imports to avoid build-time execution
        const fs = await import('fs');
        const path = await import('path');
        const os = await import('os');

        const documentsPath = path.join(os.homedir(), 'Documents');
        const backupDir = path.join(documentsPath, 'GymEase_Backups');

        if (!fs.existsSync(backupDir)) {
            return NextResponse.json({ backups: [] });
        }

        const files = fs.readdirSync(backupDir)
            .filter((file: string) => file.endsWith('.db'))
            .map((file: string) => {
                const filePath = path.join(backupDir, file);
                const stats = fs.statSync(filePath);
                return {
                    name: file,
                    size: stats.size,
                    modified: stats.mtime.getTime()
                };
            })
            .sort((a: any, b: any) => b.modified - a.modified); // Most recent first

        return NextResponse.json({ backups: files });
    } catch (error) {
        console.error('Error listing backups:', error);
        return NextResponse.json({ error: 'Failed to list backups' }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    try {
        const auth = await getAuthContext(request);
        if (!auth) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        if (auth.role !== 'owner') {
            return NextResponse.json({ error: 'Only owners can restore database' }, { status: 403 });
        }

        const cfg = await loadDatabaseConfig();
        if (cfg.provider === 'neon') {
            return NextResponse.json(
                { error: 'Local file restore is only available when using Local SQLite. Neon manages backups and point-in-time recovery automatically.' },
                { status: 400 }
            );
        }

        const { filename } = await request.json();

        if (!filename) {
            return NextResponse.json({ error: 'Backup filename required' }, { status: 400 });
        }

        const { closeDatabase, getDatabasePath } = await import('@/db');

        const fs = await import('fs');
        const path = await import('path');
        const os = await import('os');

        // Prevent Path Traversal by extracting just the base filename
        const sanitizedFilename = path.basename(filename);

        const documentsPath = path.join(os.homedir(), 'Documents');
        const backupDir = path.join(documentsPath, 'GymEase_Backups');
        const targetBackupPath = path.join(backupDir, sanitizedFilename);

        // Verify backup file exists
        if (!fs.existsSync(targetBackupPath)) {
            return NextResponse.json({ error: 'Backup file not found' }, { status: 404 });
        }

        // Get current database path consistently with db/index.ts
        const currentDbPath = getDatabasePath();

        // Close and reset the singleton database connection before replacing the file
        await closeDatabase();

        // Create a backup of current database before restoring
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const preRestoreBackup = path.join(
            path.dirname(currentDbPath),
            `pre_restore_${timestamp}.db`
        );

        if (fs.existsSync(currentDbPath)) {
            fs.copyFileSync(currentDbPath, preRestoreBackup);
        }

        // Clean up any stale SQLite WAL/SHM sidecar files before replacing the main DB file
        for (const suffix of ['-wal', '-shm']) {
            const sidecarPath = `${currentDbPath}${suffix}`;
            if (fs.existsSync(sidecarPath)) {
                fs.unlinkSync(sidecarPath);
            }
        }

        // Restore the backup
        fs.copyFileSync(targetBackupPath, currentDbPath);

        return NextResponse.json({
            message: 'Database restored successfully. Please restart the application.',
            preRestoreBackup
        });
    } catch (error) {
        console.error('Error restoring backup:', error);
        return NextResponse.json({ error: 'Failed to restore backup' }, { status: 500 });
    }
}
