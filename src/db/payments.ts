import crypto from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  activityLogs,
  contributionCycles,
  contributions,
  financialLedger,
  groupFinancialAccounts,
  groupMembers,
  notifications,
  paymentTransactions,
  profiles,
  savingsGroups,
} from './schema.ts';
import { GroupDomainError } from './groups.ts';
import { normalizeKenyanPhone } from '../shared/format.ts';
import { kesToCents } from '../shared/groups.ts';
import {
  getDarajaConfigStatus,
  initiateDarajaStkPush,
  queryDarajaStkStatus,
  type ParsedDarajaCallback,
} from '../services/payments/darajaProvider.ts';

function generatePaymentRef(prefix: string): string {
  const random = crypto.randomBytes(4).toString('hex').toUpperCase();
  const ts = Date.now().toString(36).toUpperCase();
  return `${prefix}-${ts}-${random}`;
}

function maskPhone(phone: string): string {
  if (phone.length < 7) return phone;
  return `${phone.slice(0, 6)}***${phone.slice(-3)}`;
}

function computeStatusAfterBalance(
  paidCents: number,
  obligationCents: number,
  dueDate: string,
): 'pending' | 'partial' | 'paid' | 'overdue' {
  if (paidCents >= obligationCents) return 'paid';
  const today = new Date().toISOString().slice(0, 10);
  if (dueDate < today) return 'overdue';
  if (paidCents > 0) return 'partial';
  return 'pending';
}

export async function initiateContributionStkPush(
  actorProfileId: string,
  input: {
    contributionId: string;
    amountKes: number;
    phoneNumber: string;
    mode?: 'live_daraja' | 'sandbox_flow';
  },
) {
  try {
    const phoneE164 = normalizeKenyanPhone(input.phoneNumber);
    if (!phoneE164) {
      throw new GroupDomainError('Enter a valid Kenyan M-Pesa phone number (e.g. 0712 345 678).', 400);
    }

    const amountCents = kesToCents(input.amountKes);
    if (amountCents < 100) {
      throw new GroupDomainError('Minimum M-Pesa contribution amount is KSh 1.', 400);
    }

    // Load contribution & group context
    const [contrib] = await db
      .select({
        id: contributions.id,
        groupId: contributions.groupId,
        userId: contributions.userId,
        obligationCents: contributions.obligationCents,
        paidCents: contributions.paidCents,
        status: contributions.status,
        groupName: savingsGroups.name,
        joinCode: savingsGroups.joinCode,
      })
      .from(contributions)
      .innerJoin(savingsGroups, eq(contributions.groupId, savingsGroups.id))
      .where(eq(contributions.id, input.contributionId))
      .limit(1);

    if (!contrib) {
      throw new GroupDomainError('Contribution obligation not found.', 404);
    }

    const [membership] = await db
      .select()
      .from(groupMembers)
      .where(and(eq(groupMembers.groupId, contrib.groupId), eq(groupMembers.userId, actorProfileId)))
      .limit(1);

    if (!membership || membership.status !== 'active') {
      throw new GroupDomainError('You are not an active member of this savings group.', 403);
    }

    const isManager = membership.role === 'admin' || membership.role === 'treasurer';
    if (contrib.userId !== actorProfileId && !isManager) {
      throw new GroupDomainError('You can only pay your own contribution obligation.', 403);
    }

    const [primaryAccount] = await db
      .select()
      .from(groupFinancialAccounts)
      .where(
        and(
          eq(groupFinancialAccounts.groupId, contrib.groupId),
          eq(groupFinancialAccounts.isPrimary, true),
        ),
      )
      .limit(1);

    const daraja = getDarajaConfigStatus();
    const wantsSandboxFlow = input.mode === 'sandbox_flow';

    if (wantsSandboxFlow && daraja.environment === 'production') {
      throw new GroupDomainError('Sandbox test flow is disabled in production.', 403);
    }

    if (!wantsSandboxFlow && !daraja.configured) {
      throw new GroupDomainError(
        'Safaricom Daraja API credentials are not configured on the server yet. Add DARAJA_* secrets or start a labelled Sandbox test payment.',
        503,
      );
    }

    const internalReference = generatePaymentRef(wantsSandboxFlow ? 'GS-SBX' : 'GS-MP');

    // Step 1: Record initiated transaction (NEVER credits ledger or paidCents!)
    const [txRecord] = await db
      .insert(paymentTransactions)
      .values({
        contributionId: contrib.id,
        groupId: contrib.groupId,
        userId: contrib.userId,
        destinationAccountId: primaryAccount?.id ?? null,
        provider: 'mpesa_daraja',
        environment: wantsSandboxFlow ? 'sandbox' : daraja.environment,
        amountCents,
        phoneE164,
        internalReference,
        status: 'initiated',
      })
      .returning();

    if (wantsSandboxFlow) {
      const checkoutId = `ws_CO_SBX_${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
      const merchantId = `SBX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

      await db
        .update(paymentTransactions)
        .set({
          merchantRequestId: merchantId,
          checkoutRequestId: checkoutId,
          status: 'pending_callback',
          resultDesc: 'Awaiting Sandbox callback confirmation',
          updatedAt: new Date(),
        })
        .where(eq(paymentTransactions.id, txRecord.id));

      if (contrib.status !== 'paid' && contrib.status !== 'partial') {
        await db
          .update(contributions)
          .set({ status: 'processing', updatedAt: new Date() })
          .where(eq(contributions.id, contrib.id));
      }

      return {
        transactionId: txRecord.id,
        internalReference,
        checkoutRequestId: checkoutId,
        environment: 'sandbox' as const,
        status: 'pending_callback' as const,
        customerMessage:
          'Sandbox test initiated. No real M-Pesa prompt was sent—choose a simulated Safaricom callback outcome below to verify ledger handling and idempotency.',
      };
    }

    // Step 2: Live Safaricom Daraja STK Push
    try {
      const stkResponse = await initiateDarajaStkPush({
        amountKesInteger: Math.max(1, Math.round(amountCents / 100)),
        phoneE164,
        accountReference: primaryAccount?.accountReference || contrib.joinCode,
        transactionDesc: 'GroupSave',
        transactionType:
          primaryAccount?.provider === 'daraja_till'
            ? 'CustomerBuyGoodsOnline'
            : 'CustomerPayBillOnline',
      });

      await db
        .update(paymentTransactions)
        .set({
          merchantRequestId: stkResponse.MerchantRequestID,
          checkoutRequestId: stkResponse.CheckoutRequestID,
          status: 'pending_callback',
          resultDesc: stkResponse.ResponseDescription,
          updatedAt: new Date(),
        })
        .where(eq(paymentTransactions.id, txRecord.id));

      if (contrib.status !== 'paid' && contrib.status !== 'partial') {
        await db
          .update(contributions)
          .set({ status: 'processing', updatedAt: new Date() })
          .where(eq(contributions.id, contrib.id));
      }

      return {
        transactionId: txRecord.id,
        internalReference,
        checkoutRequestId: stkResponse.CheckoutRequestID,
        environment: daraja.environment,
        status: 'pending_callback' as const,
        customerMessage:
          stkResponse.CustomerMessage ||
          'Check your phone and enter your M-Pesa PIN to complete payment.',
      };
    } catch (darajaError) {
      const reason =
        darajaError instanceof Error ? darajaError.message : 'Daraja STK Push initiation failed.';
      await db
        .update(paymentTransactions)
        .set({ status: 'failed', resultDesc: reason, updatedAt: new Date() })
        .where(eq(paymentTransactions.id, txRecord.id));
      throw new GroupDomainError(reason, 502);
    }
  } catch (error) {
    if (error instanceof GroupDomainError) throw error;
    console.error('STK Push initiation failed:', error);
    throw new Error('Could not initiate M-Pesa payment. Please try again.', { cause: error });
  }
}

/**
 * Idempotent transactional processor for Safaricom Daraja STK callbacks.
 * Handles duplicate webhook deliveries and prevents double-crediting.
 */
export async function processDarajaCallbackTransaction(
  callback: ParsedDarajaCallback,
  rawBody: Record<string, unknown>,
) {
  try {
    return await db.transaction(async (tx) => {
      const [paymentTx] = await tx
        .select()
        .from(paymentTransactions)
        .where(eq(paymentTransactions.checkoutRequestId, callback.checkoutRequestId))
        .limit(1);

      if (!paymentTx) {
        return { outcome: 'not_found' as const };
      }

      // Idempotency guard: already finalized transactions ignore replay webhooks
      if (['completed', 'failed', 'cancelled', 'timeout'].includes(paymentTx.status)) {
        return { outcome: 'duplicate' as const, status: paymentTx.status };
      }

      const now = new Date();

      const [contrib] = await tx
        .select({
          id: contributions.id,
          groupId: contributions.groupId,
          userId: contributions.userId,
          obligationCents: contributions.obligationCents,
          paidCents: contributions.paidCents,
          dueDate: contributionCycles.dueDate,
        })
        .from(contributions)
        .innerJoin(contributionCycles, eq(contributions.cycleId, contributionCycles.id))
        .where(eq(contributions.id, paymentTx.contributionId))
        .limit(1);

      if (!contrib) {
        return { outcome: 'not_found' as const };
      }

      // Failure / Cancellation / Timeout paths
      if (callback.resultCode !== 0) {
        const nextTxStatus =
          callback.resultCode === 1032
            ? 'cancelled'
            : callback.resultCode === 1037
              ? 'timeout'
              : 'failed';

        await tx
          .update(paymentTransactions)
          .set({
            status: nextTxStatus,
            resultCode: callback.resultCode,
            resultDesc: callback.resultDesc || 'Payment was not completed.',
            rawCallback: rawBody,
            callbackReceivedAt: now,
            updatedAt: now,
          })
          .where(eq(paymentTransactions.id, paymentTx.id));

        const restoredStatus = computeStatusAfterBalance(
          Number(contrib.paidCents),
          Number(contrib.obligationCents),
          contrib.dueDate,
        );

        await tx
          .update(contributions)
          .set({ status: restoredStatus, updatedAt: now })
          .where(eq(contributions.id, contrib.id));

        await tx.insert(notifications).values({
          userId: paymentTx.userId,
          groupId: paymentTx.groupId,
          type: 'payment_failed',
          title: 'Payment not completed',
          bodyPreview: `Payment ${paymentTx.internalReference} ended with status: ${nextTxStatus}.`,
          metadata: { transactionId: paymentTx.id, resultCode: callback.resultCode },
        });

        await tx.insert(activityLogs).values({
          groupId: paymentTx.groupId,
          actorId: paymentTx.userId,
          scope: 'group',
          eventType: 'payment_failed',
          summary: `Payment attempt ${paymentTx.internalReference} was ${nextTxStatus}.`,
          payload: { resultCode: callback.resultCode, isSandbox: paymentTx.environment === 'sandbox' },
        });

        return { outcome: 'processed_failure' as const, status: nextTxStatus };
      }

      // Success path (ResultCode === 0)
      const verifiedAmountCents =
        callback.amountCents && callback.amountCents > 0
          ? callback.amountCents
          : Number(paymentTx.amountCents);
      const receiptNumber =
        callback.mpesaReceiptNumber ||
        `MP${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

      // Guard against duplicate receipt numbers across different transactions
      const [dupReceipt] = await tx
        .select({ id: paymentTransactions.id })
        .from(paymentTransactions)
        .where(eq(paymentTransactions.mpesaReceiptNumber, receiptNumber))
        .limit(1);

      if (dupReceipt && dupReceipt.id !== paymentTx.id) {
        return { outcome: 'duplicate_receipt' as const, receiptNumber };
      }

      // Snapshot group savings before crediting for milestone checks
      const [groupRow] = await tx
        .select({ name: savingsGroups.name, targetAmountCents: savingsGroups.targetAmountCents })
        .from(savingsGroups)
        .where(eq(savingsGroups.id, paymentTx.groupId))
        .limit(1);

      const [beforeAgg] = await tx
        .select({
          netCents: sql<string>`COALESCE(SUM(CASE WHEN ${financialLedger.direction} = 'credit' THEN ${financialLedger.amountCents} ELSE -${financialLedger.amountCents} END), 0)`,
        })
        .from(financialLedger)
        .where(eq(financialLedger.groupId, paymentTx.groupId));

      const beforeTotal = Math.max(0, Number(beforeAgg?.netCents ?? 0));

      await tx
        .update(paymentTransactions)
        .set({
          status: 'completed',
          resultCode: 0,
          resultDesc: callback.resultDesc || 'Confirmed successfully.',
          mpesaReceiptNumber: receiptNumber,
          amountCents: verifiedAmountCents,
          rawCallback: rawBody,
          callbackReceivedAt: now,
          verifiedAt: now,
          updatedAt: now,
        })
        .where(eq(paymentTransactions.id, paymentTx.id));

      await tx.insert(financialLedger).values({
        groupId: paymentTx.groupId,
        accountId: paymentTx.destinationAccountId,
        contributionId: paymentTx.contributionId,
        transactionId: paymentTx.id,
        entryType: 'contribution',
        direction: 'credit',
        amountCents: verifiedAmountCents,
        currency: 'KES',
        referenceCode: receiptNumber,
        isSandbox: paymentTx.environment === 'sandbox',
        notes:
          paymentTx.environment === 'sandbox'
            ? `Sandbox M-Pesa confirmation (${receiptNumber})`
            : `Verified M-Pesa confirmation (${receiptNumber})`,
        recordedBy: paymentTx.userId,
      });

      const nextPaidCents = Number(contrib.paidCents) + verifiedAmountCents;
      const nextContribStatus = computeStatusAfterBalance(
        nextPaidCents,
        Number(contrib.obligationCents),
        contrib.dueDate,
      );

      await tx
        .update(contributions)
        .set({
          paidCents: nextPaidCents,
          status: nextContribStatus,
          lastPaidAt: now,
          updatedAt: now,
        })
        .where(eq(contributions.id, contrib.id));

      await tx.insert(activityLogs).values({
        groupId: paymentTx.groupId,
        actorId: paymentTx.userId,
        scope: 'group',
        eventType: 'contribution_confirmed',
        summary: `Verified ${paymentTx.environment === 'sandbox' ? 'Sandbox ' : ''}contribution received (${receiptNumber}).`,
        payload: {
          receiptNumber,
          amountCents: verifiedAmountCents,
          isSandbox: paymentTx.environment === 'sandbox',
        },
      });

      // Milestone detection (25%, 50%, 75%, 100%)
      const targetCents = Number(groupRow?.targetAmountCents ?? 0);
      if (targetCents > 0) {
        const beforePct = (beforeTotal / targetCents) * 100;
        const afterPct = ((beforeTotal + verifiedAmountCents) / targetCents) * 100;
        for (const milestone of [25, 50, 75, 100]) {
          if (beforePct < milestone && afterPct >= milestone) {
            await tx.insert(activityLogs).values({
              groupId: paymentTx.groupId,
              actorId: paymentTx.userId,
              scope: 'group',
              eventType: 'milestone_reached',
              summary: `Milestone achieved: ${milestone}% of the group savings target reached!`,
              payload: { milestone },
            });
          }
        }
      }

      // Lock-screen safe notification
      const [payer] = await tx
        .select({ notificationPrefs: profiles.notificationPrefs })
        .from(profiles)
        .where(eq(profiles.id, paymentTx.userId))
        .limit(1);

      const hideAmounts = payer?.notificationPrefs?.hideAmountsOnLockScreen ?? true;
      await tx.insert(notifications).values({
        userId: paymentTx.userId,
        groupId: paymentTx.groupId,
        type: 'contribution_paid',
        title:
          paymentTx.environment === 'sandbox'
            ? 'Sandbox contribution confirmed'
            : 'M-Pesa contribution confirmed',
        bodyPreview: hideAmounts
          ? `Your contribution receipt ${receiptNumber} has been verified.`
          : `Receipt ${receiptNumber} for KSh ${(verifiedAmountCents / 100).toLocaleString('en-KE')} confirmed.`,
        metadata: { receiptNumber, transactionId: paymentTx.id },
      });

      return { outcome: 'processed_success' as const, status: 'completed', receiptNumber };
    });
  } catch (error) {
    console.error('Callback processing failed:', error);
    throw new Error('Could not process payment callback.', { cause: error });
  }
}

export async function verifyPendingTransactionStatus(
  transactionId: string,
  actorProfileId: string,
) {
  const [txRow] = await db
    .select()
    .from(paymentTransactions)
    .where(eq(paymentTransactions.id, transactionId))
    .limit(1);

  if (!txRow) {
    throw new GroupDomainError('Transaction not found.', 404);
  }

  const [membership] = await db
    .select()
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, txRow.groupId), eq(groupMembers.userId, actorProfileId)))
    .limit(1);

  if (!membership || membership.status !== 'active') {
    throw new GroupDomainError('You do not have access to this transaction.', 403);
  }

  if (['completed', 'failed', 'cancelled', 'timeout'].includes(txRow.status)) {
    return { status: txRow.status, message: 'Transaction is already finalized.' };
  }

  if (!txRow.checkoutRequestId) {
    throw new GroupDomainError('Transaction has no Daraja CheckoutRequestID to verify.', 400);
  }

  const daraja = getDarajaConfigStatus();
  if (txRow.environment === 'sandbox' && !daraja.configured) {
    return {
      status: txRow.status,
      message:
        'Transaction is awaiting Sandbox callback. Use the Sandbox test outcome buttons or configure DARAJA_* secrets for live Daraja queries.',
    };
  }

  const query = await queryDarajaStkStatus(txRow.checkoutRequestId);
  if (query.ResultCode === undefined) {
    return {
      status: txRow.status,
      message: query.ResponseDescription || 'Still waiting for M-Pesa confirmation.',
    };
  }

  const code = Number(query.ResultCode);
  const result = await processDarajaCallbackTransaction(
    {
      merchantRequestId: query.MerchantRequestID ?? txRow.merchantRequestId ?? '',
      checkoutRequestId: txRow.checkoutRequestId,
      resultCode: code,
      resultDesc: query.ResultDesc ?? query.ResponseDescription ?? '',
      amountCents: code === 0 ? Number(txRow.amountCents) : undefined,
      mpesaReceiptNumber:
        code === 0 ? txRow.mpesaReceiptNumber || txRow.internalReference : undefined,
    },
    query as unknown as Record<string, unknown>,
  );

  return {
    status: result.outcome === 'processed_success' ? 'completed' : result.outcome === 'processed_failure' ? result.status : txRow.status,
    message: query.ResultDesc || 'Transaction status refreshed.',
  };
}

export async function getPaymentReceipt(transactionId: string, actorProfileId: string) {
  const [row] = await db
    .select({
      id: paymentTransactions.id,
      groupId: paymentTransactions.groupId,
      groupName: savingsGroups.name,
      memberId: paymentTransactions.userId,
      memberName: profiles.fullName,
      amountCents: paymentTransactions.amountCents,
      phoneE164: paymentTransactions.phoneE164,
      internalReference: paymentTransactions.internalReference,
      mpesaReceiptNumber: paymentTransactions.mpesaReceiptNumber,
      environment: paymentTransactions.environment,
      status: paymentTransactions.status,
      resultDesc: paymentTransactions.resultDesc,
      verifiedAt: paymentTransactions.verifiedAt,
      createdAt: paymentTransactions.createdAt,
      accountLabel: groupFinancialAccounts.accountLabel,
      accountProvider: groupFinancialAccounts.provider,
      shortcodeOrBankCode: groupFinancialAccounts.shortcodeOrBankCode,
    })
    .from(paymentTransactions)
    .innerJoin(savingsGroups, eq(paymentTransactions.groupId, savingsGroups.id))
    .innerJoin(profiles, eq(paymentTransactions.userId, profiles.id))
    .leftJoin(
      groupFinancialAccounts,
      eq(paymentTransactions.destinationAccountId, groupFinancialAccounts.id),
    )
    .where(eq(paymentTransactions.id, transactionId))
    .limit(1);

  if (!row) {
    throw new GroupDomainError('Receipt not found.', 404);
  }

  const [membership] = await db
    .select()
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, row.groupId), eq(groupMembers.userId, actorProfileId)))
    .limit(1);

  if (!membership || membership.status !== 'active') {
    throw new GroupDomainError('You do not have permission to view this receipt.', 403);
  }

  const isOwnerOrManager =
    row.memberId === actorProfileId ||
    membership.role === 'admin' ||
    membership.role === 'treasurer';

  return {
    id: row.id,
    groupName: row.groupName,
    memberName: row.memberName,
    amountCents: Number(row.amountCents),
    phoneDisplay: isOwnerOrManager ? row.phoneE164 : maskPhone(row.phoneE164),
    internalReference: row.internalReference,
    mpesaReceiptNumber: row.mpesaReceiptNumber,
    environment: row.environment,
    status: row.status,
    resultDesc: row.resultDesc,
    destinationAccount: row.accountLabel
      ? `${row.accountLabel} (${row.shortcodeOrBankCode})`
      : 'Unassigned Sandbox destination',
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}
