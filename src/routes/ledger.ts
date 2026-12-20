import { Router, type Response } from 'express';
import { z } from 'zod';
import { GroupDomainError } from '../db/groups.ts';
import {
  createGroupReconciliation,
  generateGroupCycles,
  getGroupContributionsData,
  getGroupLedger,
  getGroupReconciliations,
  listUserTransactions,
  recordSandboxContributionPayment,
  resolveReconciliation,
  reverseLedgerEntry,
} from '../db/ledger.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  createReconciliationSchema,
  recordSandboxPaymentSchema,
  resolveReconciliationSchema,
  reverseLedgerEntrySchema,
} from '../shared/ledger.ts';

const router = Router();
const uuidSchema = z.string().uuid('Invalid identifier.');

function handleError(res: Response, error: unknown, fallback: string) {
  if (error instanceof GroupDomainError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  const message = error instanceof Error ? error.message : fallback;
  res.status(500).json({ error: message });
}

router.use(requireAuth);

// Cross-group transaction history for signed-in member
router.get('/transactions/my', async (req: AuthRequest, res) => {
  try {
    const transactions = await listUserTransactions(req.profile!.id);
    res.json({ transactions });
  } catch (error) {
    handleError(res, error, 'Could not load transactions.');
  }
});

router.post('/groups/:groupId/cycles/generate', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  try {
    const result = await generateGroupCycles(idCheck.data, req.profile!.id);
    res.json(result);
  } catch (error) {
    handleError(res, error, 'Could not generate contribution schedule.');
  }
});

router.get('/groups/:groupId/contributions', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  try {
    const data = await getGroupContributionsData(idCheck.data, req.profile!.id);
    res.json(data);
  } catch (error) {
    handleError(res, error, 'Could not load contributions.');
  }
});

router.post(
  '/groups/:groupId/contributions/:contributionId/record-sandbox',
  async (req: AuthRequest, res) => {
    const groupIdCheck = uuidSchema.safeParse(req.params['groupId']);
    const contribIdCheck = uuidSchema.safeParse(req.params['contributionId']);
    if (!groupIdCheck.success || !contribIdCheck.success) {
      res.status(400).json({ error: 'Invalid identifier.' });
      return;
    }
    const parsed = recordSandboxPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid payment details.' });
      return;
    }
    try {
      const result = await recordSandboxContributionPayment(
        groupIdCheck.data,
        contribIdCheck.data,
        req.profile!.id,
        parsed.data,
      );
      res.status(201).json(result);
    } catch (error) {
      handleError(res, error, 'Could not record Sandbox contribution.');
    }
  },
);

router.get('/groups/:groupId/ledger', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  try {
    const data = await getGroupLedger(idCheck.data, req.profile!.id);
    res.json(data);
  } catch (error) {
    handleError(res, error, 'Could not load ledger.');
  }
});

router.post('/groups/:groupId/ledger/:entryId/reverse', async (req: AuthRequest, res) => {
  const groupIdCheck = uuidSchema.safeParse(req.params['groupId']);
  const entryIdCheck = uuidSchema.safeParse(req.params['entryId']);
  if (!groupIdCheck.success || !entryIdCheck.success) {
    res.status(400).json({ error: 'Invalid identifier.' });
    return;
  }
  const parsed = reverseLedgerEntrySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Reason required.' });
    return;
  }
  try {
    const reversal = await reverseLedgerEntry(
      groupIdCheck.data,
      entryIdCheck.data,
      req.profile!.id,
      parsed.data.reason,
    );
    res.status(201).json({ reversalId: reversal.id, referenceCode: reversal.referenceCode });
  } catch (error) {
    handleError(res, error, 'Could not post compensating reversal.');
  }
});

router.get('/groups/:groupId/reconciliations', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  try {
    const reconciliations = await getGroupReconciliations(idCheck.data, req.profile!.id);
    res.json({ reconciliations });
  } catch (error) {
    handleError(res, error, 'Could not load reconciliations.');
  }
});

router.post('/groups/:groupId/reconciliations', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  const parsed = createReconciliationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid reconciliation input.' });
    return;
  }
  try {
    const record = await createGroupReconciliation(idCheck.data, req.profile!.id, parsed.data);
    res.status(201).json({ reconciliation: record });
  } catch (error) {
    handleError(res, error, 'Could not record reconciliation.');
  }
});

router.post(
  '/groups/:groupId/reconciliations/:reconciliationId/resolve',
  async (req: AuthRequest, res) => {
    const groupIdCheck = uuidSchema.safeParse(req.params['groupId']);
    const recIdCheck = uuidSchema.safeParse(req.params['reconciliationId']);
    if (!groupIdCheck.success || !recIdCheck.success) {
      res.status(400).json({ error: 'Invalid identifier.' });
      return;
    }
    const parsed = resolveReconciliationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Notes required.' });
      return;
    }
    try {
      await resolveReconciliation(
        groupIdCheck.data,
        recIdCheck.data,
        req.profile!.id,
        parsed.data.notes,
      );
      res.json({ ok: true });
    } catch (error) {
      handleError(res, error, 'Could not resolve discrepancy.');
    }
  },
);

export default router;
