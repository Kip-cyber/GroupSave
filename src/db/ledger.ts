import crypto from 'node:crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  accountReconciliations,
  activityLogs,
  contributionCycles,
  contributionPlans,
  contributions,
  financialLedger,
  groupFinancialAccounts,
  groupMembers,
  notifications,
  paymentTransactions,
  profiles,
  savingsGroups,
} from './schema.ts';
import { GroupDomainError } from './groups.ts';
import { normalizeKenyanPhone } from '../shared/format.ts';
import { kesToCents } from '../shared/groups.ts';
import type {
  ContributionRowDto,
  CycleDto,
  LedgerEntryDto,
  PaymentTransactionDto,
  ReconciliationDto,
} from '../shared/ledger.ts';

function addFrequency(isoDate: string, frequency: 'weekly' | 'monthly' | 'quarterly'): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  if (frequency === 'weekly') {
    date.setUTCDate(date.getUTCDate() + 7);
  } else if (frequency === 'monthly') {
    date.setUTCMonth(date.getUTCMonth() + 1);
  } else {
    date.setUTCMonth(date.getUTCMonth() + 3);
  }
  return date.toISOString().slice(0, 10);
}

function subtractDay(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function computeObligationStatus(
  paidCents: number,
  obligationCents: number,
  dueDate: string,
): 'pending' | 'partial' | 'paid' | 'overdue' {
  if (paidCents >= obligationCents) return 'paid';
  const today = new Date().toISOString().slice(0, 10);
  if (dueDate < today) return 'overdue';
  if (paidCents > 0) return 'partial';
  return 'pending';
}

async function requireActiveMember(groupId: string, profileId: string) {
  const [membership] = await db
    .select()
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, profileId)))
    .limit(1);
  if (!membership || membership.status !== 'active') {
    throw new GroupDomainError('You do not have access to this savings group.', 403);
  }
  return membership;
}

function requireManagerRole(role: string) {
  if (role !== 'admin' && role !== 'treasurer') {
    throw new GroupDomainError('Only group administrators or treasurers can perform this action.', 403);
  }
}

function makeSandboxReference(): string {
  const code = crypto.randomBytes(4).toString('hex').toUpperCase();
  const stamp = Date.now().toString(36).toUpperCase();
  return `SBX-${stamp}-${code}`;
}

export async function generateGroupCycles(groupId: string, profileId: string) {
  try {
    const membership = await requireActiveMember(groupId, profileId);
    requireManagerRole(membership.role);

    return await db.transaction(async (tx) => {
      const [plan] = await tx
        .select()
        .from(contributionPlans)
        .where(and(eq(contributionPlans.groupId, groupId), eq(contributionPlans.isActive, true)))
        .orderBy(desc(contributionPlans.createdAt))
        .limit(1);

      if (!plan) {
        throw new GroupDomainError('Configure an active contribution plan before generating cycles.', 400);
      }

      const activeMembers = await tx
        .select({ userId: groupMembers.userId })
        .from(groupMembers)
        .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.status, 'active')));

      if (activeMembers.length === 0) {
        throw new GroupDomainError('Add at least one active member before generating cycles.', 400);
      }

      const today = new Date().toISOString().slice(0, 10);
      const frequency = plan.frequency as 'weekly' | 'monthly' | 'quarterly';
      const amountCents = Number(plan.amountPerMemberCents);

      const plannedDates: Array<{ cycleNumber: number; periodStart: string; dueDate: string }> = [];
      let cursor = plan.startDate;
      let cycleNumber = 1;
      while (cursor < plan.endDate && cycleNumber <= 104) {
        const nextPeriod = addFrequency(cursor, frequency);
        const rawDue = subtractDay(nextPeriod);
        const dueDate = rawDue > plan.endDate ? plan.endDate : rawDue;
        plannedDates.push({ cycleNumber, periodStart: cursor, dueDate });
        cursor = nextPeriod;
        cycleNumber += 1;
      }

      let cyclesCreated = 0;
      let obligationsCreated = 0;

      for (const spec of plannedDates) {
        const cycleStatus =
          spec.dueDate < today ? 'closed' : spec.periodStart <= today ? 'open' : 'upcoming';

        const insertedCycle = await tx
          .insert(contributionCycles)
          .values({
            planId: plan.id,
            groupId,
            cycleNumber: spec.cycleNumber,
            periodStart: spec.periodStart,
            dueDate: spec.dueDate,
            expectedMemberCount: activeMembers.length,
            expectedTotalCents: activeMembers.length * amountCents,
            status: cycleStatus,
          })
          .onConflictDoNothing({
            target: [contributionCycles.planId, contributionCycles.cycleNumber],
          })
          .returning({ id: contributionCycles.id });

        if (insertedCycle.length > 0) {
          cyclesCreated += 1;
        }

        const [cycleRow] = await tx
          .select()
          .from(contributionCycles)
          .where(
            and(
              eq(contributionCycles.planId, plan.id),
              eq(contributionCycles.cycleNumber, spec.cycleNumber),
            ),
          )
          .limit(1);

        if (!cycleRow) continue;

        // Keep expected member count accurate when new members join
        await tx
          .update(contributionCycles)
          .set({
            expectedMemberCount: activeMembers.length,
            expectedTotalCents: activeMembers.length * amountCents,
            status: cycleStatus,
          })
          .where(eq(contributionCycles.id, cycleRow.id));

        for (const member of activeMembers) {
          const defaultStatus = spec.dueDate < today ? 'overdue' : 'pending';
          const inserted = await tx
            .insert(contributions)
            .values({
              cycleId: cycleRow.id,
              groupId,
              userId: member.userId,
              obligationCents: amountCents,
              paidCents: 0,
              status: defaultStatus,
            })
            .onConflictDoNothing({
              target: [contributions.cycleId, contributions.userId],
            })
            .returning({ id: contributions.id });

          if (inserted.length > 0) {
            obligationsCreated += 1;
          }
        }
      }

      // Mark past-due unpaid/partial obligations as overdue
      await tx
        .update(contributions)
        .set({ status: 'overdue', updatedAt: new Date() })
        .from(contributionCycles)
        .where(
          and(
            eq(contributions.cycleId, contributionCycles.id),
            eq(contributions.groupId, groupId),
            sql`${contributions.paidCents} < ${contributions.obligationCents}`,
            sql`${contributionCycles.dueDate} < ${today}`,
            inArray(contributions.status, ['pending', 'partial']),
          ),
        );

      await tx.insert(activityLogs).values({
        groupId,
        actorId: profileId,
        scope: 'group',
        eventType: 'schedule_generated',
        summary: `Synced contribution schedule (${cyclesCreated} new cycles, ${obligationsCreated} new obligations).`,
        payload: { cyclesCreated, obligationsCreated, totalCycles: plannedDates.length },
      });

      return { cyclesCreated, obligationsCreated, totalCycles: plannedDates.length };
    });
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database generate cycles failed:', error);
    throw new Error('Could not generate contribution schedule.', { cause: error });
  }
}

export async function getGroupContributionsData(
  groupId: string,
  profileId: string,
): Promise<{ cycles: CycleDto[]; contributions: ContributionRowDto[] }> {
  try {
    await requireActiveMember(groupId, profileId);

    const cycleRows = await db
      .select()
      .from(contributionCycles)
      .where(eq(contributionCycles.groupId, groupId))
      .orderBy(asc(contributionCycles.cycleNumber));

    const contribRows = await db
      .select({
        id: contributions.id,
        cycleId: contributions.cycleId,
        cycleNumber: contributionCycles.cycleNumber,
        dueDate: contributionCycles.dueDate,
        userId: contributions.userId,
        memberName: profiles.fullName,
        memberEmail: profiles.email,
        obligationCents: contributions.obligationCents,
        paidCents: contributions.paidCents,
        status: contributions.status,
        lastPaidAt: contributions.lastPaidAt,
      })
      .from(contributions)
      .innerJoin(contributionCycles, eq(contributions.cycleId, contributionCycles.id))
      .innerJoin(profiles, eq(contributions.userId, profiles.id))
      .where(eq(contributions.groupId, groupId))
      .orderBy(asc(contributionCycles.cycleNumber), asc(profiles.fullName));

    const collectedByCycle = new Map<string, number>();
    for (const row of contribRows) {
      collectedByCycle.set(
        row.cycleId,
        (collectedByCycle.get(row.cycleId) ?? 0) + Number(row.paidCents),
      );
    }

    return {
      cycles: cycleRows.map((c) => ({
        id: c.id,
        planId: c.planId,
        cycleNumber: c.cycleNumber,
        periodStart: c.periodStart,
        dueDate: c.dueDate,
        expectedMemberCount: c.expectedMemberCount,
        expectedTotalCents: Number(c.expectedTotalCents),
        collectedCents: collectedByCycle.get(c.id) ?? 0,
        status: c.status as CycleDto['status'],
      })),
      contributions: contribRows.map((r) => {
        const obligationCents = Number(r.obligationCents);
        const paidCents = Number(r.paidCents);
        return {
          id: r.id,
          cycleId: r.cycleId,
          cycleNumber: r.cycleNumber,
          dueDate: r.dueDate,
          userId: r.userId,
          memberName: r.memberName,
          memberEmail: r.memberEmail,
          obligationCents,
          paidCents,
          remainingCents: Math.max(0, obligationCents - paidCents),
          status: r.status as ContributionRowDto['status'],
          lastPaidAt: r.lastPaidAt?.toISOString() ?? null,
        };
      }),
    };
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database fetch contributions failed:', error);
    throw new Error('Could not load contribution schedule.', { cause: error });
  }
}

/**
 * Records a clearly-labelled SANDBOX payment test against a contribution obligation.
 * Always writes payment_transactions (environment='sandbox') + append-only financial_ledger (is_sandbox=true).
 */
export async function recordSandboxContributionPayment(
  groupId: string,
  contributionId: string,
  actorProfileId: string,
  input: { amountKes: number; phoneNumber?: string; note?: string },
) {
  try {
    const membership = await requireActiveMember(groupId, actorProfileId);
    requireManagerRole(membership.role);

    const amountCents = kesToCents(input.amountKes);
    if (amountCents <= 0) {
      throw new GroupDomainError('Payment amount must be greater than zero.', 400);
    }

    const phone =
      input.phoneNumber && input.phoneNumber.trim() !== ''
        ? normalizeKenyanPhone(input.phoneNumber)
        : '254700000000';
    if (!phone) {
      throw new GroupDomainError('Enter a valid Kenyan phone number (e.g. 0712 345 678).', 400);
    }

    return await db.transaction(async (tx) => {
      const [contrib] = await tx
        .select({
          id: contributions.id,
          groupId: contributions.groupId,
          userId: contributions.userId,
          obligationCents: contributions.obligationCents,
          paidCents: contributions.paidCents,
          dueDate: contributionCycles.dueDate,
        })
        .from(contributions)
        .innerJoin(contributionCycles, eq(contributions.cycleId, contributionCycles.id))
        .where(and(eq(contributions.id, contributionId), eq(contributions.groupId, groupId)))
        .limit(1);

      if (!contrib) {
        throw new GroupDomainError('Contribution obligation not found.', 404);
      }

      const [primaryAccount] = await tx
        .select({ id: groupFinancialAccounts.id })
        .from(groupFinancialAccounts)
        .where(
          and(
            eq(groupFinancialAccounts.groupId, groupId),
            eq(groupFinancialAccounts.isPrimary, true),
          ),
        )
        .limit(1);

      const reference = makeSandboxReference();
      const now = new Date();

      const [paymentTx] = await tx
        .insert(paymentTransactions)
        .values({
          contributionId: contrib.id,
          groupId,
          userId: contrib.userId,
          destinationAccountId: primaryAccount?.id ?? null,
          provider: 'mpesa_daraja',
          environment: 'sandbox',
          amountCents,
          phoneE164: phone,
          internalReference: reference,
          mpesaReceiptNumber: reference,
          status: 'completed',
          resultCode: 0,
          resultDesc: 'Sandbox test entry recorded by group manager',
          verifiedAt: now,
          callbackReceivedAt: now,
        })
        .returning();

      await tx.insert(financialLedger).values({
        groupId,
        accountId: primaryAccount?.id ?? null,
        contributionId: contrib.id,
        transactionId: paymentTx.id,
        entryType: 'contribution',
        direction: 'credit',
        amountCents,
        currency: 'KES',
        referenceCode: reference,
        isSandbox: true,
        notes: input.note?.trim() || 'Sandbox test contribution (partial/full test entry)',
        recordedBy: actorProfileId,
      });

      const newPaidCents = Number(contrib.paidCents) + amountCents;
      const newStatus = computeObligationStatus(
        newPaidCents,
        Number(contrib.obligationCents),
        contrib.dueDate,
      );

      await tx
        .update(contributions)
        .set({
          paidCents: newPaidCents,
          status: newStatus,
          lastPaidAt: now,
          updatedAt: now,
        })
        .where(eq(contributions.id, contrib.id));

      await tx.insert(activityLogs).values({
        groupId,
        actorId: actorProfileId,
        scope: 'group',
        eventType: 'sandbox_contribution_recorded',
        summary: `Recorded Sandbox test payment (${reference}) — status now ${newStatus}.`,
        payload: { amountCents, isSandbox: true, status: newStatus },
      });

      // Notify member respecting lock-screen privacy
      const [memberProfile] = await tx
        .select({ notificationPrefs: profiles.notificationPrefs })
        .from(profiles)
        .where(eq(profiles.id, contrib.userId))
        .limit(1);

      const hideAmounts = memberProfile?.notificationPrefs?.hideAmountsOnLockScreen ?? true;
      await tx.insert(notifications).values({
        userId: contrib.userId,
        groupId,
        type: 'contribution_paid',
        title: 'Sandbox contribution recorded',
        bodyPreview: hideAmounts
          ? `A Sandbox test payment (${reference}) was posted to your contribution ledger.`
          : `Sandbox test payment of KSh ${(amountCents / 100).toLocaleString('en-KE')} (${reference}) posted.`,
        metadata: { reference, isSandbox: true },
      });

      return { reference, newPaidCents, newStatus };
    });
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database sandbox payment failed:', error);
    throw new Error('Could not record Sandbox contribution.', { cause: error });
  }
}

export async function getGroupLedger(
  groupId: string,
  profileId: string,
): Promise<{ ledgerBalanceCents: number; entries: LedgerEntryDto[] }> {
  try {
    await requireActiveMember(groupId, profileId);

    const rows = await db
      .select({
        id: financialLedger.id,
        groupId: financialLedger.groupId,
        contributionId: financialLedger.contributionId,
        transactionId: financialLedger.transactionId,
        entryType: financialLedger.entryType,
        direction: financialLedger.direction,
        amountCents: financialLedger.amountCents,
        currency: financialLedger.currency,
        referenceCode: financialLedger.referenceCode,
        reversesEntryId: financialLedger.reversesEntryId,
        isSandbox: financialLedger.isSandbox,
        notes: financialLedger.notes,
        recordedByName: profiles.fullName,
        createdAt: financialLedger.createdAt,
      })
      .from(financialLedger)
      .leftJoin(profiles, eq(financialLedger.recordedBy, profiles.id))
      .where(eq(financialLedger.groupId, groupId))
      .orderBy(asc(financialLedger.createdAt));

    const reversedIds = new Set<string>();
    for (const row of rows) {
      if (row.reversesEntryId) reversedIds.add(row.reversesEntryId);
    }

    let running = 0;
    const withBalance: LedgerEntryDto[] = rows.map((r) => {
      const amountCents = Number(r.amountCents);
      running += r.direction === 'credit' ? amountCents : -amountCents;
      return {
        id: r.id,
        groupId: r.groupId,
        contributionId: r.contributionId,
        transactionId: r.transactionId,
        entryType: r.entryType as LedgerEntryDto['entryType'],
        direction: r.direction as LedgerEntryDto['direction'],
        amountCents,
        runningBalanceCents: running,
        currency: r.currency,
        referenceCode: r.referenceCode,
        reversesEntryId: r.reversesEntryId,
        alreadyReversed: reversedIds.has(r.id),
        isSandbox: r.isSandbox,
        notes: r.notes,
        recordedByName: r.recordedByName,
        createdAt: r.createdAt.toISOString(),
      };
    });

    return {
      ledgerBalanceCents: running,
      entries: withBalance.reverse(), // newest first for UI display
    };
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database fetch ledger failed:', error);
    throw new Error('Could not load financial ledger.', { cause: error });
  }
}

export async function reverseLedgerEntry(
  groupId: string,
  entryId: string,
  actorProfileId: string,
  reason: string,
) {
  try {
    const membership = await requireActiveMember(groupId, actorProfileId);
    requireManagerRole(membership.role);

    return await db.transaction(async (tx) => {
      const [original] = await tx
        .select()
        .from(financialLedger)
        .where(and(eq(financialLedger.id, entryId), eq(financialLedger.groupId, groupId)))
        .limit(1);

      if (!original) {
        throw new GroupDomainError('Ledger entry not found.', 404);
      }
      if (original.entryType === 'reversal') {
        throw new GroupDomainError('Cannot reverse a compensating reversal entry.', 400);
      }

      const [existingReversal] = await tx
        .select({ id: financialLedger.id })
        .from(financialLedger)
        .where(eq(financialLedger.reversesEntryId, original.id))
        .limit(1);

      if (existingReversal) {
        throw new GroupDomainError('This ledger entry has already been reversed.', 409);
      }

      const oppositeDirection = original.direction === 'credit' ? 'debit' : 'credit';
      const reversalRef = `REV-${original.referenceCode}`;

      const [reversal] = await tx
        .insert(financialLedger)
        .values({
          groupId,
          accountId: original.accountId,
          contributionId: original.contributionId,
          transactionId: null, // keep unique constraint on original tx intact
          entryType: 'reversal',
          direction: oppositeDirection,
          amountCents: original.amountCents,
          currency: original.currency,
          referenceCode: reversalRef,
          reversesEntryId: original.id,
          isSandbox: original.isSandbox,
          notes: `Reversal of ${original.referenceCode}: ${reason}`,
          recordedBy: actorProfileId,
        })
        .returning();

      if (original.contributionId && original.entryType === 'contribution') {
        const [contrib] = await tx
          .select({
            id: contributions.id,
            paidCents: contributions.paidCents,
            obligationCents: contributions.obligationCents,
            dueDate: contributionCycles.dueDate,
          })
          .from(contributions)
          .innerJoin(contributionCycles, eq(contributions.cycleId, contributionCycles.id))
          .where(eq(contributions.id, original.contributionId))
          .limit(1);

        if (contrib) {
          const nextPaid = Math.max(0, Number(contrib.paidCents) - Number(original.amountCents));
          const nextStatus = computeObligationStatus(
            nextPaid,
            Number(contrib.obligationCents),
            contrib.dueDate,
          );
          await tx
            .update(contributions)
            .set({ paidCents: nextPaid, status: nextStatus, updatedAt: new Date() })
            .where(eq(contributions.id, contrib.id));
        }
      }

      await tx.insert(activityLogs).values({
        groupId,
        actorId: actorProfileId,
        scope: 'group',
        eventType: 'ledger_reversal',
        summary: `Posted compensating reversal ${reversalRef} for ${original.referenceCode}.`,
        payload: { originalEntryId: original.id, reversalEntryId: reversal.id },
      });

      return reversal;
    });
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database ledger reversal failed:', error);
    throw new Error('Could not post compensating reversal.', { cause: error });
  }
}

export async function listUserTransactions(profileId: string): Promise<PaymentTransactionDto[]> {
  try {
    const memberGroups = await db
      .select({ groupId: groupMembers.groupId })
      .from(groupMembers)
      .where(and(eq(groupMembers.userId, profileId), eq(groupMembers.status, 'active')));

    if (memberGroups.length === 0) return [];
    const groupIds = memberGroups.map((g) => g.groupId);

    const rows = await db
      .select({
        id: paymentTransactions.id,
        groupId: paymentTransactions.groupId,
        groupName: savingsGroups.name,
        contributionId: paymentTransactions.contributionId,
        userId: paymentTransactions.userId,
        memberName: profiles.fullName,
        provider: paymentTransactions.provider,
        environment: paymentTransactions.environment,
        amountCents: paymentTransactions.amountCents,
        phoneE164: paymentTransactions.phoneE164,
        internalReference: paymentTransactions.internalReference,
        mpesaReceiptNumber: paymentTransactions.mpesaReceiptNumber,
        status: paymentTransactions.status,
        resultDesc: paymentTransactions.resultDesc,
        createdAt: paymentTransactions.createdAt,
      })
      .from(paymentTransactions)
      .innerJoin(savingsGroups, eq(paymentTransactions.groupId, savingsGroups.id))
      .innerJoin(profiles, eq(paymentTransactions.userId, profiles.id))
      .where(inArray(paymentTransactions.groupId, groupIds))
      .orderBy(desc(paymentTransactions.createdAt))
      .limit(100);

    return rows.map((r) => ({
      ...r,
      amountCents: Number(r.amountCents),
      environment: r.environment as PaymentTransactionDto['environment'],
      status: r.status as PaymentTransactionDto['status'],
      createdAt: r.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error('Database list transactions failed:', error);
    throw new Error('Could not load transactions.', { cause: error });
  }
}

export async function getGroupReconciliations(
  groupId: string,
  profileId: string,
): Promise<ReconciliationDto[]> {
  try {
    await requireActiveMember(groupId, profileId);

    const rows = await db
      .select({
        id: accountReconciliations.id,
        accountId: accountReconciliations.accountId,
        accountLabel: groupFinancialAccounts.accountLabel,
        reconciledByName: profiles.fullName,
        periodEnd: accountReconciliations.periodEnd,
        ledgerBalanceCents: accountReconciliations.ledgerBalanceCents,
        externalBalanceCents: accountReconciliations.externalBalanceCents,
        discrepancyCents: accountReconciliations.discrepancyCents,
        status: accountReconciliations.status,
        notes: accountReconciliations.notes,
        createdAt: accountReconciliations.createdAt,
      })
      .from(accountReconciliations)
      .innerJoin(
        groupFinancialAccounts,
        eq(accountReconciliations.accountId, groupFinancialAccounts.id),
      )
      .innerJoin(profiles, eq(accountReconciliations.reconciledBy, profiles.id))
      .where(eq(accountReconciliations.groupId, groupId))
      .orderBy(desc(accountReconciliations.createdAt))
      .limit(50);

    return rows.map((r) => ({
      ...r,
      ledgerBalanceCents: Number(r.ledgerBalanceCents),
      externalBalanceCents: Number(r.externalBalanceCents),
      discrepancyCents: Number(r.discrepancyCents),
      status: r.status as ReconciliationDto['status'],
      createdAt: r.createdAt.toISOString(),
    }));
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database fetch reconciliations failed:', error);
    throw new Error('Could not load reconciliations.', { cause: error });
  }
}

export async function createGroupReconciliation(
  groupId: string,
  actorProfileId: string,
  input: { accountId: string; periodEnd: string; externalBalanceKes: number; notes?: string },
) {
  try {
    const membership = await requireActiveMember(groupId, actorProfileId);
    requireManagerRole(membership.role);

    const [account] = await txSelectAccount(groupId, input.accountId);
    if (!account) {
      throw new GroupDomainError('Selected destination account does not belong to this group.', 404);
    }

    const externalBalanceCents = kesToCents(input.externalBalanceKes);

    return await db.transaction(async (tx) => {
      const [agg] = await tx
        .select({
          netCents: sql<string>`COALESCE(SUM(CASE WHEN ${financialLedger.direction} = 'credit' THEN ${financialLedger.amountCents} ELSE -${financialLedger.amountCents} END), 0)`,
        })
        .from(financialLedger)
        .where(eq(financialLedger.groupId, groupId));

      const ledgerBalanceCents = Number(agg?.netCents ?? 0);
      const discrepancyCents = externalBalanceCents - ledgerBalanceCents;
      const status = discrepancyCents === 0 ? 'matched' : 'discrepancy';

      const [created] = await tx
        .insert(accountReconciliations)
        .values({
          groupId,
          accountId: input.accountId,
          reconciledBy: actorProfileId,
          periodEnd: input.periodEnd,
          ledgerBalanceCents,
          externalBalanceCents,
          discrepancyCents,
          status,
          notes: input.notes?.trim() || null,
        })
        .returning();

      await tx.insert(activityLogs).values({
        groupId,
        actorId: actorProfileId,
        scope: 'group',
        eventType: status === 'matched' ? 'reconciliation_matched' : 'reconciliation_discrepancy',
        summary:
          status === 'matched'
            ? `Reconciliation for ${input.periodEnd} matched external account balance.`
            : `Reconciliation discrepancy detected for ${input.periodEnd}.`,
        payload: { reconciliationId: created.id, discrepancyCents },
      });

      return created;
    });
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database create reconciliation failed:', error);
    throw new Error('Could not record reconciliation.', { cause: error });
  }
}

async function txSelectAccount(groupId: string, accountId: string) {
  return db
    .select({ id: groupFinancialAccounts.id })
    .from(groupFinancialAccounts)
    .where(and(eq(groupFinancialAccounts.id, accountId), eq(groupFinancialAccounts.groupId, groupId)))
    .limit(1);
}

export async function resolveReconciliation(
  groupId: string,
  reconciliationId: string,
  actorProfileId: string,
  notes: string,
) {
  try {
    const membership = await requireActiveMember(groupId, actorProfileId);
    requireManagerRole(membership.role);

    const [updated] = await db
      .update(accountReconciliations)
      .set({ status: 'resolved', notes })
      .where(
        and(
          eq(accountReconciliations.id, reconciliationId),
          eq(accountReconciliations.groupId, groupId),
          eq(accountReconciliations.status, 'discrepancy'),
        ),
      )
      .returning();

    if (!updated) {
      throw new GroupDomainError('Discrepancy record not found or already resolved.', 404);
    }

    await db.insert(activityLogs).values({
      groupId,
      actorId: actorProfileId,
      scope: 'group',
      eventType: 'reconciliation_resolved',
      summary: `Resolved reconciliation discrepancy for ${updated.periodEnd}.`,
    });

    return updated;
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database resolve reconciliation failed:', error);
    throw new Error('Could not resolve discrepancy.', { cause: error });
  }
}
