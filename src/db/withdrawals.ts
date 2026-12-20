import crypto from 'node:crypto';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  accountReconciliations,
  activityLogs,
  financialLedger,
  groupFinancialAccounts,
  groupMembers,
  notifications,
  profiles,
  savingsGroups,
  withdrawalApprovals,
  withdrawalRequests,
  withdrawalRules,
} from './schema.ts';
import { GroupDomainError } from './groups.ts';
import { kesToCents } from '../shared/groups.ts';
import { formatKes } from '../shared/format.ts';
import type {
  ApprovalModel,
  GroupBalanceBreakdownDto,
  WithdrawalApprovalDto,
  WithdrawalOverviewDto,
  WithdrawalRequestDto,
  WithdrawalRequestStatus,
  WithdrawalRuleDto,
} from '../shared/withdrawals.ts';

type DbExecutor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

function computeRequiredApprovals(
  rule: {
    approvalModel: string;
    thresholdPercent: number | null;
    minApprovers: number | null;
  },
  activeMemberCount: number,
  activeAdminCount: number,
): { eligibleVoterCount: number; requiredApprovals: number } {
  const minFloor = Math.max(1, rule.minApprovers ?? 1);
  if (rule.approvalModel === 'admin_only') {
    const eligible = Math.max(1, activeAdminCount);
    return { eligibleVoterCount: eligible, requiredApprovals: Math.min(minFloor, eligible) };
  }
  const eligible = Math.max(1, activeMemberCount);
  if (rule.approvalModel === 'unanimous') {
    return { eligibleVoterCount: eligible, requiredApprovals: eligible };
  }
  if (rule.approvalModel === 'majority') {
    const majority = Math.floor(eligible / 2) + 1;
    return { eligibleVoterCount: eligible, requiredApprovals: Math.min(eligible, Math.max(minFloor, majority)) };
  }
  // threshold
  const pct = Math.min(100, Math.max(1, rule.thresholdPercent ?? 60));
  const needed = Math.ceil((eligible * pct) / 100);
  return { eligibleVoterCount: eligible, requiredApprovals: Math.min(eligible, Math.max(minFloor, needed)) };
}

function makeWithdrawalReference(isSandbox: boolean): string {
  const prefix = isSandbox ? 'SBX-WDL' : 'WDL';
  const stamp = Date.now().toString(36).toUpperCase();
  const code = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `${prefix}-${stamp}-${code}`;
}

async function requireActiveMember(groupId: string, profileId: string) {
  const [membership] = await db
    .select()
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, profileId)))
    .limit(1);

  if (!membership || membership.status !== 'active') {
    throw new GroupDomainError('Only active group members can access withdrawals.', 403);
  }
  return membership;
}

async function getGroupBalanceBreakdown(
  executor: DbExecutor,
  groupId: string,
): Promise<GroupBalanceBreakdownDto> {
  const [ledgerAgg] = await executor
    .select({
      netCents: sql<string>`COALESCE(SUM(CASE WHEN ${financialLedger.direction} = 'credit' THEN ${financialLedger.amountCents} ELSE -${financialLedger.amountCents} END), 0)`,
    })
    .from(financialLedger)
    .where(eq(financialLedger.groupId, groupId));

  const [reservedAgg] = await executor
    .select({
      reservedCents: sql<string>`COALESCE(SUM(${withdrawalRequests.amountCents}), 0)`,
    })
    .from(withdrawalRequests)
    .where(
      and(
        eq(withdrawalRequests.groupId, groupId),
        inArray(withdrawalRequests.status, ['pending', 'approved']),
      ),
    );

  const [discAgg] = await executor
    .select({
      cnt: sql<string>`COUNT(*)`,
    })
    .from(accountReconciliations)
    .where(
      and(
        eq(accountReconciliations.groupId, groupId),
        eq(accountReconciliations.status, 'discrepancy'),
      ),
    );

  const ledgerBalanceCents = Number(ledgerAgg?.netCents ?? 0);
  const reservedCents = Number(reservedAgg?.reservedCents ?? 0);
  const availableBalanceCents = Math.max(0, ledgerBalanceCents - reservedCents);

  return {
    ledgerBalanceCents,
    reservedCents,
    availableBalanceCents,
    openDiscrepancyCount: Number(discAgg?.cnt ?? 0),
  };
}

async function notifyActiveGroupMembers(
  executor: DbExecutor,
  groupId: string,
  excludeProfileId: string | null,
  title: string,
  amountCents: number | null,
  plainSummary: string,
  metadata: Record<string, unknown>,
) {
  const recipients = await executor
    .select({
      userId: groupMembers.userId,
      prefs: profiles.notificationPrefs,
    })
    .from(groupMembers)
    .innerJoin(profiles, eq(groupMembers.userId, profiles.id))
    .where(
      excludeProfileId
        ? and(
            eq(groupMembers.groupId, groupId),
            eq(groupMembers.status, 'active'),
            ne(groupMembers.userId, excludeProfileId),
          )
        : and(eq(groupMembers.groupId, groupId), eq(groupMembers.status, 'active')),
    );

  for (const r of recipients) {
    if (!r.prefs?.withdrawals) continue;
    const hideAmounts = Boolean(r.prefs?.hideAmountsOnLockScreen);
    const bodyPreview =
      amountCents !== null && !hideAmounts
        ? `${plainSummary} Amount: ${formatKes(amountCents)}.`
        : `${plainSummary} Open GroupSave for full details.`;

    await executor.insert(notifications).values({
      userId: r.userId,
      groupId,
      type: 'withdrawal',
      title,
      bodyPreview,
      metadata,
    });
  }
}

export async function getGroupWithdrawalsOverview(
  groupId: string,
  profileId: string,
): Promise<WithdrawalOverviewDto> {
  try {
    const membership = await requireActiveMember(groupId, profileId);

    const ruleRows = await db
      .select({
        id: withdrawalRules.id,
        groupId: withdrawalRules.groupId,
        version: withdrawalRules.version,
        approvalModel: withdrawalRules.approvalModel,
        thresholdPercent: withdrawalRules.thresholdPercent,
        minApprovers: withdrawalRules.minApprovers,
        effectiveFrom: withdrawalRules.effectiveFrom,
        createdByName: profiles.fullName,
        createdAt: withdrawalRules.createdAt,
      })
      .from(withdrawalRules)
      .innerJoin(profiles, eq(withdrawalRules.createdBy, profiles.id))
      .where(eq(withdrawalRules.groupId, groupId))
      .orderBy(desc(withdrawalRules.version));

    const ruleHistory: WithdrawalRuleDto[] = ruleRows.map((r) => ({
      id: r.id,
      groupId: r.groupId,
      version: r.version,
      approvalModel: r.approvalModel as ApprovalModel,
      thresholdPercent: r.thresholdPercent,
      minApprovers: r.minApprovers,
      effectiveFrom: r.effectiveFrom.toISOString(),
      createdByName: r.createdByName,
      createdAt: r.createdAt.toISOString(),
    }));

    const activeRule = ruleHistory[0] ?? null;
    const balance = await getGroupBalanceBreakdown(db, groupId);

    const memberCounts = await db
      .select({
        role: groupMembers.role,
      })
      .from(groupMembers)
      .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.status, 'active')));

    const activeMemberCount = memberCounts.length;
    const activeAdminCount = memberCounts.filter((m) => m.role === 'admin').length;

    const reqRows = await db
      .select({
        id: withdrawalRequests.id,
        groupId: withdrawalRequests.groupId,
        ruleVersionId: withdrawalRequests.ruleVersionId,
        ruleVersion: withdrawalRules.version,
        ruleModel: withdrawalRules.approvalModel,
        ruleThresholdPercent: withdrawalRules.thresholdPercent,
        ruleMinApprovers: withdrawalRules.minApprovers,
        requestedBy: withdrawalRequests.requestedBy,
        requestedByName: profiles.fullName,
        destinationAccountId: withdrawalRequests.destinationAccountId,
        destinationAccountLabel: groupFinancialAccounts.accountLabel,
        destinationAccountProvider: groupFinancialAccounts.provider,
        destinationIsSandbox: groupFinancialAccounts.isSandbox,
        amountCents: withdrawalRequests.amountCents,
        reason: withdrawalRequests.reason,
        status: withdrawalRequests.status,
        paymentReference: withdrawalRequests.paymentReference,
        executedAt: withdrawalRequests.executedAt,
        createdAt: withdrawalRequests.createdAt,
      })
      .from(withdrawalRequests)
      .innerJoin(withdrawalRules, eq(withdrawalRequests.ruleVersionId, withdrawalRules.id))
      .innerJoin(profiles, eq(withdrawalRequests.requestedBy, profiles.id))
      .innerJoin(
        groupFinancialAccounts,
        eq(withdrawalRequests.destinationAccountId, groupFinancialAccounts.id),
      )
      .where(eq(withdrawalRequests.groupId, groupId))
      .orderBy(desc(withdrawalRequests.createdAt))
      .limit(50);

    const reqIds = reqRows.map((r) => r.id);
    const approvalsMap = new Map<string, WithdrawalApprovalDto[]>();

    if (reqIds.length > 0) {
      const approvalRows = await db
        .select({
          id: withdrawalApprovals.id,
          withdrawalRequestId: withdrawalApprovals.withdrawalRequestId,
          approverId: withdrawalApprovals.approverId,
          approverName: profiles.fullName,
          decision: withdrawalApprovals.decision,
          comment: withdrawalApprovals.comment,
          decidedAt: withdrawalApprovals.decidedAt,
        })
        .from(withdrawalApprovals)
        .innerJoin(profiles, eq(withdrawalApprovals.approverId, profiles.id))
        .where(inArray(withdrawalApprovals.withdrawalRequestId, reqIds))
        .orderBy(desc(withdrawalApprovals.decidedAt));

      for (const row of approvalRows) {
        const list = approvalsMap.get(row.withdrawalRequestId) ?? [];
        list.push({
          id: row.id,
          approverId: row.approverId,
          approverName: row.approverName,
          decision: row.decision as 'approve' | 'reject',
          comment: row.comment,
          decidedAt: row.decidedAt.toISOString(),
        });
        approvalsMap.set(row.withdrawalRequestId, list);
      }
    }

    const isManager = membership.role === 'admin' || membership.role === 'treasurer';
    const isAdmin = membership.role === 'admin';

    const requests: WithdrawalRequestDto[] = reqRows.map((r) => {
      const approvals = approvalsMap.get(r.id) ?? [];
      const approveCount = approvals.filter((a) => a.decision === 'approve').length;
      const rejectCount = approvals.filter((a) => a.decision === 'reject').length;
      const myApproval = approvals.find((a) => a.approverId === profileId) ?? null;

      const { eligibleVoterCount, requiredApprovals } = computeRequiredApprovals(
        {
          approvalModel: r.ruleModel,
          thresholdPercent: r.ruleThresholdPercent,
          minApprovers: r.ruleMinApprovers,
        },
        activeMemberCount,
        activeAdminCount,
      );

      const eligibleRoleToVote = r.ruleModel === 'admin_only' ? isAdmin : true;

      return {
        id: r.id,
        groupId: r.groupId,
        ruleVersionId: r.ruleVersionId,
        ruleVersion: r.ruleVersion,
        ruleModel: r.ruleModel as ApprovalModel,
        ruleThresholdPercent: r.ruleThresholdPercent,
        ruleMinApprovers: r.ruleMinApprovers,
        requestedBy: r.requestedBy,
        requestedByName: r.requestedByName,
        destinationAccountId: r.destinationAccountId,
        destinationAccountLabel: r.destinationAccountLabel,
        destinationAccountProvider: r.destinationAccountProvider,
        destinationIsSandbox: r.destinationIsSandbox,
        amountCents: Number(r.amountCents),
        reason: r.reason,
        status: r.status as WithdrawalRequestStatus,
        paymentReference: r.paymentReference,
        executedAt: r.executedAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
        approvals,
        approveCount,
        rejectCount,
        eligibleVoterCount,
        requiredApprovals,
        currentUserVote: myApproval ? myApproval.decision : null,
        canCurrentUserVote: r.status === 'pending' && eligibleRoleToVote && !myApproval,
        canCurrentUserCancel:
          (r.status === 'pending' || r.status === 'approved') &&
          (r.requestedBy === profileId || isAdmin),
        canCurrentUserExecute:
          r.status === 'approved' && isManager && balance.openDiscrepancyCount === 0,
      };
    });

    const canRequestWithdrawal =
      Boolean(activeRule) && (activeRule?.approvalModel === 'admin_only' ? isManager : true);

    return {
      activeRule,
      ruleHistory,
      balance,
      activeMemberCount,
      activeAdminCount,
      canRequestWithdrawal,
      requests,
    };
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database load withdrawals overview failed:', error);
    throw new Error('Could not load group withdrawals.', { cause: error });
  }
}

export async function createWithdrawalRuleVersion(
  groupId: string,
  actorProfileId: string,
  input: {
    approvalModel: ApprovalModel;
    thresholdPercent?: number | null;
    minApprovers?: number | null;
  },
) {
  try {
    const membership = await requireActiveMember(groupId, actorProfileId);
    if (membership.role !== 'admin') {
      throw new GroupDomainError('Only group administrators can change withdrawal rules.', 403);
    }

    return await db.transaction(async (tx) => {
      const [maxRow] = await tx
        .select({
          maxVer: sql<string>`COALESCE(MAX(${withdrawalRules.version}), 0)`,
        })
        .from(withdrawalRules)
        .where(eq(withdrawalRules.groupId, groupId));

      const nextVersion = Number(maxRow?.maxVer ?? 0) + 1;
      const thresholdPercent =
        input.approvalModel === 'threshold' ? Math.min(100, Math.max(1, input.thresholdPercent ?? 60)) : null;
      const minApprovers =
        input.minApprovers && input.minApprovers >= 1 ? Math.floor(input.minApprovers) : 1;

      const [created] = await tx
        .insert(withdrawalRules)
        .values({
          groupId,
          version: nextVersion,
          approvalModel: input.approvalModel,
          thresholdPercent,
          minApprovers,
          createdBy: actorProfileId,
        })
        .returning();

      await tx.insert(activityLogs).values({
        groupId,
        actorId: actorProfileId,
        scope: 'group',
        eventType: 'withdrawal_rule_updated',
        summary: `Updated withdrawal approval rule to v${nextVersion} (${input.approvalModel.replace('_', ' ')}).`,
        payload: { version: nextVersion, approvalModel: input.approvalModel, thresholdPercent, minApprovers },
      });

      const [group] = await tx
        .select({ name: savingsGroups.name })
        .from(savingsGroups)
        .where(eq(savingsGroups.id, groupId))
        .limit(1);

      await notifyActiveGroupMembers(
        tx,
        groupId,
        actorProfileId,
        `Withdrawal rule updated in ${group?.name ?? 'your group'}`,
        null,
        `New rule v${nextVersion} (${input.approvalModel.replace('_', ' ')}) now applies to future withdrawal requests.`,
        { groupId, ruleId: created.id, version: nextVersion },
      );

      return created;
    });
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database create withdrawal rule failed:', error);
    throw new Error('Could not save withdrawal rule.', { cause: error });
  }
}

export async function createWithdrawalRequest(
  groupId: string,
  actorProfileId: string,
  input: {
    destinationAccountId: string;
    amountKes: number;
    reason: string;
  },
) {
  try {
    const membership = await requireActiveMember(groupId, actorProfileId);
    const amountCents = kesToCents(input.amountKes);
    if (amountCents <= 0) {
      throw new GroupDomainError('Withdrawal amount must be greater than zero.', 400);
    }

    return await db.transaction(async (tx) => {
      const [activeRule] = await tx
        .select()
        .from(withdrawalRules)
        .where(eq(withdrawalRules.groupId, groupId))
        .orderBy(desc(withdrawalRules.version))
        .limit(1);

      if (!activeRule) {
        throw new GroupDomainError(
          'An administrator must configure a withdrawal rule before requesting withdrawals.',
          400,
        );
      }

      if (
        activeRule.approvalModel === 'admin_only' &&
        membership.role !== 'admin' &&
        membership.role !== 'treasurer'
      ) {
        throw new GroupDomainError(
          'Under admin-only rules, only group admins or treasurers can submit withdrawal requests.',
          403,
        );
      }

      const [account] = await tx
        .select()
        .from(groupFinancialAccounts)
        .where(
          and(
            eq(groupFinancialAccounts.id, input.destinationAccountId),
            eq(groupFinancialAccounts.groupId, groupId),
          ),
        )
        .limit(1);

      if (!account) {
        throw new GroupDomainError('Selected destination account does not belong to this group.', 404);
      }

      const balance = await getGroupBalanceBreakdown(tx, groupId);
      if (amountCents > balance.availableBalanceCents) {
        throw new GroupDomainError(
          `Requested amount exceeds available group balance (${formatKes(balance.availableBalanceCents)}).`,
          400,
        );
      }

      const [created] = await tx
        .insert(withdrawalRequests)
        .values({
          groupId,
          ruleVersionId: activeRule.id,
          requestedBy: actorProfileId,
          destinationAccountId: account.id,
          amountCents,
          reason: input.reason.trim(),
          status: 'pending',
        })
        .returning();

      await tx.insert(activityLogs).values({
        groupId,
        actorId: actorProfileId,
        scope: 'group',
        eventType: 'withdrawal_requested',
        summary: `Submitted a withdrawal request under rule v${activeRule.version}.`,
        payload: { requestId: created.id, amountCents, ruleVersion: activeRule.version },
      });

      const [group] = await tx
        .select({ name: savingsGroups.name })
        .from(savingsGroups)
        .where(eq(savingsGroups.id, groupId))
        .limit(1);

      await notifyActiveGroupMembers(
        tx,
        groupId,
        actorProfileId,
        `Withdrawal request in ${group?.name ?? 'your group'}`,
        amountCents,
        'A new withdrawal request is awaiting group approval.',
        { groupId, requestId: created.id },
      );

      return created;
    });
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database create withdrawal request failed:', error);
    throw new Error('Could not submit withdrawal request.', { cause: error });
  }
}

export async function castWithdrawalVote(
  groupId: string,
  requestId: string,
  actorProfileId: string,
  decision: 'approve' | 'reject',
  comment?: string,
) {
  try {
    const membership = await requireActiveMember(groupId, actorProfileId);

    return await db.transaction(async (tx) => {
      const [reqRow] = await tx
        .select({
          id: withdrawalRequests.id,
          groupId: withdrawalRequests.groupId,
          status: withdrawalRequests.status,
          amountCents: withdrawalRequests.amountCents,
          ruleModel: withdrawalRules.approvalModel,
          ruleThresholdPercent: withdrawalRules.thresholdPercent,
          ruleMinApprovers: withdrawalRules.minApprovers,
          ruleVersion: withdrawalRules.version,
        })
        .from(withdrawalRequests)
        .innerJoin(withdrawalRules, eq(withdrawalRequests.ruleVersionId, withdrawalRules.id))
        .where(and(eq(withdrawalRequests.id, requestId), eq(withdrawalRequests.groupId, groupId)))
        .limit(1);

      if (!reqRow) {
        throw new GroupDomainError('Withdrawal request not found.', 404);
      }

      if (reqRow.status !== 'pending') {
        throw new GroupDomainError(`This request is already ${reqRow.status}.`, 409);
      }

      if (reqRow.ruleModel === 'admin_only' && membership.role !== 'admin') {
        throw new GroupDomainError('Only group administrators can vote under admin-only rules.', 403);
      }

      const existingVotes = await tx
        .select({ approverId: withdrawalApprovals.approverId })
        .from(withdrawalApprovals)
        .where(
          and(
            eq(withdrawalApprovals.withdrawalRequestId, requestId),
            eq(withdrawalApprovals.approverId, actorProfileId),
          ),
        )
        .limit(1);

      if (existingVotes[0]) {
        throw new GroupDomainError('You have already recorded your vote for this request.', 409);
      }

      await tx.insert(withdrawalApprovals).values({
        withdrawalRequestId: requestId,
        approverId: actorProfileId,
        decision,
        comment: comment?.trim() || null,
      });

      const allVotes = await tx
        .select({ decision: withdrawalApprovals.decision })
        .from(withdrawalApprovals)
        .where(eq(withdrawalApprovals.withdrawalRequestId, requestId));

      const approveCount = allVotes.filter((v) => v.decision === 'approve').length;
      const rejectCount = allVotes.filter((v) => v.decision === 'reject').length;

      const memberCounts = await tx
        .select({ role: groupMembers.role })
        .from(groupMembers)
        .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.status, 'active')));

      const activeMemberCount = memberCounts.length;
      const activeAdminCount = memberCounts.filter((m) => m.role === 'admin').length;

      const { eligibleVoterCount, requiredApprovals } = computeRequiredApprovals(
        {
          approvalModel: reqRow.ruleModel,
          thresholdPercent: reqRow.ruleThresholdPercent,
          minApprovers: reqRow.ruleMinApprovers,
        },
        activeMemberCount,
        activeAdminCount,
      );

      let nextStatus: WithdrawalRequestStatus = 'pending';
      if (approveCount >= requiredApprovals) {
        nextStatus = 'approved';
      } else if (
        rejectCount > eligibleVoterCount - requiredApprovals ||
        (reqRow.ruleModel === 'unanimous' && rejectCount >= 1)
      ) {
        nextStatus = 'rejected';
      }

      if (nextStatus !== 'pending') {
        await tx
          .update(withdrawalRequests)
          .set({ status: nextStatus, updatedAt: new Date() })
          .where(eq(withdrawalRequests.id, requestId));

        await tx.insert(activityLogs).values({
          groupId,
          actorId: actorProfileId,
          scope: 'group',
          eventType: nextStatus === 'approved' ? 'withdrawal_approved' : 'withdrawal_rejected',
          summary:
            nextStatus === 'approved'
              ? `Withdrawal request reached quorum under rule v${reqRow.ruleVersion} and is approved.`
              : `Withdrawal request was rejected under rule v${reqRow.ruleVersion}.`,
          payload: { requestId, approveCount, rejectCount, requiredApprovals },
        });

        const [group] = await tx
          .select({ name: savingsGroups.name })
          .from(savingsGroups)
          .where(eq(savingsGroups.id, groupId))
          .limit(1);

        await notifyActiveGroupMembers(
          tx,
          groupId,
          null,
          nextStatus === 'approved'
            ? `Withdrawal approved in ${group?.name ?? 'your group'}`
            : `Withdrawal rejected in ${group?.name ?? 'your group'}`,
          Number(reqRow.amountCents),
          nextStatus === 'approved'
            ? 'Approval quorum reached. Ready for payout execution.'
            : 'The request did not pass group approval.',
          { groupId, requestId, status: nextStatus },
        );
      }

      return { status: nextStatus, approveCount, rejectCount, requiredApprovals };
    });
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database cast withdrawal vote failed:', error);
    throw new Error('Could not record your vote.', { cause: error });
  }
}

export async function cancelWithdrawalRequest(
  groupId: string,
  requestId: string,
  actorProfileId: string,
) {
  try {
    const membership = await requireActiveMember(groupId, actorProfileId);

    return await db.transaction(async (tx) => {
      const [reqRow] = await tx
        .select()
        .from(withdrawalRequests)
        .where(and(eq(withdrawalRequests.id, requestId), eq(withdrawalRequests.groupId, groupId)))
        .limit(1);

      if (!reqRow) {
        throw new GroupDomainError('Withdrawal request not found.', 404);
      }

      if (reqRow.status !== 'pending' && reqRow.status !== 'approved') {
        throw new GroupDomainError('Only pending or approved requests can be cancelled.', 409);
      }

      if (reqRow.requestedBy !== actorProfileId && membership.role !== 'admin') {
        throw new GroupDomainError('Only the requester or a group admin can cancel this request.', 403);
      }

      const [updated] = await tx
        .update(withdrawalRequests)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(eq(withdrawalRequests.id, requestId))
        .returning();

      await tx.insert(activityLogs).values({
        groupId,
        actorId: actorProfileId,
        scope: 'group',
        eventType: 'withdrawal_cancelled',
        summary: 'Cancelled a withdrawal request and released reserved funds.',
        payload: { requestId },
      });

      return updated;
    });
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database cancel withdrawal failed:', error);
    throw new Error('Could not cancel withdrawal request.', { cause: error });
  }
}

export async function executeApprovedWithdrawal(
  groupId: string,
  requestId: string,
  actorProfileId: string,
) {
  try {
    const membership = await requireActiveMember(groupId, actorProfileId);
    if (membership.role !== 'admin' && membership.role !== 'treasurer') {
      throw new GroupDomainError(
        'Only group administrators or treasurers can execute approved withdrawals.',
        403,
      );
    }

    return await db.transaction(async (tx) => {
      const [reqRow] = await tx
        .select({
          id: withdrawalRequests.id,
          groupId: withdrawalRequests.groupId,
          status: withdrawalRequests.status,
          amountCents: withdrawalRequests.amountCents,
          reason: withdrawalRequests.reason,
          destinationAccountId: withdrawalRequests.destinationAccountId,
          isSandbox: groupFinancialAccounts.isSandbox,
          accountLabel: groupFinancialAccounts.accountLabel,
        })
        .from(withdrawalRequests)
        .innerJoin(
          groupFinancialAccounts,
          eq(withdrawalRequests.destinationAccountId, groupFinancialAccounts.id),
        )
        .where(and(eq(withdrawalRequests.id, requestId), eq(withdrawalRequests.groupId, groupId)))
        .limit(1);

      if (!reqRow) {
        throw new GroupDomainError('Withdrawal request not found.', 404);
      }

      if (reqRow.status !== 'approved') {
        throw new GroupDomainError('Only approved withdrawal requests can be executed.', 409);
      }

      const balance = await getGroupBalanceBreakdown(tx, groupId);
      if (balance.openDiscrepancyCount > 0) {
        throw new GroupDomainError(
          'Resolve all open reconciliation discrepancies before executing payouts.',
          409,
        );
      }

      const amountCents = Number(reqRow.amountCents);
      if (amountCents > balance.ledgerBalanceCents) {
        throw new GroupDomainError(
          'Insufficient reconciled ledger balance to execute this withdrawal.',
          400,
        );
      }

      const referenceCode = makeWithdrawalReference(reqRow.isSandbox);

      await tx.insert(financialLedger).values({
        groupId,
        accountId: reqRow.destinationAccountId,
        withdrawalRequestId: reqRow.id,
        entryType: 'withdrawal',
        direction: 'debit',
        amountCents,
        currency: 'KES',
        referenceCode,
        isSandbox: reqRow.isSandbox,
        notes: reqRow.isSandbox
          ? `Sandbox payout recorded to ${reqRow.accountLabel}: ${reqRow.reason}`
          : `Approved payout to ${reqRow.accountLabel}: ${reqRow.reason}`,
        recordedBy: actorProfileId,
      });

      const [updated] = await tx
        .update(withdrawalRequests)
        .set({
          status: 'executed',
          paymentReference: referenceCode,
          executedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(withdrawalRequests.id, requestId))
        .returning();

      await tx.insert(activityLogs).values({
        groupId,
        actorId: actorProfileId,
        scope: 'group',
        eventType: 'withdrawal_executed',
        summary: reqRow.isSandbox
          ? `Executed sandbox withdrawal payout (${referenceCode}).`
          : `Executed approved withdrawal payout (${referenceCode}).`,
        payload: { requestId, amountCents, referenceCode, isSandbox: reqRow.isSandbox },
      });

      const [group] = await tx
        .select({ name: savingsGroups.name })
        .from(savingsGroups)
        .where(eq(savingsGroups.id, groupId))
        .limit(1);

      await notifyActiveGroupMembers(
        tx,
        groupId,
        null,
        `Withdrawal executed in ${group?.name ?? 'your group'}`,
        amountCents,
        `Reference ${referenceCode} has been posted to the immutable ledger.`,
        { groupId, requestId, referenceCode },
      );

      return updated;
    });
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database execute withdrawal failed:', error);
    throw new Error('Could not execute withdrawal.', { cause: error });
  }
}
