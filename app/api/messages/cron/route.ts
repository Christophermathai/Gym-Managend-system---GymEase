import { NextRequest, NextResponse } from 'next/server';
import { DatabaseNotConfiguredError } from '@/db';
import { runReminderBatch } from '@/app/lib/reminderEngine';

export async function POST(request: NextRequest) {
  try {
    const expectedSecret = (process.env.CRON_SECRET || process.env.JWT_SECRET || '').trim();
    const providedSecret = (request.headers.get('x-cron-secret') || '').trim();

    if (!expectedSecret || !providedSecret || providedSecret !== expectedSecret) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = (await request.json().catch(() => ({}))) as { trigger?: unknown };
    const trigger = body?.trigger === 'electron' ? 'electron' : 'cron';

    const result = await runReminderBatch({ trigger, dryRun: false });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) {
      return NextResponse.json(
        { ran: false, skipReason: 'database_not_configured' },
        { status: 200 }
      );
    }
    console.error('Error running scheduled reminders:', error);
    return NextResponse.json({ error: 'Failed to run scheduled reminders' }, { status: 500 });
  }
}
