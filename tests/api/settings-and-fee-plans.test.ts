import { describe, it, expect, afterEach } from 'vitest';
import { GET as settingsGET, PUT as settingsPUT } from '@/app/api/settings/route';
import { GET as feePlansGET, POST as feePlansPOST } from '@/app/api/fee-plans/route';
import { PUT as feePlanPUT, DELETE as feePlanDELETE } from '@/app/api/fee-plans/[id]/route';
import { createIsolatedSqliteTestEnv, makeNextRequest, seedOwnerAndTrainer } from '../helpers/testDb';

describe('API settings & fee-plans routes', () => {
  let cleanupEnv: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanupEnv) {
      await cleanupEnv();
      cleanupEnv = null;
    }
  });

  it('GET & PUT /api/settings enforce owner protection on config fields while allowing trainer credit updates', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);

    expect((await settingsGET(makeNextRequest('/api/settings'))).status).toBe(401);

    const putOwner = await settingsPUT(
      makeNextRequest('/api/settings', {
        method: 'PUT',
        token: seeded.ownerToken,
        body: {
          gym_name: 'Titanium Fitness',
          whatsapp_mode: 'automated',
          api_key: 'key_123',
          available_credits: 250,
          show_transaction_id: 0,
        },
      })
    );
    expect(putOwner.status).toBe(200);

    // Trainer cannot change protected fields
    const trainerProtected = await settingsPUT(
      makeNextRequest('/api/settings', {
        method: 'PUT',
        token: seeded.trainerToken,
        body: { gym_name: 'Hacked Gym', available_credits: 10 },
      })
    );
    expect(trainerProtected.status).toBe(403);

    // Trainer CAN decrement available_credits safely
    const trainerCredits = await settingsPUT(
      makeNextRequest('/api/settings', {
        method: 'PUT',
        token: seeded.trainerToken,
        body: { available_credits: 249 },
      })
    );
    expect(trainerCredits.status).toBe(200);

    const latest = await (await settingsGET(makeNextRequest('/api/settings', { token: seeded.ownerToken }))).json();
    expect(latest.gym_name).toBe('Titanium Fitness');
    expect(latest.available_credits).toBe(249);
    expect(latest.show_transaction_id).toBe(0);
  });

  it('GET/POST /api/fee-plans & PUT/DELETE /api/fee-plans/[id] support full lifecycle', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);

    // Trainer cannot create
    expect(
      (await feePlansPOST(
        makeNextRequest('/api/fee-plans', {
          method: 'POST',
          token: seeded.trainerToken,
          body: { name: 'Basic', duration: 1, monthlyFee: 1000 },
        })
      )).status
    ).toBe(403);

    // Validation on duration
    expect(
      (await feePlansPOST(
        makeNextRequest('/api/fee-plans', {
          method: 'POST',
          token: seeded.ownerToken,
          body: { name: 'Bad', duration: 5, monthlyFee: 1000 },
        })
      )).status
    ).toBe(400);

    const createRes = await feePlansPOST(
      makeNextRequest('/api/fee-plans', {
        method: 'POST',
        token: seeded.ownerToken,
        body: {
          name: 'Gold 3M',
          duration: 3,
          monthlyFee: 3000,
          admissionFee: 500,
          is_personal_training: true,
        },
      })
    );
    expect(createRes.status).toBe(201);
    const { id: planId } = await createRes.json();

    const updateRes = await feePlanPUT(
      makeNextRequest(`/api/fee-plans/${planId}`, {
        method: 'PUT',
        token: seeded.ownerToken,
        body: { name: 'Gold 3M Updated', duration: 3, monthlyFee: 3200, is_couple_package: true },
      }),
      { params: Promise.resolve({ id: planId }) }
    );
    expect(updateRes.status).toBe(200);

    const delRes = await feePlanDELETE(
      makeNextRequest(`/api/fee-plans/${planId}`, { method: 'DELETE', token: seeded.ownerToken }),
      { params: Promise.resolve({ id: planId }) }
    );
    expect(delRes.status).toBe(200);

    const activePlans = await (await feePlansGET(makeNextRequest('/api/fee-plans', { token: seeded.ownerToken }))).json();
    expect(activePlans).toHaveLength(0);

    const allPlans = await (
      await feePlansGET(makeNextRequest('/api/fee-plans?showAll=true', { token: seeded.ownerToken }))
    ).json();
    expect(allPlans).toHaveLength(1);
    expect(allPlans[0].name).toBe('Gold 3M Updated');
    expect(allPlans[0].is_active).toBe(0);
  });
});
