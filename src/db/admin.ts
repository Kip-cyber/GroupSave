import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  accountReconciliations,
  activityLogs,
  groupFinancialAccounts,
  paymentTransactions,
  profiles,
  savingsGroups,
  withdrawalRequests,
} from './schema.ts';
import { GroupDomainError } from './groups.ts';
import type { AdminOverviewExpandedDto } from '../shared/withdrawals.ts';

export async function getExpandedAdminOverview(
  auditScope?: 'group' | 'platform' | 'security',
): Promise<AdminOverviewExpandedDto> {
  try {
    const [{ totalUsers }] = await db.select({ totalUsers: count() }).from(profiles);
    const [{ suspendedUsers }] = await db
      .select({ suspendedUsers: count() })
      .from(profiles)
      .where(eq(profiles.accountStatus, 'suspended'));
    const [{ totalGroups }] = await db.select({ totalGroups: count() }).from(savingsGroups);
    const [{ activeGroups }] = await db
      .select({ activeGroups: count() })
      .from(savingsGroups)
      .where(eq(savingsGroups.status, 'active'));
    const [{ totalTransactions }] = await db
      .select({ totalTransactions: count() })
      .from(paymentTransactions);
    const [{ completedTransactions }] = await db
      .select({ completedTransactions: count() })
      .from(paymentTransactions)
      .where(eq(paymentTransactions.status, 'completed'));
    const [{ failedTransactions }] = await db
      .select({ failedTransactions: count() })
      .from(paymentTransactions)
      .where(inArray(paymentTransactions.status, ['failed', 'cancelled', 'timeout']));
    const [{ openDiscrepancies }] = await db
      .select({ openDiscrepancies: count() })
      .from(accountReconciliations)
      .where(eq(accountReconciliations.status, 'discrepancy'));
    const [{ pendingWithdrawals }] = await db
      .select({ pendingWithdrawals: count() })
      .from(withdrawalRequests)
      .where(inArray(withdrawalRequests.status, ['pending', 'approved']));

    const [volAgg] = await db
      .select({
        sandboxVol: sql<string>`COALESCE(SUM(CASE WHEN ${paymentTransactions.environment} = 'sandbox' AND ${paymentTransactions.status} = 'completed' THEN ${paymentTransactions.amountCents} ELSE 0 END), 0)`,
        liveVol: sql<string>`COALESCE(SUM(CASE WHEN ${paymentTransactions.environment} = 'production' AND ${paymentTransactions.status} = 'completed' THEN ${paymentTransactions.amountCents} ELSE 0 END), 0)`,
      })
      .from(paymentTransactions);

    // Users list with group membership count
    const userRows = await db
      .select({
        id: profiles.id,
        fullName: profiles.fullName,
        email: profiles.email,
        phoneE164: profiles.phoneE164,
        platformRole: profiles.platformRole,
        accountStatus: profiles.accountStatus,
        createdAt: profiles.createdAt,
        groupCount: sql<string>`(SELECT COUNT(*) FROM group_members gm WHERE gm.user_id = ${profiles.id} AND gm.status = 'active')`,
      })
      .from(profiles)
      .orderBy(desc(profiles.createdAt))
      .limit(50);

    // Groups monitoring (read-only)
    const groupRows = await db
      .select({
        id: savingsGroups.id,
        name: savingsGroups.name,
        status: savingsGroups.status,
        memberLimit: savingsGroups.memberLimit,
        createdAt: savingsGroups.createdAt,
        activeMemberCount: sql<string>`(SELECT COUNT(*) FROM group_members gm WHERE gm.group_id = ${savingsGroups.id} AND gm.status = 'active')`,
        verifiedAccountCount: sql<string>`(SELECT COUNT(*) FROM group_financial_accounts gfa WHERE gfa.group_id = ${savingsGroups.id} AND gfa.verification_status = 'verified')`,
        ledgerNetCents: sql<string>`(SELECT COALESCE(SUM(CASE WHEN fl.direction = 'credit' THEN fl.amount_cents ELSE -fl.amount_cents END), 0) FROM financial_ledger fl WHERE fl.group_id = ${savingsGroups.id})`,
        openDiscrepancyCount: sql<string>`(SELECT COUNT(*) FROM account_reconciliations ar WHERE ar.group_id = ${savingsGroups.id} AND ar.status = 'discrepancy')`,
      })
      .from(savingsGroups)
      .orderBy(desc(savingsGroups.createdAt))
      .limit(50);

    // Transactions monitoring (read-only)
    const txRows = await db
      .select({
        id: paymentTransactions.id,
        internalReference: paymentTransactions.internalReference,
        groupName: savingsGroups.name,
        userName: profiles.fullName,
        environment: paymentTransactions.environment,
        amountCents: paymentTransactions.amountCents,
        status: paymentTransactions.status,
        mpesaReceiptNumber: paymentTransactions.mpesaReceiptNumber,
        createdAt: paymentTransactions.createdAt,
      })
      .from(paymentTransactions)
      .innerJoin(savingsGroups, eq(paymentTransactions.groupId, savingsGroups.id))
      .innerJoin(profiles, eq(paymentTransactions.userId, profiles.id))
      .orderBy(desc(paymentTransactions.createdAt))
      .limit(50);

    // Discrepancies list
    const discRows = await db
      .select({
        id: accountReconciliations.id,
        groupName: savingsGroups.name,
        accountLabel: groupFinancialAccounts.accountLabel,
        periodEnd: accountReconciliations.periodEnd,
        ledgerBalanceCents: accountReconciliations.ledgerBalanceCents,
        externalBalanceCents: accountReconciliations.externalBalanceCents,
        discrepancyCents: accountReconciliations.discrepancyCents,
        status: accountReconciliations.status,
        notes: accountReconciliations.notes,
        createdAt: accountReconciliations.createdAt,
      })
      .from(accountReconciliations)
      .innerJoin(savingsGroups, eq(accountReconciliations.groupId, savingsGroups.id))
      .innerJoin(
        groupFinancialAccounts,
        eq(accountReconciliations.accountId, groupFinancialAccounts.id),
      )
      .orderBy(desc(accountReconciliations.createdAt))
      .limit(50);

    // Audit logs (read-only, optional scope filter)
    const auditQuery = db
      .select({
        id: activityLogs.id,
        scope: activityLogs.scope,
        eventType: activityLogs.eventType,
        summary: activityLogs.summary,
        groupName: savingsGroups.name,
        actorName: profiles.fullName,
        createdAt: activityLogs.createdAt,
      })
      .from(activityLogs)
      .leftJoin(savingsGroups, eq(activityLogs.groupId, savingsGroups.id))
      .leftJoin(profiles, eq(activityLogs.actorId, profiles.id));

    const auditRows = auditScope
      ? await auditQuery
          .where(eq(activityLogs.scope, auditScope))
          .orderBy(desc(activityLogs.createdAt))
          .limit(60)
      : await auditQuery.orderBy(desc(activityLogs.createdAt)).limit(60);

    return {
      metrics: {
        totalUsers: Number(totalUsers),
        suspendedUsers: Number(suspendedUsers),
        totalGroups: Number(totalGroups),
        activeGroups: Number(activeGroups),
        totalTransactions: Number(totalTransactions),
        completedTransactions: Number(completedTransactions),
        failedTransactions: Number(failedTransactions),
        openDiscrepancies: Number(openDiscrepancies),
        pendingWithdrawals: Number(pendingWithdrawals),
        totalSandboxVolumeCents: Number(volAgg?.sandboxVol ?? 0),
        totalLiveVolumeCents: Number(volAgg?.liveVol ?? 0),
      },
      users: userRows.map((u) => ({
        id: u.id,
        fullName: u.fullName,
        email: u.email,
        phoneE164: u.phoneE164,
        platformRole: u.platformRole as 'user' | 'platform_admin',
        accountStatus: u.accountStatus as 'active' | 'suspended' | 'pending_deletion',
        groupCount: Number(u.groupCount ?? 0),
        createdAt: u.createdAt.toISOString(),
      })),
      groups: groupRows.map((g) => ({
        id: g.id,
        name: g.name,
        status: g.status,
        memberLimit: g.memberLimit,
        activeMemberCount: Number(g.activeMemberCount ?? 0),
        verifiedAccountCount: Number(g.verifiedAccountCount ?? 0),
        ledgerNetCents: Number(g.ledgerNetCents ?? 0),
        openDiscrepancyCount: Number(g.openDiscrepancyCount ?? 0),
        createdAt: g.createdAt.toISOString(),
      })),
      transactions: txRows.map((t) => ({
        id: t.id,
        internalReference: t.internalReference,
        groupName: t.groupName,
        userName: t.userName,
        environment: t.environment as 'sandbox' | 'production',
        amountCents: Number(t.amountCents),
        status: t.status,
        mpesaReceiptNumber: t.mpesaReceiptNumber,
        createdAt: t.createdAt.toISOString(),
      })),
      discrepancies: discRows.map((d) => ({
        id: d.id,
        groupName: d.groupName,
        accountLabel: d.accountLabel,
        periodEnd: d.periodEnd,
        ledgerBalanceCents: Number(d.ledgerBalanceCents),
        externalBalanceCents: Number(d.externalBalanceCents),
        discrepancyCents: Number(d.discrepancyCents),
        status: d.status as 'matched' | 'discrepancy' | 'resolved',
        notes: d.notes,
        createdAt: d.createdAt.toISOString(),
      })),
      auditLogs: auditRows.map((l) => ({
        id: l.id,
        scope: l.scope as 'group' | 'platform' | 'security',
        eventType: l.eventType,
        summary: l.summary,
        groupName: l.groupName ?? null,
        actorName: l.actorName ?? null,
        createdAt: l.createdAt.toISOString(),
      })),
    };
  } catch (error) {
    console.error('Database expanded admin overview failed:', error);
    throw new Error('Could not load platform administration data.', { cause: error });
  }
}

export async function updateUserAccountStatusByAdmin(
  adminProfileId: string,
  targetUserId: string,
  newStatus: 'active' | 'suspended',
  reason: string,
) {
  try {
    if (adminProfileId === targetUserId) {
      throw new GroupDomainError('You cannot suspend or alter your own administrator account.', 400);
    }

    return await db.transaction(async (tx) => {
      const [target] = await tx
        .select()
        .from(profiles)
        .where(eq(profiles.id, targetUserId))
        .limit(1);

      if (!target) {
        throw new GroupDomainError('Account not found.', 404);
      }

      if (target.platformRole === 'platform_admin') {
        throw new GroupDomainError('Platform administrator accounts cannot be suspended from this console.', 403);
      }

      const previousStatus = target.accountStatus;
      const [updated] = await tx
        .update(profiles)
        .set({ accountStatus: newStatus, updatedAt: new Date() })
        .where(and(eq(profiles.id, targetUserId), eq(profiles.platformRole, 'user')))
        .returning();

      await tx.insert(activityLogs).values({
        actorId: adminProfileId,
        scope: 'security',
        eventType: newStatus === 'suspended' ? 'admin_user_suspended' : 'admin_user_reactivated',
        summary:
          newStatus === 'suspended'
            ? `Platform administrator suspended account ${target.email}.`
            : `Platform administrator reactivated account ${target.email}.`,
        payload: {
          targetUserId,
          previousStatus,
          newStatus,
          reason: reason.trim(),
        },
      });

      return updated;
    });
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database admin user status update failed:', error);
    throw new Error('Could not update account status.', { cause: error });
  }
}
