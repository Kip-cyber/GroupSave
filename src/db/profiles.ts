import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  accountReconciliations,
  activityLogs,
  contributions,
  DEFAULT_NOTIFICATION_PREFS,
  groupMembers,
  notifications,
  paymentTransactions,
  savingsGroups,
  profiles,
  type NotificationPrefs,
} from './schema.ts';

function isConfiguredPlatformAdmin(email: string, emailVerified: boolean): boolean {
  if (!emailVerified || !email) return false;
  const allowlist = (process.env['PLATFORM_ADMIN_EMAILS'] ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return allowlist.includes(email.toLowerCase());
}

export async function getOrCreateProfile(input: {
  authUid: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  emailVerified: boolean;
}) {
  try {
    const emailNormalized = input.email.trim().toLowerCase();
    const shouldGrantAdmin = isConfiguredPlatformAdmin(emailNormalized, input.emailVerified);

    const existing = await db
      .select()
      .from(profiles)
      .where(eq(profiles.authUid, input.authUid))
      .limit(1);

    if (existing[0]) {
      const updates: Partial<typeof profiles.$inferInsert> = {};
      if (existing[0].emailVerified !== input.emailVerified) {
        updates.emailVerified = input.emailVerified;
      }
      if (!existing[0].avatarUrl && input.avatarUrl) {
        updates.avatarUrl = input.avatarUrl;
      }
      if (shouldGrantAdmin && existing[0].platformRole !== 'platform_admin') {
        updates.platformRole = 'platform_admin';
      }
      if (Object.keys(updates).length > 0) {
        updates.updatedAt = new Date();
        const [updated] = await db
          .update(profiles)
          .set(updates)
          .where(eq(profiles.id, existing[0].id))
          .returning();
        return updated;
      }
      return existing[0];
    }

    const [created] = await db
      .insert(profiles)
      .values({
        authUid: input.authUid,
        email: emailNormalized || `${input.authUid}@accounts.local`,
        fullName: input.fullName.trim().slice(0, 100) || 'GroupSave Member',
        avatarUrl: input.avatarUrl,
        emailVerified: input.emailVerified,
        platformRole: shouldGrantAdmin ? 'platform_admin' : 'user',
        notificationPrefs: DEFAULT_NOTIFICATION_PREFS,
      })
      .onConflictDoUpdate({
        target: profiles.authUid,
        set: {
          emailVerified: input.emailVerified,
          updatedAt: new Date(),
        },
      })
      .returning();

    await db.insert(activityLogs).values({
      actorId: created.id,
      scope: 'security',
      eventType: 'account_created',
      summary: 'New GroupSave account registered.',
      payload: { emailVerified: input.emailVerified },
    });

    await db.insert(notifications).values({
      userId: created.id,
      type: 'welcome',
      title: 'Welcome to GroupSave',
      bodyPreview: 'Complete your profile and add your M-Pesa phone number to prepare for group savings.',
      metadata: { stage: 'phase_1' },
    });

    return created;
  } catch (error) {
    console.error('Database profile upsert failed:', error);
    throw new Error('Could not load your profile. Please try again.', { cause: error });
  }
}

export async function updateProfileRecord(
  profileId: string,
  changes: {
    fullName?: string;
    phoneE164?: string | null;
    phoneChanged?: boolean;
    onboardingCompleted?: boolean;
    notificationPrefs?: NotificationPrefs;
  },
) {
  try {
    const patch: Partial<typeof profiles.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (changes.fullName !== undefined) patch.fullName = changes.fullName;
    if (changes.phoneChanged) {
      patch.phoneE164 = changes.phoneE164 ?? null;
      patch.phoneVerified = false;
    }
    if (changes.onboardingCompleted !== undefined) {
      patch.onboardingCompleted = changes.onboardingCompleted;
    }
    if (changes.notificationPrefs !== undefined) {
      patch.notificationPrefs = changes.notificationPrefs;
    }

    const [updated] = await db
      .update(profiles)
      .set(patch)
      .where(eq(profiles.id, profileId))
      .returning();

    await db.insert(activityLogs).values({
      actorId: profileId,
      scope: 'security',
      eventType: 'profile_updated',
      summary: 'Account profile or notification preferences updated.',
      payload: {
        phoneChanged: Boolean(changes.phoneChanged),
        onboardingCompleted: changes.onboardingCompleted,
      },
    });

    return updated;
  } catch (error: unknown) {
    const pgCode =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code)
        : '';
    if (pgCode === '23505') {
      throw new Error('That phone number is already linked to another GroupSave account.', {
        cause: error,
      });
    }
    console.error('Database profile update failed:', error);
    throw new Error('Could not save your profile changes. Please try again.', { cause: error });
  }
}

export async function requestAccountDeletion(profileId: string, reason?: string) {
  try {
    // Prevent deletion if the user is the sole active admin of an active group.
    const adminGroups = await db
      .select({ groupId: groupMembers.groupId })
      .from(groupMembers)
      .innerJoin(savingsGroups, eq(groupMembers.groupId, savingsGroups.id))
      .where(
        and(
          eq(groupMembers.userId, profileId),
          eq(groupMembers.role, 'admin'),
          eq(groupMembers.status, 'active'),
          inArray(savingsGroups.status, ['active', 'draft']),
        ),
      );

    for (const row of adminGroups) {
      const [{ adminCount }] = await db
        .select({ adminCount: count() })
        .from(groupMembers)
        .where(
          and(
            eq(groupMembers.groupId, row.groupId),
            eq(groupMembers.role, 'admin'),
            eq(groupMembers.status, 'active'),
          ),
        );
      if (Number(adminCount) <= 1) {
        throw new Error(
          'Transfer group administrator ownership before requesting account deletion.',
        );
      }
    }

    const [updated] = await db
      .update(profiles)
      .set({
        accountStatus: 'pending_deletion',
        deletionReason: reason?.trim() || null,
        deletionRequestedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(profiles.id, profileId))
      .returning();

    await db.insert(activityLogs).values({
      actorId: profileId,
      scope: 'security',
      eventType: 'account_deletion_requested',
      summary: 'User submitted an account deletion request.',
      payload: { hasReason: Boolean(reason?.trim()) },
    });

    return updated;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Transfer group administrator')) {
      throw error;
    }
    console.error('Database account deletion request failed:', error);
    throw new Error('Could not submit your deletion request. Please try again.', { cause: error });
  }
}

export async function getDashboardSummary(profileId: string, darajaSandboxConfigured: boolean) {
  try {
    const memberGroups = await db
      .select({
        id: savingsGroups.id,
        name: savingsGroups.name,
        savingsGoal: savingsGroups.savingsGoal,
        status: savingsGroups.status,
        role: groupMembers.role,
        targetAmountCents: savingsGroups.targetAmountCents,
        targetDate: savingsGroups.targetDate,
        memberLimit: savingsGroups.memberLimit,
      })
      .from(groupMembers)
      .innerJoin(savingsGroups, eq(groupMembers.groupId, savingsGroups.id))
      .where(and(eq(groupMembers.userId, profileId), eq(groupMembers.status, 'active')));

    const [{ paidSum, outstandingSum, upcomingCount }] = await db
      .select({
        paidSum: sql<string>`COALESCE(SUM(${contributions.paidCents}), 0)`,
        outstandingSum: sql<string>`COALESCE(SUM(GREATEST(${contributions.obligationCents} - ${contributions.paidCents}, 0)), 0)`,
        upcomingCount: sql<string>`COUNT(*) FILTER (WHERE ${contributions.status} IN ('pending', 'partial', 'overdue'))`,
      })
      .from(contributions)
      .where(eq(contributions.userId, profileId));

    const [{ unreadCount }] = await db
      .select({ unreadCount: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, profileId), eq(notifications.isRead, false)));

    const [{ pendingTxCount }] = await db
      .select({ pendingTxCount: count() })
      .from(paymentTransactions)
      .where(
        and(
          eq(paymentTransactions.userId, profileId),
          inArray(paymentTransactions.status, ['initiated', 'pending_callback']),
        ),
      );

    const groupIds = memberGroups.map((g) => g.id);
    const recentActivity = await db
      .select({
        id: activityLogs.id,
        groupId: activityLogs.groupId,
        eventType: activityLogs.eventType,
        scope: activityLogs.scope,
        summary: activityLogs.summary,
        createdAt: activityLogs.createdAt,
      })
      .from(activityLogs)
      .where(
        groupIds.length > 0
          ? inArray(activityLogs.groupId, groupIds)
          : and(eq(activityLogs.actorId, profileId), eq(activityLogs.scope, 'security')),
      )
      .orderBy(desc(activityLogs.createdAt))
      .limit(12);

    return {
      groupCount: memberGroups.length,
      totalPersonalContributionsCents: Number(paidSum ?? 0),
      outstandingObligationsCents: Number(outstandingSum ?? 0),
      upcomingDeadlinesCount: Number(upcomingCount ?? 0),
      unreadNotificationsCount: Number(unreadCount ?? 0),
      pendingTransactionsCount: Number(pendingTxCount ?? 0),
      darajaSandboxConfigured,
      groups: memberGroups,
      recentActivity: recentActivity.map((item) => ({
        ...item,
        createdAt: item.createdAt.toISOString(),
      })),
    };
  } catch (error) {
    console.error('Database dashboard summary failed:', error);
    throw new Error('Could not load dashboard summary.', { cause: error });
  }
}

export async function getUserNotifications(profileId: string) {
  try {
    const rows = await db
      .select({
        id: notifications.id,
        groupId: notifications.groupId,
        type: notifications.type,
        title: notifications.title,
        bodyPreview: notifications.bodyPreview,
        isRead: notifications.isRead,
        readAt: notifications.readAt,
        createdAt: notifications.createdAt,
      })
      .from(notifications)
      .where(eq(notifications.userId, profileId))
      .orderBy(desc(notifications.createdAt))
      .limit(50);

    return rows.map((row) => ({
      ...row,
      readAt: row.readAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error('Database notifications fetch failed:', error);
    throw new Error('Could not load notifications.', { cause: error });
  }
}

export async function markNotificationRead(profileId: string, notificationId: string) {
  try {
    const [updated] = await db
      .update(notifications)
      .set({ isRead: true, readAt: new Date() })
      .where(and(eq(notifications.id, notificationId), eq(notifications.userId, profileId)))
      .returning();
    return updated ?? null;
  } catch (error) {
    console.error('Database mark notification read failed:', error);
    throw new Error('Could not update notification.', { cause: error });
  }
}

export async function markAllNotificationsRead(profileId: string) {
  try {
    await db
      .update(notifications)
      .set({ isRead: true, readAt: new Date() })
      .where(and(eq(notifications.userId, profileId), eq(notifications.isRead, false)));
  } catch (error) {
    console.error('Database mark all notifications read failed:', error);
    throw new Error('Could not update notifications.', { cause: error });
  }
}

export async function getPlatformAdminOverview() {
  try {
    const [{ totalUsers }] = await db.select({ totalUsers: count() }).from(profiles);
    const [{ totalGroups }] = await db.select({ totalGroups: count() }).from(savingsGroups);
    const [{ totalTransactions }] = await db
      .select({ totalTransactions: count() })
      .from(paymentTransactions);
    const [{ openDiscrepancies }] = await db
      .select({ openDiscrepancies: count() })
      .from(accountReconciliations)
      .where(eq(accountReconciliations.status, 'discrepancy'));

    const recentUsers = await db
      .select({
        id: profiles.id,
        fullName: profiles.fullName,
        email: profiles.email,
        platformRole: profiles.platformRole,
        accountStatus: profiles.accountStatus,
        createdAt: profiles.createdAt,
      })
      .from(profiles)
      .orderBy(desc(profiles.createdAt))
      .limit(20);

    const recentAuditLogs = await db
      .select({
        id: activityLogs.id,
        scope: activityLogs.scope,
        eventType: activityLogs.eventType,
        summary: activityLogs.summary,
        createdAt: activityLogs.createdAt,
      })
      .from(activityLogs)
      .orderBy(desc(activityLogs.createdAt))
      .limit(25);

    return {
      metrics: {
        totalUsers: Number(totalUsers),
        totalGroups: Number(totalGroups),
        totalTransactions: Number(totalTransactions),
        openDiscrepancies: Number(openDiscrepancies),
      },
      recentUsers: recentUsers.map((u) => ({ ...u, createdAt: u.createdAt.toISOString() })),
      recentAuditLogs: recentAuditLogs.map((l) => ({ ...l, createdAt: l.createdAt.toISOString() })),
    };
  } catch (error) {
    console.error('Database admin overview failed:', error);
    throw new Error('Could not load platform overview.', { cause: error });
  }
}
