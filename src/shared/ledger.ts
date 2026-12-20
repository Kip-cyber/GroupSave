import { z } from 'zod';

export const recordSandboxPaymentSchema = z.object({
  amountKes: z.number().finite().positive('Amount must be greater than zero.').max(50_000_000),
  phoneNumber: z.string().trim().max(24).optional(),
  note: z.string().trim().max(200).optional(),
});

export const reverseLedgerEntrySchema = z.object({
  reason: z.string().trim().min(5, 'Provide a reason for this compensating reversal.').max(300),
});

export const createReconciliationSchema = z.object({
  accountId: z.string().uuid('Select a destination account.'),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Select a valid period end date.'),
  externalBalanceKes: z.number().finite().min(0, 'External balance cannot be negative.').max(1_000_000_000),
  notes: z.string().trim().max(500).optional(),
});

export const resolveReconciliationSchema = z.object({
  notes: z.string().trim().min(5, 'Add resolution notes describing how the discrepancy was resolved.').max(500),
});

export interface CycleDto {
  id: string;
  planId: string;
  cycleNumber: number;
  periodStart: string;
  dueDate: string;
  expectedMemberCount: number;
  expectedTotalCents: number;
  collectedCents: number;
  status: 'upcoming' | 'open' | 'closed';
}

export interface ContributionRowDto {
  id: string;
  cycleId: string;
  cycleNumber: number;
  dueDate: string;
  userId: string;
  memberName: string;
  memberEmail: string;
  obligationCents: number;
  paidCents: number;
  remainingCents: number;
  status: 'pending' | 'processing' | 'paid' | 'partial' | 'overdue' | 'failed';
  lastPaidAt: string | null;
}

export interface LedgerEntryDto {
  id: string;
  groupId: string;
  groupName?: string;
  contributionId: string | null;
  transactionId: string | null;
  entryType: 'contribution' | 'withdrawal' | 'refund' | 'reversal' | 'adjustment';
  direction: 'credit' | 'debit';
  amountCents: number;
  runningBalanceCents?: number;
  currency: string;
  referenceCode: string;
  reversesEntryId: string | null;
  alreadyReversed: boolean;
  isSandbox: boolean;
  notes: string | null;
  recordedByName: string | null;
  createdAt: string;
}

export interface PaymentTransactionDto {
  id: string;
  groupId: string;
  groupName: string;
  contributionId: string;
  userId: string;
  memberName: string;
  provider: string;
  environment: 'sandbox' | 'production';
  amountCents: number;
  phoneE164: string;
  internalReference: string;
  mpesaReceiptNumber: string | null;
  status: 'initiated' | 'pending_callback' | 'completed' | 'failed' | 'cancelled' | 'timeout';
  resultDesc: string | null;
  createdAt: string;
}

export interface ReconciliationDto {
  id: string;
  accountId: string;
  accountLabel: string;
  reconciledByName: string;
  periodEnd: string;
  ledgerBalanceCents: number;
  externalBalanceCents: number;
  discrepancyCents: number;
  status: 'matched' | 'discrepancy' | 'resolved';
  notes: string | null;
  createdAt: string;
}
