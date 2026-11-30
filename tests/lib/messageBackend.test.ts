import { describe, it, expect } from 'vitest';
import {
  normalizeMessageBackendUrl,
  parseBackendResponse,
  parseBackendNetworkError,
} from '@/app/lib/messageBackend';

function makeResponse(body: unknown, status: number): Response {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(text, { status });
}

describe('app/lib/messageBackend', () => {
  it('returns ok: true when HTTP is ok and payload.success is not false', async () => {
    const res = await parseBackendResponse<{ remainingCredits: number }>(
      makeResponse({ success: true, remainingCredits: 42 }, 200)
    );
    expect(res).toEqual({ ok: true, data: { success: true, remainingCredits: 42 } });
  });

  it('classifies invalid API key responses (401/403 or body pattern) for settings and outside settings', async () => {
    const unauthSettings = await parseBackendResponse(
      makeResponse({ error: 'Invalid API key provided' }, 401),
      { inSettings: true }
    );
    expect(unauthSettings.ok).toBe(false);
    expect(unauthSettings.error?.kind).toBe('INVALID_API_KEY');
    expect(unauthSettings.error?.message).toContain('entered below');

    const forbiddenMsg = await parseBackendResponse(
      makeResponse({ message: 'API key revoked' }, 400),
      { inSettings: false }
    );
    expect(forbiddenMsg.error?.kind).toBe('INVALID_API_KEY');
    expect(forbiddenMsg.error?.message).toContain('Settings → WhatsApp Automation');
  });

  it('classifies insufficient credits, rate limits, server errors, non-JSON, and unknown errors', async () => {
    const credits = await parseBackendResponse(makeResponse({ code: 'INSUFFICIENT_CREDITS' }, 402));
    expect(credits.error?.kind).toBe('INSUFFICIENT_CREDITS');

    const creditsPattern = await parseBackendResponse(makeResponse({ success: false, message: 'Out of credits' }, 400));
    expect(creditsPattern.ok).toBe(false);
    expect(creditsPattern.error?.kind).toBe('INSUFFICIENT_CREDITS');

    const rate = await parseBackendResponse(makeResponse({ message: 'Slow down' }, 429));
    expect(rate.error?.kind).toBe('RATE_LIMITED');

    const srv = await parseBackendResponse(makeResponse('Bad Gateway HTML', 502));
    expect(srv.error?.kind).toBe('SERVER_ERROR');

    const unknown = await parseBackendResponse(makeResponse('Malformed error text', 418));
    expect(unknown.error?.kind).toBe('UNKNOWN');
    expect(unknown.error?.message).toContain('HTTP 418');
  });

  it('normalizeMessageBackendUrl strips trailing slashes and falls back when empty', () => {
    expect(normalizeMessageBackendUrl('https://gymease-backend.vercel.app///')).toBe(
      'https://gymease-backend.vercel.app'
    );
    expect(normalizeMessageBackendUrl('  http://localhost:3001/  ')).toBe('http://localhost:3001');
    expect(normalizeMessageBackendUrl('')).toBe('https://gymease-backend.vercel.app');
    expect(normalizeMessageBackendUrl(undefined)).toBe('https://gymease-backend.vercel.app');
  });

  it('parseBackendNetworkError formats Error objects and non-Error values', () => {
    expect(parseBackendNetworkError(new Error('ECONNREFUSED'))).toMatchObject({
      kind: 'NETWORK_ERROR',
      detail: 'ECONNREFUSED',
    });
    expect(parseBackendNetworkError('timeout').detail).toBeUndefined();
  });
});
