import { Router, type Response } from 'express';
import { z } from 'zod';
import { GroupDomainError } from '../db/groups.ts';
import {
  cancelWithdrawalRequest,
  castWithdrawalVote,
  createWithdrawalRequest,
  createWithdrawalRuleVersion,
  executeApprovedWithdrawal,
  getGroupWithdrawalsOverview,
} from '../db/withdrawals.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import { APPROVAL_MODELS } from '../shared/withdrawals.ts';

const router = Router();
const uuidSchema = z.string().uuid('Invalid identifier.');

const ruleSchema = z.object({
  approvalModel: z.enum(APPROVAL_MODELS),
  thresholdPercent: z.number().int().min(1).max(100).nullable().optional(),
  minApprovers: z.number().int().min(1).max(100).nullable().optional(),
});

const requestSchema = z.object({
  destinationAccountId: z.string().uuid('Select a valid destination account.'),
  amountKes: z.number().positive('Amount must be greater than zero.').max(100_000_000),
  reason: z.string().trim().min(5, 'Provide a brief reason for this withdrawal.').max(500),
});

const voteSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  comment: z.string().trim().max(300).optional(),
});

function handleError(res: Response, error: unknown, fallback: string) {
  if (error instanceof GroupDomainError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  const message = error instanceof Error ? error.message : fallback;
  res.status(500).json({ error: message });
}

router.use(requireAuth);

router.get('/groups/:groupId/withdrawals', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  try {
    const overview = await getGroupWithdrawalsOverview(idCheck.data, req.profile!.id);
    res.json({ overview });
  } catch (error) {
    handleError(res, error, 'Could not load withdrawals.');
  }
});

router.post('/groups/:groupId/withdrawal-rules', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  const parsed = ruleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid withdrawal rule.' });
    return;
  }
  try {
    const rule = await createWithdrawalRuleVersion(idCheck.data, req.profile!.id, parsed.data);
    res.status(201).json({ ruleId: rule.id, version: rule.version });
  } catch (error) {
    handleError(res, error, 'Could not save withdrawal rule.');
  }
});

router.post('/groups/:groupId/withdrawals', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  const parsed = requestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid withdrawal request.' });
    return;
  }
  try {
    const created = await createWithdrawalRequest(idCheck.data, req.profile!.id, parsed.data);
    res.status(201).json({ requestId: created.id });
  } catch (error) {
    handleError(res, error, 'Could not submit withdrawal request.');
  }
});

router.post('/groups/:groupId/withdrawals/:requestId/vote', async (req: AuthRequest, res) => {
  const groupIdCheck = uuidSchema.safeParse(req.params['groupId']);
  const reqIdCheck = uuidSchema.safeParse(req.params['requestId']);
  if (!groupIdCheck.success || !reqIdCheck.success) {
    res.status(400).json({ error: 'Invalid identifier.' });
    return;
  }
  const parsed = voteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid vote.' });
    return;
  }
  try {
    const result = await castWithdrawalVote(
      groupIdCheck.data,
      reqIdCheck.data,
      req.profile!.id,
      parsed.data.decision,
      parsed.data.comment,
    );
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Could not record vote.');
  }
});

router.post('/groups/:groupId/withdrawals/:requestId/cancel', async (req: AuthRequest, res) => {
  const groupIdCheck = uuidSchema.safeParse(req.params['groupId']);
  const reqIdCheck = uuidSchema.safeParse(req.params['requestId']);
  if (!groupIdCheck.success || !reqIdCheck.success) {
    res.status(400).json({ error: 'Invalid identifier.' });
    return;
  }
  try {
    const updated = await cancelWithdrawalRequest(
      groupIdCheck.data,
      reqIdCheck.data,
      req.profile!.id,
    );
    res.json({ status: updated.status });
  } catch (error) {
    handleError(res, error, 'Could not cancel request.');
  }
});

router.post('/groups/:groupId/withdrawals/:requestId/execute', async (req: AuthRequest, res) => {
  const groupIdCheck = uuidSchema.safeParse(req.params['groupId']);
  const reqIdCheck = uuidSchema.safeParse(req.params['requestId']);
  if (!groupIdCheck.success || !reqIdCheck.success) {
    res.status(400).json({ error: 'Invalid identifier.' });
    return;
  }
  try {
    const executed = await executeApprovedWithdrawal(
      groupIdCheck.data,
      reqIdCheck.data,
      req.profile!.id,
    );
    res.json({ status: executed.status, paymentReference: executed.paymentReference });
  } catch (error) {
    handleError(res, error, 'Could not execute withdrawal.');
  }
});

export default router;
