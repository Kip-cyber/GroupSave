import { Router, type Response } from 'express';
import { z } from 'zod';
import { getExpandedAdminOverview, updateUserAccountStatusByAdmin } from '../db/admin.ts';
import { GroupDomainError } from '../db/groups.ts';
import { requireAuth, requirePlatformAdmin, type AuthRequest } from '../middleware/auth.ts';

const router = Router();
const uuidSchema = z.string().uuid('Invalid identifier.');
const scopeSchema = z.enum(['group', 'platform', 'security']).optional();

const updateStatusSchema = z.object({
  status: z.enum(['active', 'suspended']),
  reason: z.string().trim().min(5, 'Provide a reason of at least 5 characters.').max(300),
});

function handleError(res: Response, error: unknown, fallback: string) {
  if (error instanceof GroupDomainError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  const message = error instanceof Error ? error.message : fallback;
  res.status(500).json({ error: message });
}

// Strictly gated: requires valid Firebase session AND platform_admin role.
// Deliberately contains NO fund-movement, ledger-edit, or withdrawal-execution routes.
router.use(requireAuth, requirePlatformAdmin);

router.get('/overview', async (req: AuthRequest, res) => {
  const rawScope = req.query['scope'];
  const parsedScope = scopeSchema.safeParse(typeof rawScope === 'string' && rawScope !== '' ? rawScope : undefined);
  if (!parsedScope.success) {
    res.status(400).json({ error: 'Invalid audit scope filter.' });
    return;
  }
  try {
    const overview = await getExpandedAdminOverview(parsedScope.data);
    res.json({ overview });
  } catch (error) {
    handleError(res, error, 'Could not load platform administration overview.');
  }
});

router.patch('/users/:userId/status', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['userId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const parsed = updateStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid status update.' });
    return;
  }
  try {
    const updated = await updateUserAccountStatusByAdmin(
      req.profile!.id,
      idCheck.data,
      parsed.data.status,
      parsed.data.reason,
    );
    res.json({ userId: updated.id, accountStatus: updated.accountStatus });
  } catch (error) {
    handleError(res, error, 'Could not update account status.');
  }
});

export default router;
