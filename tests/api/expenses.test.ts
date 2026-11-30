import { describe, it, expect, afterEach } from 'vitest';
import { GET as expensesGET, POST as expensesPOST, PUT as expensesPUT } from '@/app/api/expenses/route';
import { PUT as expenseByIdPUT, DELETE as expenseByIdDELETE } from '@/app/api/expenses/[id]/route';
import { GET as myExpensesGET } from '@/app/api/expenses/my-expenses/route';
import { createIsolatedSqliteTestEnv, makeNextRequest, seedOwnerAndTrainer } from '../helpers/testDb';

describe('API expenses routes', () => {
  let cleanupEnv: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanupEnv) {
      await cleanupEnv();
      cleanupEnv = null;
    }
  });

  it('covers GET/POST/PUT /api/expenses, PUT/DELETE /api/expenses/[id], and GET /api/expenses/my-expenses', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);
    const now = Date.now();

    expect((await expensesGET(makeNextRequest('/api/expenses'))).status).toBe(401);
    expect(
      (await expensesPOST(makeNextRequest('/api/expenses', { method: 'POST', token: seeded.ownerToken, body: {} }))).status
    ).toBe(400);

    const ownerExp = await expensesPOST(
      makeNextRequest('/api/expenses', {
        method: 'POST',
        token: seeded.ownerToken,
        body: {
          category: 'rent',
          description: 'Monthly Rent',
          amount: 12000,
          expenseDate: now,
          paymentMode: 'bank_transfer',
        },
      })
    );
    expect(ownerExp.status).toBe(201);
    const { id: exp1Id } = await ownerExp.json();

    const trainerExp = await expensesPOST(
      makeNextRequest('/api/expenses', {
        method: 'POST',
        token: seeded.trainerToken,
        body: {
          category: 'utilities',
          description: 'Water Cans',
          amount: 500,
          expense_date: now + 1000,
          payment_mode: 'cash',
        },
      })
    );
    expect(trainerExp.status).toBe(201);

    // Filtered GET + total/totalAmount check even on empty offset page
    const rentRes = await (
      await expensesGET(makeNextRequest('/api/expenses?category=rent&limit=10&offset=5', { token: seeded.ownerToken }))
    ).json();
    expect(rentRes).toEqual({ expenses: [], total: 1, totalAmount: 12000 });

    // PUT /api/expenses
    const putBody = await expensesPUT(
      makeNextRequest('/api/expenses', {
        method: 'PUT',
        token: seeded.ownerToken,
        body: {
          id: exp1Id,
          category: 'rent',
          description: 'Monthly Rent Updated',
          amount: 12500,
          expenseDate: now,
          paymentMode: 'bank_transfer',
        },
      })
    );
    expect(putBody.status).toBe(200);

    // PUT & DELETE /api/expenses/[id] owner-only
    expect(
      (await expenseByIdPUT(
        makeNextRequest(`/api/expenses/${exp1Id}`, { method: 'PUT', token: seeded.trainerToken, body: { amount: 1 } }),
        { params: Promise.resolve({ id: exp1Id }) }
      )).status
    ).toBe(403);

    expect(
      (await expenseByIdPUT(
        makeNextRequest(`/api/expenses/${exp1Id}`, {
          method: 'PUT',
          token: seeded.ownerToken,
          body: { description: 'Rent v3', amount: 13000 },
        }),
        { params: Promise.resolve({ id: exp1Id }) }
      )).status
    ).toBe(200);

    // GET /api/expenses/my-expenses filters by recorded_by
    const myExp = await (
      await myExpensesGET(makeNextRequest('/api/expenses/my-expenses', { token: seeded.trainerToken }))
    ).json();
    expect(myExp.expenses).toHaveLength(1);
    expect(myExp.expenses[0].description).toBe('Water Cans');

    // Delete owner expense
    expect(
      (await expenseByIdDELETE(
        makeNextRequest(`/api/expenses/${exp1Id}`, { method: 'DELETE', token: seeded.ownerToken }),
        { params: Promise.resolve({ id: exp1Id }) }
      )).status
    ).toBe(200);
    expect(
      (await expenseByIdDELETE(
        makeNextRequest(`/api/expenses/${exp1Id}`, { method: 'DELETE', token: seeded.ownerToken }),
        { params: Promise.resolve({ id: exp1Id }) }
      )).status
    ).toBe(404);
  });
});
