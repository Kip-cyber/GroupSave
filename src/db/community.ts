import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import { db } from './index.ts';
import {
  activityLogs,
  groupMembers,
  groupMessages,
  notifications,
  profiles,
  savingsGroups,
} from './schema.ts';
import { GroupDomainError } from './groups.ts';

export const ALLOWED_REACTIONS = ['cheer', 'support', 'milestone'] as const;
export type ReactionKey = (typeof ALLOWED_REACTIONS)[number];

export interface GroupMessageDto {
  id: string;
  groupId: string;
  senderId: string;
  senderName: string;
  senderAvatarUrl: string | null;
  messageType: 'chat' | 'announcement' | 'system';
  body: string;
  attachmentUrl: string | null;
  attachmentMeta: {
    fileName?: string;
    mimeType?: string;
    sizeBytes?: number;
  } | null;
  deleted: boolean;
  createdAt: string;
}

export interface ActivityFeedItemDto {
  id: string;
  groupId: string | null;
  groupName: string | null;
  eventType: string;
  scope: string;
  summary: string;
  payload: Record<string, unknown> | null;
  reactions: Record<string, string[]>;
  createdAt: string;
}

async function requireActiveMember(groupId: string, profileId: string) {
  const [membership] = await db
    .select()
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, profileId)))
    .limit(1);

  if (!membership || membership.status !== 'active') {
    throw new GroupDomainError('Only authorised group members can access this chat.', 403);
  }
  return membership;
}

export async function listGroupMessages(
  groupId: string,
  profileId: string,
): Promise<GroupMessageDto[]> {
  try {
    await requireActiveMember(groupId, profileId);

    const rows = await db
      .select({
        id: groupMessages.id,
        groupId: groupMessages.groupId,
        senderId: groupMessages.senderId,
        senderName: profiles.fullName,
        senderAvatarUrl: profiles.avatarUrl,
        messageType: groupMessages.messageType,
        body: groupMessages.body,
        attachmentUrl: groupMessages.attachmentUrl,
        attachmentMeta: groupMessages.attachmentMeta,
        deletedAt: groupMessages.deletedAt,
        createdAt: groupMessages.createdAt,
      })
      .from(groupMessages)
      .innerJoin(profiles, eq(groupMessages.senderId, profiles.id))
      .where(eq(groupMessages.groupId, groupId))
      .orderBy(asc(groupMessages.createdAt))
      .limit(200);

    return rows.map((r) => ({
      id: r.id,
      groupId: r.groupId,
      senderId: r.senderId,
      senderName: r.senderName,
      senderAvatarUrl: r.senderAvatarUrl,
      messageType: r.messageType as GroupMessageDto['messageType'],
      body: r.deletedAt ? 'This message was deleted.' : r.body,
      attachmentUrl: r.deletedAt ? null : r.attachmentUrl,
      attachmentMeta: r.deletedAt ? null : (r.attachmentMeta as GroupMessageDto['attachmentMeta']),
      deleted: Boolean(r.deletedAt),
      createdAt: r.createdAt.toISOString(),
    }));
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database list group messages failed:', error);
    throw new Error('Could not load group messages.', { cause: error });
  }
}

export async function sendGroupMessage(
  groupId: string,
  senderId: string,
  input: {
    body: string;
    messageType?: 'chat' | 'announcement';
    attachmentDataUrl?: string;
    attachmentMeta?: {
      fileName: string;
      mimeType: string;
      sizeBytes: number;
    };
  },
) {
  try {
    const membership = await requireActiveMember(groupId, senderId);
    const type = input.messageType === 'announcement' ? 'announcement' : 'chat';

    if (type === 'announcement' && membership.role !== 'admin' && membership.role !== 'treasurer') {
      throw new GroupDomainError('Only group admins or treasurers can post announcements.', 403);
    }

    const [group] = await db
      .select({ name: savingsGroups.name })
      .from(savingsGroups)
      .where(eq(savingsGroups.id, groupId))
      .limit(1);

    const [created] = await db
      .insert(groupMessages)
      .values({
        groupId,
        senderId,
        messageType: type,
        body: input.body,
        attachmentUrl: input.attachmentDataUrl ?? null,
        attachmentMeta: input.attachmentMeta ?? null,
      })
      .returning();

    if (type === 'announcement') {
      await db.insert(activityLogs).values({
        groupId,
        actorId: senderId,
        scope: 'group',
        eventType: 'announcement_published',
        summary: 'Published a group announcement.',
      });
    }

    // Notify other active members respecting notification preferences
    const recipients = await db
      .select({
        userId: groupMembers.userId,
        notificationPrefs: profiles.notificationPrefs,
      })
      .from(groupMembers)
      .innerJoin(profiles, eq(groupMembers.userId, profiles.id))
      .where(
        and(
          eq(groupMembers.groupId, groupId),
          eq(groupMembers.status, 'active'),
          ne(groupMembers.userId, senderId),
        ),
      );

    for (const r of recipients) {
      const wantsNotif =
        type === 'announcement' ? r.notificationPrefs?.announcements : r.notificationPrefs?.chat;
      if (wantsNotif) {
        await db.insert(notifications).values({
          userId: r.userId,
          groupId,
          type: type === 'announcement' ? 'announcement' : 'chat_message',
          title:
            type === 'announcement'
              ? `Announcement in ${group?.name ?? 'your group'}`
              : `New message in ${group?.name ?? 'your group'}`,
          bodyPreview:
            type === 'announcement'
              ? input.body.slice(0, 120)
              : 'Open GroupSave to read the latest message.',
          metadata: { groupId, messageId: created.id },
        });
      }
    }

    return created;
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database send group message failed:', error);
    throw new Error('Could not send message.', { cause: error });
  }
}

export async function softDeleteGroupMessage(
  groupId: string,
  messageId: string,
  actorProfileId: string,
) {
  try {
    const membership = await requireActiveMember(groupId, actorProfileId);
    const [msg] = await db
      .select()
      .from(groupMessages)
      .where(and(eq(groupMessages.id, messageId), eq(groupMessages.groupId, groupId)))
      .limit(1);

    if (!msg) {
      throw new GroupDomainError('Message not found.', 404);
    }

    const canDelete = msg.senderId === actorProfileId || membership.role === 'admin';
    if (!canDelete) {
      throw new GroupDomainError('You can only delete your own messages.', 403);
    }

    await db
      .update(groupMessages)
      .set({ deletedAt: new Date() })
      .where(eq(groupMessages.id, messageId));
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database delete message failed:', error);
    throw new Error('Could not delete message.', { cause: error });
  }
}

export async function listGroupActivity(
  groupId: string,
  profileId: string,
): Promise<ActivityFeedItemDto[]> {
  try {
    await requireActiveMember(groupId, profileId);

    const [group] = await db
      .select({ name: savingsGroups.name })
      .from(savingsGroups)
      .where(eq(savingsGroups.id, groupId))
      .limit(1);

    const rows = await db
      .select()
      .from(activityLogs)
      .where(eq(activityLogs.groupId, groupId))
      .orderBy(desc(activityLogs.createdAt))
      .limit(50);

    return rows.map((r) => ({
      id: r.id,
      groupId: r.groupId,
      groupName: group?.name ?? null,
      eventType: r.eventType,
      scope: r.scope,
      summary: r.summary,
      payload: r.payload,
      reactions: r.reactions ?? {},
      createdAt: r.createdAt.toISOString(),
    }));
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database list group activity failed:', error);
    throw new Error('Could not load group activity.', { cause: error });
  }
}

export async function toggleActivityReaction(
  groupId: string,
  activityId: string,
  actorProfileId: string,
  reaction: ReactionKey,
) {
  try {
    await requireActiveMember(groupId, actorProfileId);

    return await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(activityLogs)
        .where(and(eq(activityLogs.id, activityId), eq(activityLogs.groupId, groupId)))
        .limit(1);

      if (!row) {
        throw new GroupDomainError('Activity item not found.', 404);
      }

      const current: Record<string, string[]> = { ...(row.reactions ?? {}) };
      const existingUsers = Array.isArray(current[reaction]) ? [...current[reaction]] : [];
      const idx = existingUsers.indexOf(actorProfileId);
      if (idx >= 0) {
        existingUsers.splice(idx, 1);
      } else {
        existingUsers.push(actorProfileId);
      }
      current[reaction] = existingUsers;

      const [updated] = await tx
        .update(activityLogs)
        .set({ reactions: current })
        .where(eq(activityLogs.id, activityId))
        .returning();

      return updated.reactions ?? {};
    });
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('Database toggle reaction failed:', error);
    throw new Error('Could not update reaction.', { cause: error });
  }
}

export async function getCommunityOverview(profileId: string) {
  try {
    const memberships = await db
      .select({
        groupId: savingsGroups.id,
        name: savingsGroups.name,
        savingsGoal: savingsGroups.savingsGoal,
        role: groupMembers.role,
      })
      .from(groupMembers)
      .innerJoin(savingsGroups, eq(groupMembers.groupId, savingsGroups.id))
      .where(and(eq(groupMembers.userId, profileId), eq(groupMembers.status, 'active')))
      .orderBy(desc(savingsGroups.updatedAt));

    if (memberships.length === 0) {
      return { channels: [], feed: [] };
    }

    const groupIds = memberships.map((m) => m.groupId);
    const groupNameMap = new Map(memberships.map((m) => [m.groupId, m.name]));

    const latestMessages = await db
      .select({
        groupId: groupMessages.groupId,
        body: groupMessages.body,
        deletedAt: groupMessages.deletedAt,
        createdAt: groupMessages.createdAt,
      })
      .from(groupMessages)
      .where(inArray(groupMessages.groupId, groupIds))
      .orderBy(desc(groupMessages.createdAt))
      .limit(100);

    const lastMsgByGroup = new Map<string, { body: string; createdAt: string }>();
    for (const m of latestMessages) {
      if (!lastMsgByGroup.has(m.groupId)) {
        lastMsgByGroup.set(m.groupId, {
          body: m.deletedAt ? 'Message deleted' : m.body.slice(0, 72),
          createdAt: m.createdAt.toISOString(),
        });
      }
    }

    const feedRows = await db
      .select()
      .from(activityLogs)
      .where(inArray(activityLogs.groupId, groupIds))
      .orderBy(desc(activityLogs.createdAt))
      .limit(30);

    return {
      channels: memberships.map((m) => ({
        groupId: m.groupId,
        name: m.name,
        savingsGoal: m.savingsGoal,
        role: m.role,
        lastMessage: lastMsgByGroup.get(m.groupId) ?? null,
      })),
      feed: feedRows.map((r) => ({
        id: r.id,
        groupId: r.groupId,
        groupName: r.groupId ? groupNameMap.get(r.groupId) ?? null : null,
        eventType: r.eventType,
        scope: r.scope,
        summary: r.summary,
        payload: r.payload,
        reactions: r.reactions ?? {},
        createdAt: r.createdAt.toISOString(),
      })),
    };
  } catch (error) {
    console.error('Database community overview failed:', error);
    throw new Error('Could not load community channels.', { cause: error });
  }
}
