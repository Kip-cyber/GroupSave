import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { GroupDomainError } from '../db/groups.ts';
import {
  getPaymentReceipt,
  initiateContributionStkPush,
  processDarajaCallbackTransaction,
  verifyPendingTransactionStatus,
} from '../db/payments.ts';
import { db } from '../db/index.ts';
import { groupMembers, paymentTransactions } from '../db/schema.ts';
import { and, eq } from 'drizzle-orm';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  getDarajaConfigStatus,
  parseStkCallbackPayload,
} from '../services/payments/darajaProvider.ts';

const router = Router();
const uuidSchema = z.string().uuid('Invalid identifier.');

const stkPushSchema = z.object({
  contributionId: z.string().uuid('Invalid contribution obligation.'),
  amountKes: z.number().finite().min(1, 'Minimum amount is KSh 1.').max(150_000, 'Single STK Push max is KSh 150,000.'),
  phoneNumber: z.string().trim().min(9, 'Enter your M-Pesa phone number.').max(24),
  mode: z.enum(['live_daraja', 'sandbox_flow']).optional(),
});

const simulateCallbackSchema = z.object({
  transactionId: z.string().uuid('Invalid transaction ID.'),
  outcome: z.enum(['success', 'cancelled', 'insufficient_funds', 'timeout']),
});

function handleError(res: Response, error: unknown, fallback: string) {
  if (error instanceof GroupDomainError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  const message = error instanceof Error ? error.message : fallback;
  res.status(500).json({ error: message });
}

// Public webhook endpoint called by Safaricom Daraja servers
router.post('/daraja/callback', async (req, res) => {
  const parsed = parseStkCallbackPayload(req.body);
  if (!parsed) {
    res.status(400).json({ ResultCode: 1, ResultDesc: 'Malformed callback payload' });
    return;
  }

  try {
    await processDarajaCallbackTransaction(parsed, req.body as Record<string, unknown>);
    res.status(200).json({ ResultCode: 0, ResultDesc: 'Accepted' });
  } catch (error) {
    console.error('Daraja callback processing error:', error);
    // Respond 200 to prevent infinite retry loops; status query recovers later.
    res.status(200).json({ ResultCode: 0, ResultDesc: 'Queued for reconciliation' });
  }
});

// Authenticated routes below
router.use(requireAuth);

router.get('/daraja/status', (_req, res) => {
  res.json({ status: getDarajaConfigStatus() });
});

router.post('/stk-push', async (req: AuthRequest, res) => {
  const parsed = stkPushSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid payment request.' });
    return;
  }
  try {
    const result = await initiateContributionStkPush(req.profile!.id, parsed.data);
    res.status(201).json(result);
  } catch (error) {
    handleError(res, error, 'Could not initiate M-Pesa payment.');
  }
});

router.post('/:transactionId/verify', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['transactionId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid transaction ID.' });
    return;
  }
  try {
    const result = await verifyPendingTransactionStatus(idCheck.data, req.profile!.id);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Could not verify transaction status.');
  }
});

router.get('/:transactionId/receipt', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['transactionId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid transaction ID.' });
    return;
  }
  try {
    const receipt = await getPaymentReceipt(idCheck.data, req.profile!.id);
    res.json({ receipt });
  } catch (error) {
    handleError(res, error, 'Could not load payment receipt.');
  }
});

// Sandbox-only callback tester (strictly disabled in production & strictly for sandbox rows)
router.post('/sandbox/simulate-callback', async (req: AuthRequest, res) => {
  if (getDarajaConfigStatus().environment === 'production') {
    res.status(403).json({ error: 'Sandbox callback simulation is disabled in production.' });
    return;
  }
  const parsed = simulateCallbackSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid simulation input.' });
    return;
  }

  try {
    const [txRow] = await db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.id, parsed.data.transactionId))
      .limit(1);

    if (!txRow) {
      res.status(404).json({ error: 'Transaction not found.' });
      return;
    }
    if (txRow.environment !== 'sandbox') {
      res.status(403).json({ error: 'Cannot simulate callbacks for production transactions.' });
      return;
    }

    const [membership] = await db
      .select()
      .from(groupMembers)
      .where(
        and(eq(groupMembers.groupId, txRow.groupId), eq(groupMembers.userId, req.profile!.id)),
      )
      .limit(1);

    if (!membership || membership.status !== 'active') {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const canSimulate =
      txRow.userId === req.profile!.id ||
      membership.role === 'admin' ||
      membership.role === 'treasurer';
    if (!canSimulate) {
      res.status(403).json({ error: 'Only the payer or a group manager can simulate this Sandbox callback.' });
      return;
    }

    const resultCode =
      parsed.data.outcome === 'success'
        ? 0
        : parsed.data.outcome === 'cancelled'
          ? 1032
          : parsed.data.outcome === 'timeout'
            ? 1037
            : 1;

    const resultDesc =
      resultCode === 0
        ? 'The service request is processed successfully. (Sandbox simulation)'
        : resultCode === 1032
          ? 'Request cancelled by user.'
          : resultCode === 1037
            ? 'DS timeout user cannot be reached.'
            : 'The balance is insufficient for the transaction.';

    const receiptCode =
      resultCode === 0 ? `SBX${crypto.randomBytes(4).toString('hex').toUpperCase()}` : undefined;

    const syntheticPayload = {
      Body: {
        stkCallback: {
          MerchantRequestID: txRow.merchantRequestId || 'SBX-MERCHANT',
          CheckoutRequestID: txRow.checkoutRequestId || 'SBX-CHECKOUT',
          ResultCode: resultCode,
          ResultDesc: resultDesc,
          ...(resultCode === 0
            ? {
                CallbackMetadata: {
                  Item: [
                    { Name: 'Amount', Value: Number(txRow.amountCents) / 100 },
                    { Name: 'MpesaReceiptNumber', Value: receiptCode },
                    { Name: 'PhoneNumber', Value: txRow.phoneE164 },
                  ],
                },
              }
            : {}),
        },
      },
    };

    const parsedCb = parseStkCallbackPayload(syntheticPayload);
    if (!parsedCb) {
      res.status(400).json({ error: 'Could not construct Sandbox callback payload.' });
      return;
    }

    const processed = await processDarajaCallbackTransaction(parsedCb, syntheticPayload);
    res.json({ processed, receiptCode: processed.outcome === 'processed_success' ? processed.receiptNumber : null });
  } catch (error) {
    handleError(res, error, 'Could not run Sandbox callback.');
  }
});

export default router;
