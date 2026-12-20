import crypto from 'node:crypto';
import { and, count, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  activityLogs,
  contributionPlans,
  contributions,
  financialLedger,
  groupFinancialAccounts,
  groupInvitations,
  groupMembers,
  groupMessages,
  notifications,
  profiles,
  savingsGroups,
  withdrawalRules,
} from './schema.ts';
import {
  kesToCents,
  type ContributionFrequency,
  type FinancialProvider,
  type GroupDetailDto,
  type GroupListItemDto,
  type GroupRole,
  type GroupStatus,
  type MemberStatus,
} from '../shared/groups.ts';

function generateJoinCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i++) {
    raw += alphabet[bytes[i]! % alphabet.length];
  }
  return `GS-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

function hashInviteToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export class GroupDomainError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

async function getActiveMembership(groupId: string, profileId: string) {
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

export async function listUserGroups(profileId: string): Promise<GroupListItemDto[]> {
  try {
    const memberships = await db
      .select({
        id: savingsGroups.id,
        name: savingsGroups.name,
        description: savingsGroups.description,
        savingsGoal: savingsGroups.savingsGoal,
        status: savingsGroups.status,
        role: groupMembers.role,
        joinCode: savingsGroups.joinCode,
        targetAmountCents: savingsGroups.targetAmountCents,
        targetDate: savingsGroups.targetDate,
        memberLimit: savingsGroups.memberLimit,
        createdAt: savingsGroups.createdAt,
      })
      .from(groupMembers)
      .innerJoin(savingsGroups, eq(groupMembers.groupId, savingsGroups.id))
      .where(and(eq(groupMembers.userId, profileId), eq(groupMembers.status, 'active')))
      .orderBy(desc(savingsGroups.createdAt));

    if (memberships.length === 0) return [];

    const groupIds = memberships.map((m) => m.id);

    const memberCounts = await db
      .select({
        groupId: groupMembers.groupId,
        activeCount: count(),
      })
      .from(groupMembers)
      .where(and(inArray(groupMembers.groupId, groupIds), eq(groupMembers.status, 'active')))
      .groupBy(groupMembers.groupId);

    const countMap = new Map(memberCounts.map((r) => [r.groupId, Number(r.activeCount)]));

    const ledgerTotals = await db
      .select({
        groupId: financialLedger.groupId,
        netCents: sql<string>`COALESCE(SUM(CASE WHEN ${financialLedger.direction} = 'credit' THEN ${financialLedger.amountCents} ELSE -${financialLedger.amountCents} END), 0)`,
      })
      .from(financialLedger)
      .where(inArray(financialLedger.groupId, groupIds))
      .groupBy(financialLedger.groupId);

    const ledgerMap = new Map(ledgerTotals.map((r) => [r.groupId, Math.max(0, Number(r.netCents))]));

    const activePlans = await db
      .select({
        groupId: contributionPlans.groupId,
        amountPerMemberCents: contributionPlans.amountPerMemberCents,
        frequency: contributionPlans.frequency,
      })
      .from(contributionPlans)
      .where(and(inArray(contributionPlans.groupId, groupIds), eq(contributionPlans.isActive, true)));

    const planMap = new Map(activePlans.map((p) => [p.groupId, p]));

    return memberships.map((m) => {
      const plan = planMap.get(m.id);
      return {
        id: m.id,
        name: m.name,
        description: m.description,
        savingsGoal: m.savingsGoal,
        status: m.status as GroupStatus,
        role: m.role as GroupRole,
        joinCode: m.joinCode,
        targetAmountCents: Number(m.targetAmountCents),
        savedAmountCents: ledgerMap.get(m.id) ?? 0,
        targetDate: m.targetDate,
        memberLimit: m.memberLimit,
        activeMemberCount: countMap.get(m.id) ?? 1,
        planAmountCents: plan ? Number(plan.amountPerMemberCents) : null,
        planFrequency: plan ? (plan.frequency as ContributionFrequency) : null,
        createdAt: m.createdAt.toISOString(),
      };
    });
  } catch (error) {
    console.error('Database list groups failed:', error);
    throw new Error('Could not load your savings groups.', { cause: error });
  }
}

export async function createGroup(
  profileId: string,
  input: {
    name: string;
    description: string;
    savingsGoal: string;
    targetAmountKes: number;
    targetDate: string;
    memberLimit: number;
    contributionAmountKes: number;
    frequency: ContributionFrequency;
    startDate: string;
    endDate: string;
    destinationAccount?: {
      provider: FinancialProvider;
      accountLabel: string;
      shortcodeOrBankCode: string;
      accountReference: string;
    };
  },
) {
  try {
    const targetAmountCents = kesToCents(input.targetAmountKes);
    const amountPerMemberCents = kesToCents(input.contributionAmountKes);
    if (targetAmountCents <= 0 || amountPerMemberCents <= 0) {
      throw new GroupDomainError('Amounts must be greater than zero.', 400);
    }

    return await db.transaction(async (tx) => {
      let joinCode = generateJoinCode();
      for (let attempt = 0; attempt < 5; attempt++) {
        const [dup] = await tx
          .select({ id: savingsGroups.id })
          .from(savingsGroups)
          .where(eq(savingsGroups.joinCode, joinCode))
          .limit(1);
        if (!dup) break;
        joinCode = generateJoinCode();
      }

      const [group] = await tx
        .insert(savingsGroups)
        .values({
          name: input.name,
          description: input.description,
          savingsGoal: input.savingsGoal,
          currency: 'KES',
          targetAmountCents,
          targetDate: input.targetDate,
          memberLimit: input.memberLimit,
          status: 'draft',
          joinCode,
          createdBy: profileId,
        })
        .returning();

      await tx.insert(groupMembers).values({
        groupId: group.id,
        userId: profileId,
        role: 'admin',
        status: 'active',
      });

      await tx.insert(contributionPlans).values({
        groupId: group.id,
        amountPerMemberCents,
        frequency: input.frequency,
        startDate: input.startDate,
        endDate: input.endDate,
        isActive: true,
        createdBy: profileId,
      });

      await tx.insert(withdrawalRules).values({
        groupId: group.id,
        version: 1,
        approvalModel: 'majority',
        thresholdPercent: 51,
        createdBy: profileId,
      });

      if (input.destinationAccount) {
        await tx.insert(groupFinancialAccounts).values({
          groupId: group.id,
          provider: input.destinationAccount.provider,
          accountLabel: input.destinationAccount.accountLabel,
          shortcodeOrBankCode: input.destinationAccount.shortcodeOrBankCode,
          accountReference: input.destinationAccount.accountReference,
          verificationStatus: 'unverified',
          isPrimary: true,
          isSandbox: true,
        });
      }

      await tx.insert(activityLogs).values({
        groupId: group.id,
        actorId: profileId,
        scope: 'group',
        eventType: 'group_created',
        summary: `Created savings group "${group.name}".`,
        payload: { frequency: input.frequency, memberLimit: input.memberLimit },
      });

      await tx.insert(notifications).values({
        userId: profileId,
        groupId: group.id,
        type: 'group_created',
        title: 'Savings group created',
        bodyPreview: `Your group "${group.name}" is ready. Invite members with join code ${group.joinCode}.`,
        metadata: { groupId: group.id },
      });

      return group;
    });
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database create group failed:', error);
    throw new Error('Could not create your savings group. Please try again.', { cause: error });
  }
}

export async function getGroupDetail(groupId: string, profileId: string): Promise<GroupDetailDto> {
  try {
    const membership = await getActiveMembership(groupId, profileId);

    const [group] = await db
      .select()
      .from(savingsGroups)
      .where(eq(savingsGroups.id, groupId))
      .limit(1);

    if (!group) {
      throw new GroupDomainError('Savings group not found.', 404);
    }

    const memberRows = await db
      .select({
        id: groupMembers.id,
        userId: groupMembers.userId,
        fullName: profiles.fullName,
        email: profiles.email,
        avatarUrl: profiles.avatarUrl,
        role: groupMembers.role,
        status: groupMembers.status,
        joinedAt: groupMembers.joinedAt,
      })
      .from(groupMembers)
      .innerJoin(profiles, eq(groupMembers.userId, profiles.id))
      .where(and(eq(groupMembers.groupId, groupId), ne(groupMembers.status, 'left')))
      .orderBy(groupMembers.joinedAt);

    const activeMemberCount = memberRows.filter((m) => m.status === 'active').length;

    const [activePlan] = await db
      .select()
      .from(contributionPlans)
      .where(and(eq(contributionPlans.groupId, groupId), eq(contributionPlans.isActive, true)))
      .orderBy(desc(contributionPlans.createdAt))
      .limit(1);

    const accountRows = await db
      .select()
      .from(groupFinancialAccounts)
      .where(eq(groupFinancialAccounts.groupId, groupId))
      .orderBy(desc(groupFinancialAccounts.isPrimary), desc(groupFinancialAccounts.createdAt));

    const [ledgerAgg] = await db
      .select({
        netCents: sql<string>`COALESCE(SUM(CASE WHEN ${financialLedger.direction} = 'credit' THEN ${financialLedger.amountCents} ELSE -${financialLedger.amountCents} END), 0)`,
      })
      .from(financialLedger)
      .where(eq(financialLedger.groupId, groupId));

    const [contribAgg] = await db
      .select({
        receivedCents: sql<string>`COALESCE(SUM(${contributions.paidCents}), 0)`,
        pendingCents: sql<string>`COALESCE(SUM(CASE WHEN ${contributions.status} IN ('pending', 'processing', 'partial') THEN GREATEST(${contributions.obligationCents} - ${contributions.paidCents}, 0) ELSE 0 END), 0)`,
        overdueCents: sql<string>`COALESCE(SUM(CASE WHEN ${contributions.status} = 'overdue' THEN GREATEST(${contributions.obligationCents} - ${contributions.paidCents}, 0) ELSE 0 END), 0)`,
      })
      .from(contributions)
      .where(eq(contributions.groupId, groupId));

    const totalSavedCents = Math.max(0, Number(ledgerAgg?.netCents ?? 0));
    const targetAmountCents = Number(group.targetAmountCents);
    const remainingTargetCents = Math.max(0, targetAmountCents - totalSavedCents);
    const progressPercent =
      targetAmountCents > 0 ? Math.min(100, Math.round((totalSavedCents / targetAmountCents) * 1000) / 10) : 0;

    const perMemberCents = activePlan ? Number(activePlan.amountPerMemberCents) : 0;

    const isPrivileged = membership.role === 'admin' || membership.role === 'treasurer';
    const invitationRows = isPrivileged
      ? await db
          .select({
            id: groupInvitations.id,
            inviteeContact: groupInvitations.inviteeContact,
            maxUses: groupInvitations.maxUses,
            useCount: groupInvitations.useCount,
            expiresAt: groupInvitations.expiresAt,
            revokedAt: groupInvitations.revokedAt,
            createdAt: groupInvitations.createdAt,
          })
          .from(groupInvitations)
          .where(eq(groupInvitations.groupId, groupId))
          .orderBy(desc(groupInvitations.createdAt))
          .limit(30)
      : [];

    const announcementRows = await db
      .select({
        id: groupMessages.id,
        senderName: profiles.fullName,
        body: groupMessages.body,
        createdAt: groupMessages.createdAt,
      })
      .from(groupMessages)
      .innerJoin(profiles, eq(groupMessages.senderId, profiles.id))
      .where(
        and(eq(groupMessages.groupId, groupId), eq(groupMessages.messageType, 'announcement')),
      )
      .orderBy(desc(groupMessages.createdAt))
      .limit(20);

    const activityRows = await db
      .select({
        id: activityLogs.id,
        eventType: activityLogs.eventType,
        scope: activityLogs.scope,
        summary: activityLogs.summary,
        createdAt: activityLogs.createdAt,
      })
      .from(activityLogs)
      .where(eq(activityLogs.groupId, groupId))
      .orderBy(desc(activityLogs.createdAt))
      .limit(30);

    return {
      group: {
        id: group.id,
        name: group.name,
        description: group.description,
        savingsGoal: group.savingsGoal,
        currency: group.currency,
        status: group.status as GroupStatus,
        joinCode: group.joinCode,
        targetAmountCents,
        targetDate: group.targetDate,
        memberLimit: group.memberLimit,
        createdAt: group.createdAt.toISOString(),
        updatedAt: group.updatedAt.toISOString(),
      },
      currentUserRole: membership.role as GroupRole,
      metrics: {
        activeMemberCount,
        totalSavedCents,
        remainingTargetCents,
        progressPercent,
        expectedPerCycleCurrentCents: activeMemberCount * perMemberCents,
        expectedPerCycleFullCents: group.memberLimit * perMemberCents,
        receivedContributionsCents: Number(contribAgg?.receivedCents ?? 0),
        pendingContributionsCents: Number(contribAgg?.pendingCents ?? 0),
        overdueContributionsCents: Number(contribAgg?.overdueCents ?? 0),
      },
      activePlan: activePlan
        ? {
            id: activePlan.id,
            amountPerMemberCents: Number(activePlan.amountPerMemberCents),
            frequency: activePlan.frequency as ContributionFrequency,
            startDate: activePlan.startDate,
            endDate: activePlan.endDate,
            isActive: activePlan.isActive,
          }
        : null,
      accounts: accountRows.map((a) => ({
        id: a.id,
        provider: a.provider as FinancialProvider,
        accountLabel: a.accountLabel,
        shortcodeOrBankCode: a.shortcodeOrBankCode,
        accountReference: a.accountReference,
        verificationStatus: a.verificationStatus,
        isPrimary: a.isPrimary,
        isSandbox: a.isSandbox,
        createdAt: a.createdAt.toISOString(),
      })),
      members: memberRows.map((m) => ({
        id: m.id,
        userId: m.userId,
        fullName: m.fullName,
        email: m.email,
        avatarUrl: m.avatarUrl,
        role: m.role as GroupRole,
        status: m.status as MemberStatus,
        joinedAt: m.joinedAt.toISOString(),
      })),
      invitations: invitationRows.map((inv) => ({
        id: inv.id,
        inviteeContact: inv.inviteeContact,
        maxUses: inv.maxUses,
        useCount: inv.useCount,
        expiresAt: inv.expiresAt.toISOString(),
        revokedAt: inv.revokedAt?.toISOString() ?? null,
        createdAt: inv.createdAt.toISOString(),
      })),
      announcements: announcementRows.map((a) => ({
        id: a.id,
        senderName: a.senderName,
        body: a.body,
        createdAt: a.createdAt.toISOString(),
      })),
      activity: activityRows.map((a) => ({
        id: a.id,
        eventType: a.eventType,
        scope: a.scope,
        summary: a.summary,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database get group detail failed:', error);
    throw new Error('Could not load group details.', { cause: error });
  }
}

export async function updateGroup(
  groupId: string,
  profileId: string,
  input: {
    name?: string;
    description?: string;
    savingsGoal?: string;
    targetAmountKes?: number;
    targetDate?: string;
    memberLimit?: number;
    status?: GroupStatus;
  },
) {
  try {
    const membership = await getActiveMembership(groupId, profileId);
    if (membership.role !== 'admin') {
      throw new GroupDomainError('Only group administrators can update group settings.', 403);
    }

    if (input.memberLimit !== undefined) {
      const [{ activeCount }] = await db
        .select({ activeCount: count() })
        .from(groupMembers)
        .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.status, 'active')));
      if (input.memberLimit < Number(activeCount)) {
        throw new GroupDomainError(
          `Member limit cannot be below current active member count (${activeCount}).`,
          400,
        );
      }
    }

    const patch: Partial<typeof savingsGroups.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.name !== undefined) patch.name = input.name;
    if (input.description !== undefined) patch.description = input.description;
    if (input.savingsGoal !== undefined) patch.savingsGoal = input.savingsGoal;
    if (input.targetAmountKes !== undefined) patch.targetAmountCents = kesToCents(input.targetAmountKes);
    if (input.targetDate !== undefined) patch.targetDate = input.targetDate;
    if (input.memberLimit !== undefined) patch.memberLimit = input.memberLimit;
    if (input.status !== undefined) patch.status = input.status;

    const [updated] = await db
      .update(savingsGroups)
      .set(patch)
      .where(eq(savingsGroups.id, groupId))
      .returning();

    await db.insert(activityLogs).values({
      groupId,
      actorId: profileId,
      scope: 'group',
      eventType: input.targetAmountKes !== undefined ? 'target_updated' : 'group_updated',
      summary:
        input.targetAmountKes !== undefined
          ? 'Group savings target updated.'
          : 'Group details updated by administrator.',
      payload: { fields: Object.keys(input) },
    });

    return updated;
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database update group failed:', error);
    throw new Error('Could not update group settings.', { cause: error });
  }
}

export async function upsertContributionPlan(
  groupId: string,
  profileId: string,
  input: {
    amountPerMemberKes: number;
    frequency: ContributionFrequency;
    startDate: string;
    endDate: string;
    isActive: boolean;
  },
) {
  try {
    const membership = await getActiveMembership(groupId, profileId);
    if (membership.role !== 'admin') {
      throw new GroupDomainError('Only group administrators can configure contribution plans.', 403);
    }

    const amountPerMemberCents = kesToCents(input.amountPerMemberKes);

    return await db.transaction(async (tx) => {
      if (input.isActive) {
        await tx
          .update(contributionPlans)
          .set({ isActive: false, updatedAt: new Date() })
          .where(and(eq(contributionPlans.groupId, groupId), eq(contributionPlans.isActive, true)));
      }

      const [created] = await tx
        .insert(contributionPlans)
        .values({
          groupId,
          amountPerMemberCents,
          frequency: input.frequency,
          startDate: input.startDate,
          endDate: input.endDate,
          isActive: input.isActive,
          createdBy: profileId,
        })
        .returning();

      await tx.insert(activityLogs).values({
        groupId,
        actorId: profileId,
        scope: 'group',
        eventType: 'plan_updated',
        summary: `Updated ${input.frequency} equal contribution plan.`,
        payload: { frequency: input.frequency, amountPerMemberCents },
      });

      return created;
    });
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database upsert contribution plan failed:', error);
    throw new Error('Could not save contribution plan.', { cause: error });
  }
}

export async function addGroupFinancialAccount(
  groupId: string,
  profileId: string,
  input: {
    provider: FinancialProvider;
    accountLabel: string;
    shortcodeOrBankCode: string;
    accountReference: string;
    isPrimary: boolean;
  },
) {
  try {
    const membership = await getActiveMembership(groupId, profileId);
    if (membership.role !== 'admin') {
      throw new GroupDomainError('Only group administrators can link destination accounts.', 403);
    }

    return await db.transaction(async (tx) => {
      if (input.isPrimary) {
        await tx
          .update(groupFinancialAccounts)
          .set({ isPrimary: false, updatedAt: new Date() })
          .where(
            and(
              eq(groupFinancialAccounts.groupId, groupId),
              eq(groupFinancialAccounts.isPrimary, true),
            ),
          );
      }

      // New accounts always start unverified in sandbox mode until ownership is verified.
      const [account] = await tx
        .insert(groupFinancialAccounts)
        .values({
          groupId,
          provider: input.provider,
          accountLabel: input.accountLabel,
          shortcodeOrBankCode: input.shortcodeOrBankCode,
          accountReference: input.accountReference,
          verificationStatus: 'unverified',
          isPrimary: input.isPrimary,
          isSandbox: true,
        })
        .returning();

      await tx.insert(activityLogs).values({
        groupId,
        actorId: profileId,
        scope: 'group',
        eventType: 'account_linked',
        summary: `Linked destination account "${account.accountLabel}" (awaiting verification).`,
        payload: { provider: input.provider, isPrimary: input.isPrimary },
      });

      return account;
    });
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database add financial account failed:', error);
    throw new Error('Could not link financial account.', { cause: error });
  }
}

export async function requestAccountVerification(
  groupId: string,
  accountId: string,
  profileId: string,
) {
  try {
    const membership = await getActiveMembership(groupId, profileId);
    if (membership.role !== 'admin') {
      throw new GroupDomainError('Only group administrators can request verification.', 403);
    }

    const [updated] = await db
      .update(groupFinancialAccounts)
      .set({ verificationStatus: 'pending', updatedAt: new Date() })
      .where(
        and(
          eq(groupFinancialAccounts.id, accountId),
          eq(groupFinancialAccounts.groupId, groupId),
          eq(groupFinancialAccounts.verificationStatus, 'unverified'),
        ),
      )
      .returning();

    if (!updated) {
      throw new GroupDomainError('Account not found or already submitted for verification.', 404);
    }

    await db.insert(activityLogs).values({
      groupId,
      actorId: profileId,
      scope: 'group',
      eventType: 'account_verification_requested',
      summary: `Requested ownership verification for "${updated.accountLabel}".`,
    });

    return updated;
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database request account verification failed:', error);
    throw new Error('Could not submit verification request.', { cause: error });
  }
}

export async function createGroupInvitation(
  groupId: string,
  profileId: string,
  input: {
    inviteeContact?: string;
    expiresInHours: number;
    maxUses?: number | null;
  },
) {
  try {
    const membership = await getActiveMembership(groupId, profileId);
    if (membership.role !== 'admin' && membership.role !== 'treasurer') {
      throw new GroupDomainError('Only administrators or treasurers can create invitations.', 403);
    }

    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = hashInviteToken(rawToken);
    const expiresAt = new Date(Date.now() + input.expiresInHours * 3600 * 1000);

    const [invitation] = await db
      .insert(groupInvitations)
      .values({
        groupId,
        invitedBy: profileId,
        tokenHash,
        inviteeContact: input.inviteeContact || null,
        maxUses: input.maxUses ?? null,
        expiresAt,
      })
      .returning({
        id: groupInvitations.id,
        inviteeContact: groupInvitations.inviteeContact,
        maxUses: groupInvitations.maxUses,
        useCount: groupInvitations.useCount,
        expiresAt: groupInvitations.expiresAt,
        createdAt: groupInvitations.createdAt,
      });

    await db.insert(activityLogs).values({
      groupId,
      actorId: profileId,
      scope: 'group',
      eventType: 'invitation_created',
      summary: 'Created a new group invitation link.',
      payload: { maxUses: input.maxUses ?? null },
    });

    return {
      invitation: {
        ...invitation,
        expiresAt: invitation.expiresAt.toISOString(),
        createdAt: invitation.createdAt.toISOString(),
      },
      rawToken, // Returned once at creation; only SHA-256 hash is persisted.
    };
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database create invitation failed:', error);
    throw new Error('Could not create invitation link.', { cause: error });
  }
}

export async function revokeGroupInvitation(
  groupId: string,
  invitationId: string,
  profileId: string,
) {
  try {
    const membership = await getActiveMembership(groupId, profileId);
    if (membership.role !== 'admin' && membership.role !== 'treasurer') {
      throw new GroupDomainError('Only administrators or treasurers can revoke invitations.', 403);
    }

    const [revoked] = await db
      .update(groupInvitations)
      .set({ revokedAt: new Date() })
      .where(and(eq(groupInvitations.id, invitationId), eq(groupInvitations.groupId, groupId)))
      .returning();

    if (!revoked) {
      throw new GroupDomainError('Invitation not found.', 404);
    }

    await db.insert(activityLogs).values({
      groupId,
      actorId: profileId,
      scope: 'group',
      eventType: 'invitation_revoked',
      summary: 'Revoked an active group invitation link.',
    });

    return revoked;
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database revoke invitation failed:', error);
    throw new Error('Could not revoke invitation.', { cause: error });
  }
}

export async function joinGroupByCodeOrToken(
  profileId: string,
  fullName: string,
  input: { joinCode?: string; inviteToken?: string },
) {
  try {
    return await db.transaction(async (tx) => {
      let targetGroupId: string | null = null;
      let invitationIdToIncrement: string | null = null;

      if (input.inviteToken?.trim()) {
        const tokenHash = hashInviteToken(input.inviteToken.trim());
        const [inv] = await tx
          .select()
          .from(groupInvitations)
          .where(eq(groupInvitations.tokenHash, tokenHash))
          .limit(1);

        if (!inv) {
          throw new GroupDomainError('Invitation link is invalid.', 404);
        }
        if (inv.revokedAt) {
          throw new GroupDomainError('This invitation link has been revoked.', 410);
        }
        if (inv.expiresAt.getTime() < Date.now()) {
          throw new GroupDomainError('This invitation link has expired.', 410);
        }
        if (inv.maxUses !== null && inv.useCount >= inv.maxUses) {
          throw new GroupDomainError('This invitation link has reached its usage limit.', 410);
        }
        targetGroupId = inv.groupId;
        invitationIdToIncrement = inv.id;
      } else if (input.joinCode?.trim()) {
        const normalizedCode = input.joinCode.trim().toUpperCase();
        const [groupByCode] = await tx
          .select()
          .from(savingsGroups)
          .where(eq(savingsGroups.joinCode, normalizedCode))
          .limit(1);
        if (!groupByCode) {
          throw new GroupDomainError('No savings group matches that joining code.', 404);
        }
        targetGroupId = groupByCode.id;
      }

      if (!targetGroupId) {
        throw new GroupDomainError('Enter a valid joining code or invitation link.', 400);
      }

      const [group] = await tx
        .select()
        .from(savingsGroups)
        .where(eq(savingsGroups.id, targetGroupId))
        .limit(1);

      if (!group) {
        throw new GroupDomainError('Savings group not found.', 404);
      }
      if (group.status === 'archived' || group.status === 'completed') {
        throw new GroupDomainError('This group is no longer accepting new members.', 409);
      }

      const [existing] = await tx
        .select()
        .from(groupMembers)
        .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, profileId)))
        .limit(1);

      if (existing?.status === 'active') {
        return { group, alreadyMember: true };
      }
      if (existing?.status === 'suspended') {
        throw new GroupDomainError('Your membership in this group is suspended.', 403);
      }

      const [{ activeCount }] = await tx
        .select({ activeCount: count() })
        .from(groupMembers)
        .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.status, 'active')));

      if (Number(activeCount) >= group.memberLimit) {
        throw new GroupDomainError('This savings group has reached its member limit.', 409);
      }

      if (existing) {
        await tx
          .update(groupMembers)
          .set({ status: 'active', role: 'member', updatedAt: new Date() })
          .where(eq(groupMembers.id, existing.id));
      } else {
        await tx.insert(groupMembers).values({
          groupId: group.id,
          userId: profileId,
          role: 'member',
          status: 'active',
        });
      }

      if (invitationIdToIncrement) {
        await tx
          .update(groupInvitations)
          .set({ useCount: sql`${groupInvitations.useCount} + 1` })
          .where(eq(groupInvitations.id, invitationIdToIncrement));
      }

      await tx.insert(activityLogs).values({
        groupId: group.id,
        actorId: profileId,
        scope: 'group',
        eventType: 'member_joined',
        summary: `${fullName} joined the savings group.`,
      });

      const admins = await tx
        .select({ userId: groupMembers.userId })
        .from(groupMembers)
        .where(
          and(
            eq(groupMembers.groupId, group.id),
            eq(groupMembers.role, 'admin'),
            eq(groupMembers.status, 'active'),
          ),
        );

      for (const admin of admins) {
        await tx.insert(notifications).values({
          userId: admin.userId,
          groupId: group.id,
          type: 'group_invitation',
          title: 'New member joined',
          bodyPreview: `${fullName} joined "${group.name}".`,
          metadata: { groupId: group.id },
        });
      }

      return { group, alreadyMember: false };
    });
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database join group failed:', error);
    throw new Error('Could not join the savings group. Please try again.', { cause: error });
  }
}

export async function updateGroupMember(
  groupId: string,
  memberId: string,
  actorProfileId: string,
  input: { role?: GroupRole; status?: MemberStatus },
) {
  try {
    const actor = await getActiveMembership(groupId, actorProfileId);
    if (actor.role !== 'admin') {
      throw new GroupDomainError('Only group administrators can manage members.', 403);
    }

    return await db.transaction(async (tx) => {
      const [target] = await tx
        .select()
        .from(groupMembers)
        .where(and(eq(groupMembers.id, memberId), eq(groupMembers.groupId, groupId)))
        .limit(1);

      if (!target) {
        throw new GroupDomainError('Member not found.', 404);
      }

      const demotingOrRemovingAdmin =
        target.role === 'admin' &&
        target.status === 'active' &&
        ((input.role && input.role !== 'admin') || (input.status && input.status !== 'active'));

      if (demotingOrRemovingAdmin) {
        const [{ adminCount }] = await tx
          .select({ adminCount: count() })
          .from(groupMembers)
          .where(
            and(
              eq(groupMembers.groupId, groupId),
              eq(groupMembers.role, 'admin'),
              eq(groupMembers.status, 'active'),
            ),
          );
        if (Number(adminCount) <= 1) {
          throw new GroupDomainError(
            'Assign another group administrator before demoting or removing the last admin.',
            409,
          );
        }
      }

      const [updated] = await tx
        .update(groupMembers)
        .set({
          role: input.role ?? target.role,
          status: input.status ?? target.status,
          updatedAt: new Date(),
        })
        .where(eq(groupMembers.id, memberId))
        .returning();

      await tx.insert(activityLogs).values({
        groupId,
        actorId: actorProfileId,
        scope: 'group',
        eventType: 'member_updated',
        summary: 'Updated member role or membership status.',
        payload: { role: updated.role, status: updated.status },
      });

      return updated;
    });
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database update group member failed:', error);
    throw new Error('Could not update member.', { cause: error });
  }
}

export async function postGroupAnnouncement(groupId: string, profileId: string, body: string) {
  try {
    const membership = await getActiveMembership(groupId, profileId);
    if (membership.role !== 'admin' && membership.role !== 'treasurer') {
      throw new GroupDomainError('Only group administrators or treasurers can post announcements.', 403);
    }

    const [group] = await db
      .select({ name: savingsGroups.name })
      .from(savingsGroups)
      .where(eq(savingsGroups.id, groupId))
      .limit(1);

    const [message] = await db
      .insert(groupMessages)
      .values({
        groupId,
        senderId: profileId,
        messageType: 'announcement',
        body,
      })
      .returning();

    await db.insert(activityLogs).values({
      groupId,
      actorId: profileId,
      scope: 'group',
      eventType: 'announcement_published',
      summary: 'Published a new group announcement.',
    });

    const activeMembers = await db
      .select({ userId: groupMembers.userId })
      .from(groupMembers)
      .where(
        and(
          eq(groupMembers.groupId, groupId),
          eq(groupMembers.status, 'active'),
          ne(groupMembers.userId, profileId),
        ),
      );

    for (const member of activeMembers) {
      await db.insert(notifications).values({
        userId: member.userId,
        groupId,
        type: 'announcement',
        title: `Announcement in ${group?.name ?? 'your group'}`,
        bodyPreview: body.slice(0, 120),
        metadata: { groupId, messageId: message.id },
      });
    }

    return message;
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database post announcement failed:', error);
    throw new Error('Could not publish announcement.', { cause: error });
  }
}
