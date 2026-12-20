export const APPROVAL_MODELS = ['admin_only', 'majority', 'unanimous', 'threshold'] as const;
export type ApprovalModel = (typeof APPROVAL_MODELS)[number];

export type WithdrawalRequestStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'cancelled'
  | 'executed'
  | 'failed';

export interface WithdrawalRuleDto {
  id: string;
  groupId: string;
  version: number;
  approvalModel: ApprovalModel;
  thresholdPercent: number | null;
  minApprovers: number | null;
  effectiveFrom: string;
  createdByName: string;
  createdAt: string;
}

export interface WithdrawalApprovalDto {
  id: string;
  approverId: string;
  approverName: string;
  decision: 'approve' | 'reject';
  comment: string | null;
  decidedAt: string;
}

export interface WithdrawalRequestDto {
  id: string;
  groupId: string;
  ruleVersionId: string;
  ruleVersion: number;
  ruleModel: ApprovalModel;
  ruleThresholdPercent: number | null;
  ruleMinApprovers: number | null;
  requestedBy: string;
  requestedByName: string;
  destinationAccountId: string;
  destinationAccountLabel: string;
  destinationAccountProvider: string;
  destinationIsSandbox: boolean;
  amountCents: number;
  reason: string;
  status: WithdrawalRequestStatus;
  paymentReference: string | null;
  executedAt: string | null;
  createdAt: string;
  approvals: WithdrawalApprovalDto[];
  approveCount: number;
  rejectCount: number;
  eligibleVoterCount: number;
  requiredApprovals: number;
  currentUserVote: 'approve' | 'reject' | null;
  canCurrentUserVote: boolean;
  canCurrentUserCancel: boolean;
  canCurrentUserExecute: boolean;
}

export interface GroupBalanceBreakdownDto {
  ledgerBalanceCents: number;
  reservedCents: number;
  availableBalanceCents: number;
  openDiscrepancyCount: number;
}

export interface WithdrawalOverviewDto {
  activeRule: WithdrawalRuleDto | null;
  ruleHistory: WithdrawalRuleDto[];
  balance: GroupBalanceBreakdownDto;
  activeMemberCount: number;
  activeAdminCount: number;
  canRequestWithdrawal: boolean;
  requests: WithdrawalRequestDto[];
}

export interface AdminUserRowDto {
  id: string;
  fullName: string;
  email: string;
  phoneE164: string | null;
  platformRole: 'user' | 'platform_admin';
  accountStatus: 'active' | 'suspended' | 'pending_deletion';
  groupCount: number;
  createdAt: string;
}

export interface AdminGroupRowDto {
  id: string;
  name: string;
  status: string;
  memberLimit: number;
  activeMemberCount: number;
  verifiedAccountCount: number;
  ledgerNetCents: number;
  openDiscrepancyCount: number;
  createdAt: string;
}

export interface AdminTransactionRowDto {
  id: string;
  internalReference: string;
  groupName: string;
  userName: string;
  environment: 'sandbox' | 'production';
  amountCents: number;
  status: string;
  mpesaReceiptNumber: string | null;
  createdAt: string;
}

export interface AdminDiscrepancyRowDto {
  id: string;
  groupName: string;
  accountLabel: string;
  periodEnd: string;
  ledgerBalanceCents: number;
  externalBalanceCents: number;
  discrepancyCents: number;
  status: 'matched' | 'discrepancy' | 'resolved';
  notes: string | null;
  createdAt: string;
}

export interface AdminAuditLogRowDto {
  id: string;
  scope: 'group' | 'platform' | 'security';
  eventType: string;
  summary: string;
  groupName: string | null;
  actorName: string | null;
  createdAt: string;
}

export interface AdminOverviewExpandedDto {
  metrics: {
    totalUsers: number;
    suspendedUsers: number;
    totalGroups: number;
    activeGroups: number;
    totalTransactions: number;
    completedTransactions: number;
    failedTransactions: number;
    openDiscrepancies: number;
    pendingWithdrawals: number;
    totalSandboxVolumeCents: number;
    totalLiveVolumeCents: number;
  };
  users: AdminUserRowDto[];
  groups: AdminGroupRowDto[];
  transactions: AdminTransactionRowDto[];
  discrepancies: AdminDiscrepancyRowDto[];
  auditLogs: AdminAuditLogRowDto[];
}
