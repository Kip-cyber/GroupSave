import { db } from '../../db/index.ts';
import { notifications, profiles } from '../../db/schema.ts';
import { eq } from 'drizzle-orm';

export interface NotificationInput {
  userId: string;
  groupId?: string | null;
  type:
    | 'welcome'
    | 'contribution_paid'
    | 'payment_failed'
    | 'deadline_upcoming'
    | 'contribution_overdue'
    | 'group_invitation'
    | 'chat_message'
    | 'announcement'
    | 'milestone'
    | 'withdrawal_request'
    | 'withdrawal_decision';
  title: string;
  detailedPreview: string;
  redactedPreview: string;
  metadata?: Record<string, unknown>;
}

/**
 * Persists an in-app notification while respecting the user's lock-screen privacy preference.
 */
export async function createNotification(input: NotificationInput): Promise<void> {
  try {
    const [recipient] = await db
      .select({ notificationPrefs: profiles.notificationPrefs })
      .from(profiles)
      .where(eq(profiles.id, input.userId))
      .limit(1);

    const hideAmounts = recipient?.notificationPrefs?.hideAmountsOnLockScreen ?? true;

    await db.insert(notifications).values({
      userId: input.userId,
      groupId: input.groupId ?? null,
      type: input.type,
      title: input.title,
      bodyPreview: hideAmounts ? input.redactedPreview : input.detailedPreview,
      metadata: input.metadata ?? null,
    });
  } catch (error) {
    console.error('Notification creation failed:', error);
  }
}
