import { NextRequest, NextResponse } from 'next/server';
import { getAuthContext } from '@/app/lib/api-utils';
import { runReminderBatch } from '@/app/lib/reminderEngine';

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const preview = await runReminderBatch({ trigger: 'manual', dryRun: true });
    return NextResponse.json(preview);
  } catch (error) {
    console.error('Error previewing bulk reminders:', error);
    return NextResponse.json({ error: 'Failed to load eligible reminders' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = (await request.json().catch(() => ({}))) as { memberIds?: unknown };
    const memberIds = Array.isArray(body?.memberIds)
      ? body.memberIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : undefined;

    const result = await runReminderBatch({
      trigger: 'manual',
      memberIds,
      dryRun: false,
    });

    if (result.skipReason === 'missing_api_key') {
      return NextResponse.json(
        {
          ...result,
          success: false,
          code: 'INVALID_API_KEY',
          error: result.error || 'WhatsApp API key is not configured.',
        },
        { status: 400 }
      );
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error('Error dispatching bulk reminders:', error);
    return NextResponse.json({ error: 'Failed to dispatch bulk reminders' }, { status: 500 });
  }
}
