import { describe, it, expect, afterEach, vi } from 'vitest';
import { GET as balanceGET, POST as balancePOST } from '@/app/api/messages/balance/route';
import { POST as sendPOST } from '@/app/api/messages/send/route';
import { POST as rechargePOST } from '@/app/api/messages/recharge/route';
import { runAsync } from '@/db';
import { createIsolatedSqliteTestEnv, makeNextRequest, seedOwnerAndTrainer } from '../helpers/testDb';

describe('API /api/messages/* proxy routes', () => {
  let cleanupEnv: (() => Promise<void>) | null = null;
  const origPublicUrl = process.env.NEXT_PUBLIC_MESSAGE_BACKEND_URL;
  const origServerUrl = process.env.MESSAGE_BACKEND_URL;

  afterEach(async () => {
    vi.unstubAllGlobals();
    if (origPublicUrl === undefined) delete process.env.NEXT_PUBLIC_MESSAGE_BACKEND_URL;
    else process.env.NEXT_PUBLIC_MESSAGE_BACKEND_URL = origPublicUrl;
    if (origServerUrl === undefined) delete process.env.MESSAGE_BACKEND_URL;
    else process.env.MESSAGE_BACKEND_URL = origServerUrl;
    if (cleanupEnv) {
      await cleanupEnv();
      cleanupEnv = null;
    }
  });

  it('requires authentication, handles missing API keys, normalizes trailing slashes, and proxies balance/send/recharge', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);

    process.env.NEXT_PUBLIC_MESSAGE_BACKEND_URL = 'https://gymease-backend.vercel.app///';
    delete process.env.MESSAGE_BACKEND_URL;

    // 1. Unauthenticated requests rejected
    expect((await balanceGET(makeNextRequest('/api/messages/balance'))).status).toBe(401);
    expect((await balancePOST(makeNextRequest('/api/messages/balance', { method: 'POST', body: {} }))).status).toBe(401);
    expect((await sendPOST(makeNextRequest('/api/messages/send', { method: 'POST', body: {} }))).status).toBe(401);
    expect((await rechargePOST(makeNextRequest('/api/messages/recharge', { method: 'POST', body: {} }))).status).toBe(401);

    // 2. Missing configured API key returns 400 INVALID_API_KEY
    const missingKeyRes = await balanceGET(makeNextRequest('/api/messages/balance', { token: seeded.ownerToken }));
    expect(missingKeyRes.status).toBe(400);
    expect(await missingKeyRes.json()).toMatchObject({ success: false, code: 'INVALID_API_KEY' });

    // Save DB API key
    await runAsync(env.db, 'INSERT OR REPLACE INTO gym_settings (id, gym_name, api_key) VALUES (1, ?, ?)', [
      'Proxy Gym',
      'saved-secret-key',
    ]);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/messages/balance')) {
        return new Response(JSON.stringify({ success: true, availableCredits: 25 }), { status: 200 });
      }
      if (url.endsWith('/api/messages/send')) {
        return new Response(JSON.stringify({ success: true, remainingCredits: 24 }), { status: 200 });
      }
      if (url.endsWith('/api/recharge/get-token')) {
        return new Response(JSON.stringify({ success: true, token: 'tok_abc' }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    // 3. GET /api/messages/balance strips trailing slashes and uses saved DB api_key
    const getBal = await balanceGET(makeNextRequest('/api/messages/balance', { token: seeded.trainerToken }));
    expect(getBal.status).toBe(200);
    expect(await getBal.json()).toEqual({ success: true, availableCredits: 25 });
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://gymease-backend.vercel.app/api/messages/balance',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ Authorization: 'Bearer saved-secret-key' }),
      })
    );

    // 4. POST /api/messages/balance lets owner verify an unsaved draft key, while trainer ignores overrideKey
    await balancePOST(
      makeNextRequest('/api/messages/balance', {
        method: 'POST',
        token: seeded.trainerToken,
        body: { apiKey: 'trainer-override-attempt' },
      })
    );
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://gymease-backend.vercel.app/api/messages/balance',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer saved-secret-key' }),
      })
    );

    await balancePOST(
      makeNextRequest('/api/messages/balance', {
        method: 'POST',
        token: seeded.ownerToken,
        body: { apiKey: 'owner-draft-key' },
      })
    );
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://gymease-backend.vercel.app/api/messages/balance',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer owner-draft-key' }),
      })
    );

    // 5. POST /api/messages/send validates payload and forwards with saved key
    const invalidSend = await sendPOST(
      makeNextRequest('/api/messages/send', {
        method: 'POST',
        token: seeded.ownerToken,
        body: { phone: '', parameters: [] },
      })
    );
    expect(invalidSend.status).toBe(400);

    const validSend = await sendPOST(
      makeNextRequest('/api/messages/send', {
        method: 'POST',
        token: seeded.trainerToken,
        body: { phone: '9876543210', parameters: ['Riya', 'Proxy Gym'] },
      })
    );
    expect(validSend.status).toBe(200);
    expect(await validSend.json()).toEqual({ success: true, remainingCredits: 24 });
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://gymease-backend.vercel.app/api/messages/send',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
          Authorization: 'Bearer saved-secret-key',
        }),
      })
    );

    // 6. POST /api/messages/recharge forwards to /api/recharge/get-token and injects normalized rechargeUrl
    const rechargeRes = await rechargePOST(
      makeNextRequest('/api/messages/recharge', { method: 'POST', token: seeded.ownerToken })
    );
    expect(rechargeRes.status).toBe(200);
    expect(await rechargeRes.json()).toEqual({
      success: true,
      token: 'tok_abc',
      rechargeUrl: 'https://gymease-backend.vercel.app/recharge?token=tok_abc',
    });

    // 7. Upstream network error returns structured 502
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    }));
    const errRes = await balanceGET(makeNextRequest('/api/messages/balance', { token: seeded.ownerToken }));
    expect(errRes.status).toBe(502);
    expect(await errRes.json()).toMatchObject({
      success: false,
      error: 'Unable to reach messaging backend',
      detail: 'ECONNREFUSED',
    });
  });
});
