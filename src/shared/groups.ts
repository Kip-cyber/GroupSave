import { z } from 'zod';

export type GroupRole = 'admin' | 'treasurer' | 'member';
export type GroupStatus = 'draft' | 'active' | 'completed' | 'archived';
export type MemberStatus = 'active' | 'suspended' | 'left';
export type ContributionFrequency = 'weekly' | 'monthly' | 'quarterly';
export type FinancialProvider = 'daraja_paybill' | 'daraja_till' | 'bank' | 'licensed_psp';

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

export function kesToCents(kes: number): number {
  return Math.round(kes * 100);
}

export const createGroupSchema = z
  .object({
    name: z.string().trim().min(3, 'Group name must be at least 3 characters.').max(80),
    description: z.string().trim().max(500).default(''),
    savingsGoal: z.string().trim().min(3, 'Describe your shared savings goal.').max(160),
    targetAmountKes: z.number().finite().positive('Target amount must be greater than zero.').max(500_000_000),
    targetDate: z.string().regex(isoDateRegex, 'Select a valid target date.'),
    memberLimit: z.number().int().min(2, 'Minimum 2 members.').max(500, 'Maximum 500 members.'),
    contributionAmountKes: z
      .number()
      .finite()
      .positive('Contribution amount must be greater than zero.')
      .max(50_000_000),
    frequency: z.enum(['weekly', 'monthly', 'quarterly']),
    startDate: z.string().regex(isoDateRegex, 'Select a valid start date.'),
    endDate: z.string().regex(isoDateRegex, 'Select a valid end date.'),
    destinationAccount: z
      .object({
        provider: z.enum(['daraja_paybill', 'daraja_till', 'bank', 'licensed_psp']),
        accountLabel: z.string().trim().min(2).max(80),
        shortcodeOrBankCode: z.string().trim().min(3).max(40),
        accountReference: z.string().trim().min(2).max(60),
      })
      .optional(),
  })
  .refine((data) => data.endDate > data.startDate, {
    message: 'Plan end date must be after start date.',
    path: ['endDate'],
  });

export const updateGroupSchema = z.object({
  name: z.string().trim().min(3).max(80).optional(),
  description: z.string().trim().max(500).optional(),
  savingsGoal: z.string().trim().min(3).max(160).optional(),
  targetAmountKes: z.number().finite().positive().max(500_000_000).optional(),
  targetDate: z.string().regex(isoDateRegex).optional(),
  memberLimit: z.number().int().min(2).max(500).optional(),
  status: z.enum(['draft', 'active', 'completed', 'archived']).optional(),
});

export const upsertPlanSchema = z
  .object({
    amountPerMemberKes: z.number().finite().positive().max(50_000_000),
    frequency: z.enum(['weekly', 'monthly', 'quarterly']),
    startDate: z.string().regex(isoDateRegex),
    endDate: z.string().regex(isoDateRegex),
    isActive: z.boolean().default(true),
  })
  .refine((data) => data.endDate > data.startDate, {
    message: 'End date must be after start date.',
    path: ['endDate'],
  });

export const addFinancialAccountSchema = z.object({
  provider: z.enum(['daraja_paybill', 'daraja_till', 'bank', 'licensed_psp']),
  accountLabel: z.string().trim().min(2, 'Enter an account label.').max(80),
  shortcodeOrBankCode: z.string().trim().min(3, 'Enter a shortcode or bank code.').max(40),
  accountReference: z.string().trim().min(2, 'Enter an account number or reference.').max(60),
  isPrimary: z.boolean().default(true),
});

export const createInvitationSchema = z.object({
  inviteeContact: z.string().trim().max(120).optional(),
  expiresInHours: z.number().int().min(1).max(24 * 90).default(24 * 7),
  maxUses: z.number().int().min(1).max(500).nullable().optional(),
});

export const joinGroupSchema = z
  .object({
    joinCode: z.string().trim().max(32).optional(),
    inviteToken: z.string().trim().max(128).optional(),
  })
  .refine((data) => Boolean(data.joinCode?.trim() || data.inviteToken?.trim()), {
    message: 'Enter a group joining code or invitation token.',
  });

export const updateMemberSchema = z.object({
  role: z.enum(['admin', 'treasurer', 'member']).optional(),
  status: z.enum(['active', 'suspended', 'left']).optional(),
});

export const postAnnouncementSchema = z.object({
  body: z.string().trim().min(3, 'Announcement cannot be empty.').max(2000),
});

export interface GroupListItemDto {
  id: string;
  name: string;
  description: string;
  savingsGoal: string;
  status: GroupStatus;
  role: GroupRole;
  joinCode: string;
  targetAmountCents: number;
  savedAmountCents: number;
  targetDate: string;
  memberLimit: number;
  activeMemberCount: number;
  planAmountCents: number | null;
  planFrequency: ContributionFrequency | null;
  createdAt: string;
}

export interface GroupDetailDto {
  group: {
    id: string;
    name: string;
    description: string;
    savingsGoal: string;
    currency: string;
    status: GroupStatus;
    joinCode: string;
    targetAmountCents: number;
    targetDate: string;
    memberLimit: number;
    createdAt: string;
    updatedAt: string;
  };
  currentUserRole: GroupRole;
  metrics: {
    activeMemberCount: number;
    totalSavedCents: number;
    remainingTargetCents: number;
    progressPercent: number;
    expectedPerCycleCurrentCents: number;
    expectedPerCycleFullCents: number;
    receivedContributionsCents: number;
    pendingContributionsCents: number;
    overdueContributionsCents: number;
  };
  activePlan: {
    id: string;
    amountPerMemberCents: number;
    frequency: ContributionFrequency;
    startDate: string;
    endDate: string;
    isActive: boolean;
  } | null;
  accounts: Array<{
    id: string;
    provider: FinancialProvider;
    accountLabel: string;
    shortcodeOrBankCode: string;
    accountReference: string;
    verificationStatus: string;
    isPrimary: boolean;
    isSandbox: boolean;
    createdAt: string;
  }>;
  members: Array<{
    id: string;
    userId: string;
    fullName: string;
    email: string;
    avatarUrl: string | null;
    role: GroupRole;
    status: MemberStatus;
    joinedAt: string;
  }>;
  invitations: Array<{
    id: string;
    inviteeContact: string | null;
    maxUses: number | null;
    useCount: number;
    expiresAt: string;
    revokedAt: string | null;
    createdAt: string;
  }>;
  announcements: Array<{
    id: string;
    senderName: string;
    body: string;
    createdAt: string;
  }>;
  activity: Array<{
    id: string;
    eventType: string;
    scope: string;
    summary: string;
    createdAt: string;
  }>;
}
