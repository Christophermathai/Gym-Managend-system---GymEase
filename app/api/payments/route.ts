import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, allAsync, getAsync, batchAsync, type BatchStatement } from '@/db';
import { generateId } from '@/app/lib/utils';
import { getAuthContext } from '@/app/lib/api-utils';

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const db = await getDatabase();

    const { searchParams } = new URL(request.url);
    const memberId = searchParams.get('memberId');
    const includeInactive = searchParams.get('includeInactive') === 'true';
    const rawLimit = searchParams.get('limit');
    const rawOffset = searchParams.get('offset');

    let query = `SELECT p.*, m.name as member_name, m.phone as member_phone,
                   COALESCE(p.amount_due, 0) as amount_due,
                   COALESCE(p.balance, 0) as balance,
                   COALESCE(p.is_active, 1) as is_active
                 FROM payments p
                 LEFT JOIN members m ON p.member_id = m.id`;
    const params: any[] = [];
    const conditions: string[] = [];

    if (memberId) {
      conditions.push('p.member_id = ?');
      params.push(memberId);
    }

    if (!includeInactive) {
      conditions.push('COALESCE(p.is_active, 1) = 1');
    }

    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }

    query += ` ORDER BY p.payment_date DESC`;

    if (!memberId || rawLimit !== null) {
      const parsedLimit = parseInt(rawLimit || '500', 10);
      const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 2000) : 500;
      const parsedOffset = parseInt(rawOffset || '0', 10);
      const offset = Number.isFinite(parsedOffset) && parsedOffset >= 0 ? parsedOffset : 0;
      query += ' LIMIT ? OFFSET ?';
      params.push(limit, offset);
    }

    const payments = await allAsync(db, query, params);

    return NextResponse.json(payments);
  } catch (error) {
    console.error('Error fetching payments:', error);
    return NextResponse.json({ error: 'Failed to fetch payments' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { userId } = auth;

    const body = await request.json();
    const {
      memberId,
      member_id,
      amount,
      paymentType,
      payment_type,
      paymentMode,
      payment_mode,
      transactionId,
      transaction_id,
      paymentDate,
      payment_date,
      receiptNo,
      receipt_no,
      coupleMemberId,
      couple_member_id,
      notes,
    } = body;

    // Handle subscriptionId separately to avoid redeclaration
    const bodySubscriptionId = body.subscriptionId || body.subscription_id;

    const finalMemberId = memberId || member_id;
    const finalPaymentType = paymentType || payment_type;
    const finalPaymentMode = paymentMode || payment_mode;
    const finalTransactionId = transactionId || transaction_id;
    const finalReceiptNo = receiptNo || receipt_no;
    const finalPaymentDate = paymentDate || payment_date;
    const finalUseLastMembershipEndDate = body.useLastMembershipEndDate ?? body.use_last_membership_end_date;
    const useLastMembershipEndDate = finalUseLastMembershipEndDate === undefined ? true : finalUseLastMembershipEndDate;
    const explicitStartDate = body.startDate ?? body.start_date;

    // Determine if it's a couple payment first to calculate amounts
    let isCouplePayment = false;
    let feePlan = null;
    const db = await getDatabase();

    if (finalPaymentType === 'membership' && body.feePlanId) {
      feePlan = await getAsync(db, 'SELECT * FROM fee_plans WHERE id = ?', [body.feePlanId]);
      if (feePlan && feePlan.is_couple_package && (coupleMemberId || couple_member_id)) {
        isCouplePayment = true;
      }
    }

    const amountPaid = parseFloat(amount) || 0;
    const amountDue = parseFloat(body.amount_due ?? body.amountDue ?? amount) || amountPaid;

    if (!finalMemberId || !amount || !finalPaymentType || !finalPaymentMode || !finalPaymentDate) {
      return NextResponse.json(
        { error: 'Missing required fields' },
        { status: 400 }
      );
    }

    const finalCoupleMemberId = coupleMemberId || couple_member_id;

    // Determine members and amounts
    const membersToProcess = isCouplePayment ? [finalMemberId, finalCoupleMemberId] : [finalMemberId];

    // Split the amount precisely if couple package
    const perMemberAmountPaid = isCouplePayment ? amountPaid / 2 : amountPaid;
    const perMemberAmountDue = isCouplePayment ? amountDue / 2 : amountDue;
    const perMemberBalance = Math.max(0, Math.round(((perMemberAmountDue - perMemberAmountPaid) + Number.EPSILON) * 100) / 100);
    const perMemberStatus = perMemberBalance > 0 ? 'partial' : (body.status || 'completed');

    const finalSettlePaymentId = body.settlePaymentId || body.settle_payment_id;
    const isSettlement = !!finalSettlePaymentId;
    const effectiveAmountDue = isSettlement ? perMemberAmountPaid : perMemberAmountDue;
    const effectiveBalance = isSettlement ? 0 : perMemberBalance;
    const effectiveStatus = isSettlement ? 'completed' : perMemberStatus;

    // Pre-fetch any needed subscription/settlement rows before batching all writes atomically
    const subInfoByMember = new Map<string, { existingSub?: any; lastSub?: any }>();
    const needsSubLookup = finalPaymentType === 'membership' && feePlan && (explicitStartDate === undefined || explicitStartDate === null);
    let settlementOrigPayment: any = null;

    if (needsSubLookup || (finalSettlePaymentId && !isCouplePayment)) {
      const preFetchStatements: BatchStatement[] = [];
      const currentTime = Date.now();
      const memberLookupIndexes: Array<{ memberId: string; activeIdx: number; lastIdx: number }> = [];

      if (needsSubLookup) {
        for (const mId of membersToProcess) {
          const activeIdx = preFetchStatements.length;
          preFetchStatements.push({
            sql: 'SELECT id, end_date FROM subscriptions WHERE member_id = ? AND status = ? AND end_date >= ? ORDER BY end_date DESC LIMIT 1',
            params: [mId, 'active', currentTime],
          });
          let lastIdx = -1;
          if (useLastMembershipEndDate) {
            lastIdx = preFetchStatements.length;
            preFetchStatements.push({
              sql: 'SELECT id, end_date FROM subscriptions WHERE member_id = ? ORDER BY end_date DESC LIMIT 1',
              params: [mId],
            });
          }
          memberLookupIndexes.push({ memberId: mId, activeIdx, lastIdx });
        }
      }

      let settleIdx = -1;
      if (finalSettlePaymentId && !isCouplePayment) {
        settleIdx = preFetchStatements.length;
        preFetchStatements.push({
          sql: 'SELECT * FROM payments WHERE id = ?',
          params: [finalSettlePaymentId],
        });
      }

      const preResults = await batchAsync(db, preFetchStatements);
      for (const info of memberLookupIndexes) {
        subInfoByMember.set(info.memberId, {
          existingSub: preResults[info.activeIdx]?.rows[0],
          lastSub: info.lastIdx >= 0 ? preResults[info.lastIdx]?.rows[0] : undefined,
        });
      }
      if (settleIdx >= 0) {
        settlementOrigPayment = preResults[settleIdx]?.rows[0] || null;
      }
    }

    const writeStatements: BatchStatement[] = [];
    const nowTimestamp = Date.now();

    for (const currentMemberId of membersToProcess) {
      const paymentId = generateId('pay_');
      let subscriptionId = bodySubscriptionId;

      if (finalPaymentType === 'membership' && feePlan) {
        if (explicitStartDate !== undefined && explicitStartDate !== null) {
          subscriptionId = generateId('sub_');
          const startDate = Number(explicitStartDate);
          const endDate = new Date(startDate);
          endDate.setMonth(endDate.getMonth() + feePlan.duration);

          writeStatements.push({
            sql: `INSERT INTO subscriptions (id, member_id, fee_plan_id, start_date, end_date, status, created_by, created_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
            params: [subscriptionId, currentMemberId, body.feePlanId, startDate, endDate.getTime(), 'active', userId],
          });
        } else {
          const lookup = subInfoByMember.get(currentMemberId);
          const existingSubscription = lookup?.existingSub;

          if (existingSubscription) {
            const currentEndDate = new Date(existingSubscription.end_date);
            const newEndDate = new Date(currentEndDate);
            newEndDate.setMonth(newEndDate.getMonth() + feePlan.duration);

            writeStatements.push({
              sql: 'UPDATE subscriptions SET end_date = ? WHERE id = ?',
              params: [newEndDate.getTime(), existingSubscription.id],
            });
            subscriptionId = existingSubscription.id;
          } else {
            subscriptionId = generateId('sub_');
            let startDate: any = finalPaymentDate;
            if (useLastMembershipEndDate && lookup?.lastSub?.end_date) {
              startDate = lookup.lastSub.end_date;
            }

            const endDate = new Date(startDate);
            endDate.setMonth(endDate.getMonth() + feePlan.duration);

            writeStatements.push({
              sql: `INSERT INTO subscriptions (id, member_id, fee_plan_id, start_date, end_date, status, created_by, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
              params: [subscriptionId, currentMemberId, body.feePlanId, startDate, endDate.getTime(), 'active', userId],
            });
          }
        }
      }

      writeStatements.push({
        sql: `INSERT INTO payments (id, member_id, subscription_id, amount, amount_due, balance, payment_type, payment_mode, transaction_id, receipt_no, payment_date, status, notes, recorded_by, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
        params: [paymentId, currentMemberId, subscriptionId || null, perMemberAmountPaid, effectiveAmountDue, effectiveBalance, finalPaymentType, finalPaymentMode, finalTransactionId || null, finalReceiptNo || null, finalPaymentDate, effectiveStatus, notes || null, userId],
      });

      if (finalSettlePaymentId && !isCouplePayment && settlementOrigPayment) {
        const newBalance = Math.max(0, Math.round(((settlementOrigPayment.balance - perMemberAmountPaid) + Number.EPSILON) * 100) / 100);
        const newStatus = newBalance > 0 ? 'partial' : 'completed';
        writeStatements.push({
          sql: 'UPDATE payments SET balance = ?, status = ? WHERE id = ?',
          params: [newBalance, newStatus, finalSettlePaymentId],
        });
      }

      writeStatements.push({
        sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [generateId('log_'), userId, 'RECORD_PAYMENT', 'payment', paymentId, `Recorded ${finalPaymentType} payment of ${perMemberAmountPaid} for member ${currentMemberId}`, nowTimestamp],
      });
    }

    await batchAsync(db, writeStatements);

    return NextResponse.json({ success: true, balance: effectiveBalance }, { status: 201 });
  } catch (error) {
    console.error('Error recording payment:', error);
    return NextResponse.json({ error: 'Failed to record payment' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { userId } = auth;

    const body = await request.json();
    const { id, notes } = body;

    if (!id) {
      return NextResponse.json({ error: 'Payment ID required' }, { status: 400 });
    }

    const db = await getDatabase();

    // Check if payment exists
    const payment = await getAsync(db, 'SELECT * FROM payments WHERE id = ?', [id]);
    if (!payment) {
      return NextResponse.json({ error: 'Payment not found' }, { status: 404 });
    }

    // Currently only supporting notes update, can be expanded later
    if (notes !== undefined) {
      await batchAsync(db, [
        {
          sql: 'UPDATE payments SET notes = ? WHERE id = ?',
          params: [notes, id],
        },
        {
          sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
          params: [generateId('log_'), userId, 'UPDATE_PAYMENT', 'payment', id, 'Updated payment notes', Date.now()],
        },
      ]);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error updating payment:', error);
    return NextResponse.json({ error: 'Failed to update payment' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { userId } = auth;

    const body = await request.json();
    const { id, is_active } = body;

    if (!id || is_active === undefined) {
      return NextResponse.json({ error: 'Payment ID and is_active required' }, { status: 400 });
    }

    const db = await getDatabase();

    const payment = await getAsync(db, 'SELECT * FROM payments WHERE id = ?', [id]);
    if (!payment) {
      return NextResponse.json({ error: 'Payment not found' }, { status: 404 });
    }

    const statements: BatchStatement[] = [
      {
        sql: 'UPDATE payments SET is_active = ? WHERE id = ?',
        params: [is_active ? 1 : 0, id],
      },
    ];

    // If this is a membership payment with a linked subscription, update the subscription status
    if (payment.subscription_id && payment.payment_type === 'membership') {
      if (!is_active) {
        statements.push({
          sql: "UPDATE subscriptions SET status = 'cancelled', end_date = ? WHERE id = ?",
          params: [Date.now(), payment.subscription_id],
        });
      } else {
        const subWithPlan = await getAsync(
          db,
          `SELECT s.start_date, s.end_date, f.duration
           FROM subscriptions s
           LEFT JOIN fee_plans f ON s.fee_plan_id = f.id
           WHERE s.id = ?`,
          [payment.subscription_id]
        );
        if (subWithPlan) {
          let newEndDate = subWithPlan.end_date;
          if (subWithPlan.duration && subWithPlan.start_date) {
            const startDate = new Date(subWithPlan.start_date);
            startDate.setMonth(startDate.getMonth() + subWithPlan.duration);
            newEndDate = startDate.getTime();
          }
          statements.push({
            sql: "UPDATE subscriptions SET status = 'active', end_date = ? WHERE id = ?",
            params: [newEndDate, payment.subscription_id],
          });
        }
      }
    }

    statements.push({
      sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: [generateId('log_'), userId, is_active ? 'RESTORE_PAYMENT' : 'SOFT_DELETE_PAYMENT', 'payment', id, `${is_active ? 'Restored' : 'Soft-deleted'} payment of ${payment.amount}`, Date.now()],
    });

    await batchAsync(db, statements);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error updating payment status:', error);
    return NextResponse.json({ error: 'Failed to update payment' }, { status: 500 });
  }
}
