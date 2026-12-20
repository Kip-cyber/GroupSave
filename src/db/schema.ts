import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// All monetary values are stored as integer minor units (KES cents: 100 = KSh 1.00).

export interface NotificationPrefs {
  contributions: boolean;
  deadlines: boolean;
  overdue: boolean;
  invitations: boolean;
  chat: boolean;
  announcements: boolean;
  milestones: boolean;
  withdrawals: boolean;
  emailDigest: boolean;
  hideAmountsOnLockScreen: boolean;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  contributions: true,
  deadlines: true,
  overdue: true,
  invitations: true,
  chat: true,
  announcements: true,
  milestones: true,
  withdrawals: true,
  emailDigest: true,
  hideAmountsOnLockScreen: true,
};

// 1. User Profiles
export const profiles = pgTable(
  'profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    authUid: text('auth_uid').notNull().unique(),
    fullName: text('full_name').notNull(),
    email: text('email').notNull(),
    phoneE164: text('phone_e164'),
    avatarUrl: text('avatar_url'),
    phoneVerified: boolean('phone_verified').notNull().default(false),
    emailVerified: boolean('email_verified').notNull().default(false),
    platformRole: text('platform_role').notNull().default('user'),
    accountStatus: text('account_status').notNull().default('active'),
    onboardingCompleted: boolean('onboarding_completed').notNull().default(false),
    notificationPrefs: jsonb('notification_prefs')
      .$type<NotificationPrefs>()
      .notNull()
      .default(DEFAULT_NOTIFICATION_PREFS),
    deletionReason: text('deletion_reason'),
    deletionRequestedAt: timestamp('deletion_requested_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('idx_profiles_email').on(t.email),
    uniqueIndex('idx_profiles_phone_e164')
      .on(t.phoneE164)
      .where(sql`${t.phoneE164} IS NOT NULL`),
    index('idx_profiles_platform_role').on(t.platformRole),
    index('idx_profiles_account_status').on(t.accountStatus),
    check('chk_profiles_platform_role', sql`${t.platformRole} IN ('user', 'platform_admin')`),
    check(
      'chk_profiles_account_status',
      sql`${t.accountStatus} IN ('active', 'suspended', 'pending_deletion')`,
    ),
  ],
);

// 2. Savings Groups
export const savingsGroups = pgTable(
  'savings_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    savingsGoal: text('savings_goal').notNull(),
    currency: text('currency').notNull().default('KES'),
    targetAmountCents: bigint('target_amount_cents', { mode: 'number' }).notNull(),
    targetDate: date('target_date').notNull(),
    memberLimit: integer('member_limit').notNull(),
    status: text('status').notNull().default('draft'),
    joinCode: text('join_code').notNull().unique(),
    createdBy: uuid('created_by')
      .references(() => profiles.id)
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_savings_groups_created_by').on(t.createdBy),
    index('idx_savings_groups_status').on(t.status),
    check('chk_savings_groups_target_positive', sql`${t.targetAmountCents} > 0`),
    check('chk_savings_groups_member_limit', sql`${t.memberLimit} >= 2 AND ${t.memberLimit} <= 500`),
    check(
      'chk_savings_groups_status',
      sql`${t.status} IN ('draft', 'active', 'completed', 'archived')`,
    ),
  ],
);

// 3. Group Members
export const groupMembers = pgTable(
  'group_members',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    groupId: uuid('group_id')
      .references(() => savingsGroups.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => profiles.id)
      .notNull(),
    role: text('role').notNull().default('member'),
    status: text('status').notNull().default('active'),
    joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('idx_group_members_unique').on(t.groupId, t.userId),
    index('idx_group_members_user_id').on(t.userId),
    check('chk_group_members_role', sql`${t.role} IN ('admin', 'treasurer', 'member')`),
    check('chk_group_members_status', sql`${t.status} IN ('active', 'suspended', 'left')`),
  ],
);

// 4. Group Invitations
export const groupInvitations = pgTable(
  'group_invitations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    groupId: uuid('group_id')
      .references(() => savingsGroups.id, { onDelete: 'cascade' })
      .notNull(),
    invitedBy: uuid('invited_by')
      .references(() => profiles.id)
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    inviteeContact: text('invitee_contact'),
    maxUses: integer('max_uses'),
    useCount: integer('use_count').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_group_invitations_group_id').on(t.groupId),
    check('chk_group_invitations_uses', sql`${t.useCount} >= 0 AND (${t.maxUses} IS NULL OR ${t.useCount} <= ${t.maxUses})`),
  ],
);

// 5. Group Financial Accounts (Group-Owned Funds Model)
export const groupFinancialAccounts = pgTable(
  'group_financial_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    groupId: uuid('group_id')
      .references(() => savingsGroups.id, { onDelete: 'cascade' })
      .notNull(),
    provider: text('provider').notNull(),
    accountLabel: text('account_label').notNull(),
    shortcodeOrBankCode: text('shortcode_or_bank_code').notNull(),
    accountReference: text('account_reference').notNull(),
    verificationStatus: text('verification_status').notNull().default('unverified'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    isPrimary: boolean('is_primary').notNull().default(false),
    isSandbox: boolean('is_sandbox').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('idx_group_financial_accounts_primary')
      .on(t.groupId)
      .where(sql`${t.isPrimary} = true`),
    index('idx_group_financial_accounts_group_status').on(t.groupId, t.verificationStatus),
    check(
      'chk_group_financial_accounts_provider',
      sql`${t.provider} IN ('daraja_paybill', 'daraja_till', 'bank', 'licensed_psp')`,
    ),
    check(
      'chk_group_financial_accounts_verification',
      sql`${t.verificationStatus} IN ('unverified', 'pending', 'verified', 'rejected')`,
    ),
  ],
);

// 6. Contribution Plans
export const contributionPlans = pgTable(
  'contribution_plans',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    groupId: uuid('group_id')
      .references(() => savingsGroups.id, { onDelete: 'cascade' })
      .notNull(),
    amountPerMemberCents: bigint('amount_per_member_cents', { mode: 'number' }).notNull(),
    frequency: text('frequency').notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by')
      .references(() => profiles.id)
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_contribution_plans_group_id').on(t.groupId),
    check('chk_contribution_plans_amount', sql`${t.amountPerMemberCents} > 0`),
    check(
      'chk_contribution_plans_frequency',
      sql`${t.frequency} IN ('weekly', 'monthly', 'quarterly')`,
    ),
    check('chk_contribution_plans_dates', sql`${t.endDate} > ${t.startDate}`),
  ],
);

// 7. Contribution Cycles
export const contributionCycles = pgTable(
  'contribution_cycles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    planId: uuid('plan_id')
      .references(() => contributionPlans.id, { onDelete: 'cascade' })
      .notNull(),
    groupId: uuid('group_id')
      .references(() => savingsGroups.id, { onDelete: 'cascade' })
      .notNull(),
    cycleNumber: integer('cycle_number').notNull(),
    periodStart: date('period_start').notNull(),
    dueDate: date('due_date').notNull(),
    expectedMemberCount: integer('expected_member_count').notNull(),
    expectedTotalCents: bigint('expected_total_cents', { mode: 'number' }).notNull(),
    status: text('status').notNull().default('upcoming'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('idx_contribution_cycles_plan_num').on(t.planId, t.cycleNumber),
    index('idx_contribution_cycles_group_due').on(t.groupId, t.dueDate),
    check('chk_contribution_cycles_status', sql`${t.status} IN ('upcoming', 'open', 'closed')`),
    check('chk_contribution_cycles_expected', sql`${t.expectedTotalCents} >= 0`),
  ],
);

// 8. Member Contributions (Obligations)
export const contributions = pgTable(
  'contributions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    cycleId: uuid('cycle_id')
      .references(() => contributionCycles.id, { onDelete: 'cascade' })
      .notNull(),
    groupId: uuid('group_id')
      .references(() => savingsGroups.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => profiles.id)
      .notNull(),
    obligationCents: bigint('obligation_cents', { mode: 'number' }).notNull(),
    paidCents: bigint('paid_cents', { mode: 'number' }).notNull().default(0),
    status: text('status').notNull().default('pending'),
    lastPaidAt: timestamp('last_paid_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('idx_contributions_cycle_user').on(t.cycleId, t.userId),
    index('idx_contributions_group_status').on(t.groupId, t.status),
    index('idx_contributions_user_id').on(t.userId),
    check('chk_contributions_obligation', sql`${t.obligationCents} > 0`),
    check('chk_contributions_paid_non_neg', sql`${t.paidCents} >= 0`),
    check(
      'chk_contributions_status',
      sql`${t.status} IN ('pending', 'processing', 'paid', 'partial', 'overdue', 'failed')`,
    ),
  ],
);

// 9. Payment Transactions (M-Pesa Daraja)
export const paymentTransactions = pgTable(
  'payment_transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    contributionId: uuid('contribution_id')
      .references(() => contributions.id)
      .notNull(),
    groupId: uuid('group_id')
      .references(() => savingsGroups.id)
      .notNull(),
    userId: uuid('user_id')
      .references(() => profiles.id)
      .notNull(),
    destinationAccountId: uuid('destination_account_id').references(
      () => groupFinancialAccounts.id,
    ),
    provider: text('provider').notNull().default('mpesa_daraja'),
    environment: text('environment').notNull().default('sandbox'),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    phoneE164: text('phone_e164').notNull(),
    merchantRequestId: text('merchant_request_id'),
    checkoutRequestId: text('checkout_request_id'),
    mpesaReceiptNumber: text('mpesa_receipt_number'),
    internalReference: text('internal_reference').notNull().unique(),
    status: text('status').notNull().default('initiated'),
    resultCode: integer('result_code'),
    resultDesc: text('result_desc'),
    rawCallback: jsonb('raw_callback').$type<Record<string, unknown>>(),
    callbackReceivedAt: timestamp('callback_received_at', { withTimezone: true }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('idx_payment_tx_checkout_req')
      .on(t.checkoutRequestId)
      .where(sql`${t.checkoutRequestId} IS NOT NULL`),
    uniqueIndex('idx_payment_tx_mpesa_receipt')
      .on(t.mpesaReceiptNumber)
      .where(sql`${t.mpesaReceiptNumber} IS NOT NULL`),
    index('idx_payment_tx_group_status').on(t.groupId, t.status, t.createdAt),
    index('idx_payment_tx_user_id').on(t.userId, t.createdAt),
    check('chk_payment_tx_amount', sql`${t.amountCents} > 0`),
    check('chk_payment_tx_environment', sql`${t.environment} IN ('sandbox', 'production')`),
    check(
      'chk_payment_tx_status',
      sql`${t.status} IN ('initiated', 'pending_callback', 'completed', 'failed', 'cancelled', 'timeout')`,
    ),
  ],
);

// 10. Withdrawal Rules (Versioned)
export const withdrawalRules = pgTable(
  'withdrawal_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    groupId: uuid('group_id')
      .references(() => savingsGroups.id, { onDelete: 'cascade' })
      .notNull(),
    version: integer('version').notNull(),
    approvalModel: text('approval_model').notNull(),
    thresholdPercent: integer('threshold_percent'),
    minApprovers: integer('min_approvers'),
    effectiveFrom: timestamp('effective_from', { withTimezone: true }).defaultNow().notNull(),
    createdBy: uuid('created_by')
      .references(() => profiles.id)
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('idx_withdrawal_rules_group_version').on(t.groupId, t.version),
    check(
      'chk_withdrawal_rules_model',
      sql`${t.approvalModel} IN ('admin_only', 'majority', 'unanimous', 'threshold')`,
    ),
    check(
      'chk_withdrawal_rules_threshold',
      sql`${t.thresholdPercent} IS NULL OR (${t.thresholdPercent} >= 1 AND ${t.thresholdPercent} <= 100)`,
    ),
  ],
);

// 11. Withdrawal Requests
export const withdrawalRequests = pgTable(
  'withdrawal_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    groupId: uuid('group_id')
      .references(() => savingsGroups.id)
      .notNull(),
    ruleVersionId: uuid('rule_version_id')
      .references(() => withdrawalRules.id)
      .notNull(),
    requestedBy: uuid('requested_by')
      .references(() => profiles.id)
      .notNull(),
    destinationAccountId: uuid('destination_account_id')
      .references(() => groupFinancialAccounts.id)
      .notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('pending'),
    paymentReference: text('payment_reference'),
    executedAt: timestamp('executed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_withdrawal_requests_group_status').on(t.groupId, t.status),
    check('chk_withdrawal_requests_amount', sql`${t.amountCents} > 0`),
    check(
      'chk_withdrawal_requests_status',
      sql`${t.status} IN ('pending', 'approved', 'rejected', 'cancelled', 'executed', 'failed')`,
    ),
  ],
);

// 12. Withdrawal Approvals
export const withdrawalApprovals = pgTable(
  'withdrawal_approvals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    withdrawalRequestId: uuid('withdrawal_request_id')
      .references(() => withdrawalRequests.id, { onDelete: 'cascade' })
      .notNull(),
    approverId: uuid('approver_id')
      .references(() => profiles.id)
      .notNull(),
    decision: text('decision').notNull(),
    comment: text('comment'),
    decidedAt: timestamp('decided_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('idx_withdrawal_approvals_unique').on(t.withdrawalRequestId, t.approverId),
    check('chk_withdrawal_approvals_decision', sql`${t.decision} IN ('approve', 'reject')`),
  ],
);

// 13. Immutable Financial Ledger (Append-Only)
export const financialLedger = pgTable(
  'financial_ledger',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    groupId: uuid('group_id')
      .references(() => savingsGroups.id)
      .notNull(),
    accountId: uuid('account_id').references(() => groupFinancialAccounts.id),
    contributionId: uuid('contribution_id').references(() => contributions.id),
    transactionId: uuid('transaction_id').references(() => paymentTransactions.id),
    withdrawalRequestId: uuid('withdrawal_request_id').references(() => withdrawalRequests.id),
    entryType: text('entry_type').notNull(),
    direction: text('direction').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    currency: text('currency').notNull().default('KES'),
    referenceCode: text('reference_code').notNull(),
    reversesEntryId: uuid('reverses_entry_id').references((): AnyPgColumn => financialLedger.id),
    isSandbox: boolean('is_sandbox').notNull().default(true),
    notes: text('notes'),
    recordedBy: uuid('recorded_by').references(() => profiles.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('idx_ledger_tx_entry_type')
      .on(t.transactionId, t.entryType)
      .where(sql`${t.transactionId} IS NOT NULL`),
    index('idx_ledger_group_created').on(t.groupId, t.createdAt),
    check('chk_ledger_amount_positive', sql`${t.amountCents} > 0`),
    check(
      'chk_ledger_entry_type',
      sql`${t.entryType} IN ('contribution', 'withdrawal', 'refund', 'reversal', 'adjustment')`,
    ),
    check('chk_ledger_direction', sql`${t.direction} IN ('credit', 'debit')`),
  ],
);

// 14. Group Messages (Chat & Announcements)
export const groupMessages = pgTable(
  'group_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    groupId: uuid('group_id')
      .references(() => savingsGroups.id, { onDelete: 'cascade' })
      .notNull(),
    senderId: uuid('sender_id')
      .references(() => profiles.id)
      .notNull(),
    messageType: text('message_type').notNull().default('chat'),
    body: text('body').notNull(),
    attachmentUrl: text('attachment_url'),
    attachmentMeta: jsonb('attachment_meta').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('idx_group_messages_group_created').on(t.groupId, t.createdAt),
    check(
      'chk_group_messages_type',
      sql`${t.messageType} IN ('chat', 'announcement', 'system')`,
    ),
  ],
);

// 15. Activity & Audit Logs
export const activityLogs = pgTable(
  'activity_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    groupId: uuid('group_id').references(() => savingsGroups.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => profiles.id),
    eventType: text('event_type').notNull(),
    scope: text('scope').notNull().default('group'),
    summary: text('summary').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>(),
    reactions: jsonb('reactions').$type<Record<string, string[]>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_activity_logs_group_created').on(t.groupId, t.createdAt),
    index('idx_activity_logs_scope_created').on(t.scope, t.createdAt),
    check('chk_activity_logs_scope', sql`${t.scope} IN ('group', 'platform', 'security')`),
  ],
);

// 16. Notifications
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => profiles.id, { onDelete: 'cascade' })
      .notNull(),
    groupId: uuid('group_id').references(() => savingsGroups.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    title: text('title').notNull(),
    bodyPreview: text('body_preview').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    isRead: boolean('is_read').notNull().default(false),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_notifications_user_unread').on(t.userId, t.isRead, t.createdAt)],
);

// 17. Account Reconciliations
export const accountReconciliations = pgTable(
  'account_reconciliations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    groupId: uuid('group_id')
      .references(() => savingsGroups.id)
      .notNull(),
    accountId: uuid('account_id')
      .references(() => groupFinancialAccounts.id)
      .notNull(),
    reconciledBy: uuid('reconciled_by')
      .references(() => profiles.id)
      .notNull(),
    periodEnd: date('period_end').notNull(),
    ledgerBalanceCents: bigint('ledger_balance_cents', { mode: 'number' }).notNull(),
    externalBalanceCents: bigint('external_balance_cents', { mode: 'number' }).notNull(),
    discrepancyCents: bigint('discrepancy_cents', { mode: 'number' }).notNull(),
    status: text('status').notNull().default('matched'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_account_reconciliations_group_status').on(t.groupId, t.status, t.createdAt),
    check(
      'chk_account_reconciliations_status',
      sql`${t.status} IN ('matched', 'discrepancy', 'resolved')`,
    ),
  ],
);
