import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, getAsync, batchAsync, runAsync, type BatchStatement } from '@/db';
import { generateId, generateMemberId } from '@/app/lib/utils';
import { getAuthContext } from '@/app/lib/api-utils';

const PHONE_LOOKUP_CHUNK_SIZE = 400;
const WRITE_BATCH_SIZE = 50;

export async function POST(request: NextRequest) {
    try {
        const auth = await getAuthContext(request);
        if (!auth) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }
        const { userId } = auth;

        const { members, feePlanId } = await request.json();

        if (!Array.isArray(members) || members.length === 0) {
            return NextResponse.json({ error: 'No members provided' }, { status: 400 });
        }

        const db = await getDatabase();
        let successCount = 0;
        let failedCount = 0;
        let subscriptionsCreated = 0;
        const errors: string[] = [];

        // Fetch fee plan once if provided
        let feePlan: any = null;
        if (feePlanId) {
            feePlan = await getAsync(db, 'SELECT * FROM fee_plans WHERE id = ? AND is_active = 1', [feePlanId]);
            if (!feePlan) {
                return NextResponse.json({ error: 'Selected fee plan not found or inactive' }, { status: 400 });
            }
        }

        // Batch-check all member phones and partner phones in chunked queries (instead of N queries)
        const allPhones = Array.from(
            new Set(
                members.flatMap((member: any) => [
                    typeof member.phone === 'string' ? member.phone.trim() : '',
                    typeof member.partnerPhone === 'string' ? member.partnerPhone.trim() : '',
                ]).filter(Boolean)
            )
        );

        const existingPhoneMap = new Map<string, string>();
        if (allPhones.length > 0) {
            const lookupStatements: BatchStatement[] = [];
            for (let i = 0; i < allPhones.length; i += PHONE_LOOKUP_CHUNK_SIZE) {
                const chunk = allPhones.slice(i, i + PHONE_LOOKUP_CHUNK_SIZE);
                const placeholders = chunk.map(() => '?').join(',');
                lookupStatements.push({
                    sql: `SELECT phone, id FROM members WHERE phone IN (${placeholders})`,
                    params: chunk,
                });
            }
            const lookupResults = await batchAsync(db, lookupStatements);
            for (const res of lookupResults) {
                for (const row of res.rows) {
                    if (row.phone) existingPhoneMap.set(row.phone, row.id);
                }
            }
        }

        const importedMemberMap = new Map<string, string>();
        const seenInBatch = new Set<string>();
        const pendingInserts: Array<{ member: any; memberId: string; phone: string; stmt: BatchStatement }> = [];

        for (const member of members) {
            const name = typeof member.name === 'string' ? member.name.trim() : '';
            const phone = typeof member.phone === 'string' ? member.phone.trim() : '';

            if (!name || !phone) {
                errors.push(`Skipped: Missing name or phone - ${member.name || 'Unknown'}`);
                failedCount++;
                continue;
            }

            if (existingPhoneMap.has(phone) || seenInBatch.has(phone)) {
                errors.push(`Skipped: Phone ${phone} already exists`);
                failedCount++;
                continue;
            }

            seenInBatch.add(phone);
            const memberId = generateId('mem_');
            const displayMemberId = generateMemberId();

            pendingInserts.push({
                member,
                memberId,
                phone,
                stmt: {
                    sql: `INSERT INTO members (
                        id, member_id, name, email, phone, gender, 
                        blood_group, admission_date, is_active, created_by, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
                    params: [
                        memberId,
                        displayMemberId,
                        name,
                        member.email || null,
                        phone,
                        member.gender || 'other',
                        member.bloodGroup || null,
                        member.paymentDate || Date.now(),
                        1,
                        userId,
                    ],
                },
            });
        }

        const insertedMembers: Array<any> = [];
        for (let i = 0; i < pendingInserts.length; i += WRITE_BATCH_SIZE) {
            const chunk = pendingInserts.slice(i, i + WRITE_BATCH_SIZE);
            try {
                await batchAsync(db, chunk.map((item) => item.stmt));
                for (const item of chunk) {
                    importedMemberMap.set(item.phone, item.memberId);
                    insertedMembers.push({ ...item.member, phone: item.phone, memberId: item.memberId });
                    successCount++;
                }
            } catch {
                // Fallback per item within this chunk only if a constraint error occurs mid-chunk
                for (const item of chunk) {
                    try {
                        await runAsync(db, item.stmt.sql, item.stmt.params);
                        importedMemberMap.set(item.phone, item.memberId);
                        insertedMembers.push({ ...item.member, phone: item.phone, memberId: item.memberId });
                        successCount++;
                    } catch (err: any) {
                        errors.push(`Failed: ${item.member.name} - ${err.message}`);
                        failedCount++;
                    }
                }
            }
        }

        const processedCoupleGroups = new Set<string>();
        const subAndPayStatements: BatchStatement[] = [];

        for (const member of insertedMembers) {
            if (!feePlan || !member.paymentDate) {
                continue;
            }

            const startDate = new Date(member.paymentDate);
            const endDate = new Date(member.paymentDate);
            endDate.setMonth(endDate.getMonth() + feePlan.duration);
            const subscriptionAmount = feePlan.monthly_fee;

            if (feePlan.is_couple_package && member.partnerPhone?.trim()) {
                const partnerPhone = member.partnerPhone.trim();
                const partnerId = importedMemberMap.get(partnerPhone) || existingPhoneMap.get(partnerPhone);
                const groupKey = [member.phone, partnerPhone].sort().join('|');

                if (!partnerId || partnerId === member.memberId) {
                    errors.push(`Couple partner not found or invalid for ${member.name} (${member.phone}) with partner phone ${partnerPhone}; imported member only.`);
                } else if (!processedCoupleGroups.has(groupKey)) {
                    processedCoupleGroups.add(groupKey);

                    const subscriptionIdA = generateId('sub_');
                    const subscriptionIdB = generateId('sub_');
                    const perMemberAmount = Math.round((subscriptionAmount / 2 + Number.EPSILON) * 100) / 100;

                    subAndPayStatements.push(
                        {
                            sql: `INSERT INTO subscriptions (id, member_id, fee_plan_id, start_date, end_date, status, created_by, created_at)
                                  VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
                            params: [subscriptionIdA, member.memberId, feePlanId, startDate.getTime(), endDate.getTime(), 'active', userId],
                        },
                        {
                            sql: `INSERT INTO subscriptions (id, member_id, fee_plan_id, start_date, end_date, status, created_by, created_at)
                                  VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
                            params: [subscriptionIdB, partnerId, feePlanId, startDate.getTime(), endDate.getTime(), 'active', userId],
                        },
                        {
                            sql: `INSERT INTO payments (id, member_id, subscription_id, amount, amount_due, balance, payment_type, payment_mode, payment_date, status, recorded_by, is_active, created_at)
                                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
                            params: [generateId('pay_'), member.memberId, subscriptionIdA, perMemberAmount, perMemberAmount, 0, 'membership', 'cash', member.paymentDate, 'completed', userId, 1],
                        },
                        {
                            sql: `INSERT INTO payments (id, member_id, subscription_id, amount, amount_due, balance, payment_type, payment_mode, payment_date, status, recorded_by, is_active, created_at)
                                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
                            params: [generateId('pay_'), partnerId, subscriptionIdB, perMemberAmount, perMemberAmount, 0, 'membership', 'cash', member.paymentDate, 'completed', userId, 1],
                        }
                    );
                    subscriptionsCreated += 2;
                }
            } else {
                const subscriptionId = generateId('sub_');
                subAndPayStatements.push(
                    {
                        sql: `INSERT INTO subscriptions (id, member_id, fee_plan_id, start_date, end_date, status, created_by, created_at)
                              VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
                        params: [subscriptionId, member.memberId, feePlanId, startDate.getTime(), endDate.getTime(), 'active', userId],
                    },
                    {
                        sql: `INSERT INTO payments (id, member_id, subscription_id, amount, amount_due, balance, payment_type, payment_mode, payment_date, status, recorded_by, is_active, created_at)
                              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
                        params: [generateId('pay_'), member.memberId, subscriptionId, subscriptionAmount, subscriptionAmount, 0, 'membership', 'cash', member.paymentDate, 'completed', userId, 1],
                    }
                );
                subscriptionsCreated++;
            }
        }

        for (let i = 0; i < subAndPayStatements.length; i += WRITE_BATCH_SIZE) {
            const chunk = subAndPayStatements.slice(i, i + WRITE_BATCH_SIZE);
            await batchAsync(db, chunk);
        }

        return NextResponse.json({
            success: successCount,
            failed: failedCount,
            subscriptionsCreated,
            errors
        }, { status: 200 });

    } catch (error) {
        console.error('Bulk import error:', error);
        return NextResponse.json({ error: 'Bulk import failed' }, { status: 500 });
    }
}
