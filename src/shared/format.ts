import { z } from 'zod';

/**
 * Formats integer Kenyan cents (100 = KSh 1.00) into a crisp display string.
 */
export function formatKes(cents: number, options?: { showDecimals?: boolean }): string {
  const safeCents = Number.isFinite(cents) ? cents : 0;
  const shillings = safeCents / 100;
  const showDecimals = options?.showDecimals ?? safeCents % 100 !== 0;
  const formatted = new Intl.NumberFormat('en-KE', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(shillings);
  return `KSh ${formatted}`;
}

/**
 * Normalizes Kenyan phone numbers (07..., 01..., +254..., 254...) to E.164 digits without '+'.
 * Returns null if the input is not a valid Kenyan mobile number.
 */
export function normalizeKenyanPhone(raw: string): string | null {
  const cleaned = raw.replace(/[\s\-()]/g, '');
  if (/^\+254(7|1)\d{8}$/.test(cleaned)) {
    return cleaned.slice(1);
  }
  if (/^254(7|1)\d{8}$/.test(cleaned)) {
    return cleaned;
  }
  if (/^0(7|1)\d{8}$/.test(cleaned)) {
    return `254${cleaned.slice(1)}`;
  }
  if (/^(7|1)\d{8}$/.test(cleaned)) {
    return `254${cleaned}`;
  }
  return null;
}

export function formatPhoneDisplay(phoneE164: string | null | undefined): string {
  if (!phoneE164) return 'Not added';
  const digits = phoneE164.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('254')) {
    return `+254 ${digits.slice(3, 6)} ${digits.slice(6, 9)} ${digits.slice(9)}`;
  }
  return phoneE164;
}

export const notificationPrefsSchema = z.object({
  contributions: z.boolean(),
  deadlines: z.boolean(),
  overdue: z.boolean(),
  invitations: z.boolean(),
  chat: z.boolean(),
  announcements: z.boolean(),
  milestones: z.boolean(),
  withdrawals: z.boolean(),
  emailDigest: z.boolean(),
  hideAmountsOnLockScreen: z.boolean(),
});

export const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter at least 2 characters.').max(100, 'Name is too long.').optional(),
  phoneNumber: z
    .string()
    .trim()
    .max(24)
    .refine(
      (val) => val === '' || normalizeKenyanPhone(val) !== null,
      'Enter a valid Kenyan phone number (e.g., 0712 345 678 or +254712345678).',
    )
    .optional(),
  onboardingCompleted: z.boolean().optional(),
  notificationPrefs: notificationPrefsSchema.optional(),
});

export const deleteRequestSchema = z.object({
  reason: z.string().trim().max(400).optional(),
  confirmationText: z.literal('DELETE', {
    message: 'Type DELETE to confirm your account deletion request.',
  }),
});

export interface ProfileDto {
  id: string;
  fullName: string;
  email: string;
  phoneE164: string | null;
  avatarUrl: string | null;
  phoneVerified: boolean;
  emailVerified: boolean;
  platformRole: 'user' | 'platform_admin';
  accountStatus: 'active' | 'suspended' | 'pending_deletion';
  onboardingCompleted: boolean;
  notificationPrefs: z.infer<typeof notificationPrefsSchema>;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardSummaryDto {
  groupCount: number;
  totalPersonalContributionsCents: number;
  outstandingObligationsCents: number;
  upcomingDeadlinesCount: number;
  unreadNotificationsCount: number;
  pendingTransactionsCount: number;
  darajaSandboxConfigured: boolean;
  groups: Array<{
    id: string;
    name: string;
    savingsGoal: string;
    status: string;
    role: string;
    targetAmountCents: number;
    targetDate: string;
    memberLimit: number;
  }>;
  recentActivity: Array<{
    id: string;
    groupId: string | null;
    eventType: string;
    scope: string;
    summary: string;
    createdAt: string;
  }>;
}
