import { describe, it, expect, afterEach } from 'vitest';
import { GET as leadsGET, POST as leadsPOST } from '@/app/api/leads/route';
import { PUT as leadPUT, PATCH as leadPATCH, DELETE as leadDELETE } from '@/app/api/leads/[id]/route';
import { GET as assignedLeadsGET } from '@/app/api/leads/assigned/route';
import { createIsolatedSqliteTestEnv, makeNextRequest, seedOwnerAndTrainer } from '../helpers/testDb';

describe('API leads routes', () => {
  let cleanupEnv: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanupEnv) {
      await cleanupEnv();
      cleanupEnv = null;
    }
  });

  it('covers GET/POST /api/leads, PUT/PATCH/DELETE /api/leads/[id], and GET /api/leads/assigned', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);

    expect((await leadsGET(makeNextRequest('/api/leads'))).status).toBe(401);
    expect(
      (await leadsPOST(makeNextRequest('/api/leads', { method: 'POST', token: seeded.ownerToken, body: { name: 'Incomplete' } }))).status
    ).toBe(400);

    const createLead = await leadsPOST(
      makeNextRequest('/api/leads', {
        method: 'POST',
        token: seeded.trainerToken,
        body: {
          name: 'Prospective Member',
          phone: '9777766666',
          email: 'lead@test.com',
          source: 'walk_in',
          interestLevel: 'hot',
          notes: 'Wants PT',
        },
      })
    );
    expect(createLead.status).toBe(201);
    const { id: leadId } = await createLead.json();

    // Status filter + count batch
    const listNew = await (await leadsGET(makeNextRequest('/api/leads?status=new', { token: seeded.ownerToken }))).json();
    expect(listNew.total).toBe(1);
    expect(listNew.leads[0].name).toBe('Prospective Member');

    // Assigned leads for trainer
    const assigned = await (
      await assignedLeadsGET(makeNextRequest('/api/leads/assigned', { token: seeded.trainerToken }))
    ).json();
    expect(assigned.leads).toHaveLength(1);

    // PUT & PATCH update
    expect(
      (await leadPUT(
        makeNextRequest(`/api/leads/${leadId}`, {
          method: 'PUT',
          token: seeded.ownerToken,
          body: { status: 'contacted', notes: 'Called twice' },
        }),
        { params: Promise.resolve({ id: leadId }) }
      )).status
    ).toBe(200);

    expect(
      (await leadPATCH(
        makeNextRequest(`/api/leads/${leadId}`, {
          method: 'PATCH',
          token: seeded.ownerToken,
          body: { interest_level: 'warm', status: 'interested' },
        }),
        { params: Promise.resolve({ id: leadId }) }
      )).status
    ).toBe(200);

    // DELETE lead
    expect(
      (await leadDELETE(
        makeNextRequest(`/api/leads/${leadId}`, { method: 'DELETE', token: seeded.ownerToken }),
        { params: Promise.resolve({ id: leadId }) }
      )).status
    ).toBe(200);
    expect(
      (await leadDELETE(
        makeNextRequest(`/api/leads/${leadId}`, { method: 'DELETE', token: seeded.ownerToken }),
        { params: Promise.resolve({ id: leadId }) }
      )).status
    ).toBe(404);
  });
});
