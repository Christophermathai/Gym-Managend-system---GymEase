// Custom Cloudflare Worker entry point wrapping the OpenNext handler
// Adds scheduled Cron Trigger execution (CF-1) for daily WhatsApp reminder batches.
import openNextHandler from '../.open-next/worker.js';
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from '../.open-next/worker.js';

export default {
  fetch: openNextHandler.fetch,

  async scheduled(_controller, env, ctx) {
    const cronSecret = (env.CRON_SECRET || env.JWT_SECRET || '').trim();
    if (!cronSecret) {
      console.warn('[Cron] Skipping scheduled reminder batch: missing CRON_SECRET / JWT_SECRET');
      return;
    }

    const req = new Request('https://internal.gymease/api/messages/cron', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-cron-secret': cronSecret,
      },
      body: JSON.stringify({ trigger: 'cron' }),
    });

    ctx.waitUntil(
      openNextHandler
        .fetch(req, env, ctx)
        .then(async (res) => {
          const text = await res.text().catch(() => '');
          console.log('[Cron] Scheduled reminder batch completed:', res.status, text.slice(0, 300));
        })
        .catch((err) => {
          console.error('[Cron] Scheduled reminder batch error:', err);
        })
    );
  },
};
