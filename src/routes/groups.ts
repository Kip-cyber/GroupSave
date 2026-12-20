import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  addGroupFinancialAccount,
  createGroup,
  createGroupInvitation,
  getGroupDetail,
  GroupDomainError,
  joinGroupByCodeOrToken,
  listUserGroups,
  postGroupAnnouncement,
  requestAccountVerification,
  revokeGroupInvitation,
  updateGroup,
  updateGroupMember,
  upsertContributionPlan,
} from '../db/groups.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  addFinancialAccountSchema,
  createGroupSchema,
  createInvitationSchema,
  joinGroupSchema,
  postAnnouncementSchema,
  updateGroupSchema,
  updateMemberSchema,
  upsertPlanSchema,
} from '../shared/groups.ts';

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

router.get('/', async (req: AuthRequest, res) => {
  try {
    const groups = await listUserGroups(req.profile!.id);
    res.json({ groups });
  } catch (error) {
    handleError(res, error, 'Could not load groups.');
  }
});

router.post('/', async (req: AuthRequest, res) => {
  const parsed = createGroupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid group details.' });
    return;
  }
  try {
    const group = await createGroup(req.profile!.id, parsed.data);
    res.status(201).json({ groupId: group.id, joinCode: group.joinCode });
  } catch (error) {
    handleError(res, error, 'Could not create group.');
  }
});

router.post('/join', async (req: AuthRequest, res) => {
  const parsed = joinGroupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid join input.' });
    return;
  }
  try {
    const result = await joinGroupByCodeOrToken(
      req.profile!.id,
      req.profile!.fullName,
      parsed.data,
    );
    res.json({
      groupId: result.group.id,
      groupName: result.group.name,
      alreadyMember: result.alreadyMember,
    });
  } catch (error) {
    handleError(res, error, 'Could not join group.');
  }
});

router.get('/:groupId', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  try {
    const detail = await getGroupDetail(idCheck.data, req.profile!.id);
    res.json({ detail });
  } catch (error) {
    handleError(res, error, 'Could not load group details.');
  }
});

router.patch('/:groupId', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  const parsed = updateGroupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid update data.' });
    return;
  }
  try {
    await updateGroup(idCheck.data, req.profile!.id, parsed.data);
    res.json({ ok: true });
  } catch (error) {
    handleError(res, error, 'Could not update group.');
  }
});

router.post('/:groupId/plan', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  const parsed = upsertPlanSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid plan details.' });
    return;
  }
  try {
    await upsertContributionPlan(idCheck.data, req.profile!.id, parsed.data);
    res.status(201).json({ ok: true });
  } catch (error) {
    handleError(res, error, 'Could not update contribution plan.');
  }
});

router.post('/:groupId/accounts', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  const parsed = addFinancialAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid account details.' });
    return;
  }
  try {
    await addGroupFinancialAccount(idCheck.data, req.profile!.id, parsed.data);
    res.status(201).json({ ok: true });
  } catch (error) {
    handleError(res, error, 'Could not link destination account.');
  }
});

router.post('/:groupId/accounts/:accountId/verify-request', async (req: AuthRequest, res) => {
  const groupIdCheck = uuidSchema.safeParse(req.params['groupId']);
  const accountIdCheck = uuidSchema.safeParse(req.params['accountId']);
  if (!groupIdCheck.success || !accountIdCheck.success) {
    res.status(400).json({ error: 'Invalid identifier.' });
    return;
  }
  try {
    await requestAccountVerification(groupIdCheck.data, accountIdCheck.data, req.profile!.id);
    res.json({ ok: true });
  } catch (error) {
    handleError(res, error, 'Could not submit verification request.');
  }
});

router.post('/:groupId/invitations', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  const parsed = createInvitationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid invitation details.' });
    return;
  }
  try {
    const result = await createGroupInvitation(idCheck.data, req.profile!.id, parsed.data);
    res.status(201).json(result);
  } catch (error) {
    handleError(res, error, 'Could not create invitation.');
  }
});

router.post('/:groupId/invitations/:invitationId/revoke', async (req: AuthRequest, res) => {
  const groupIdCheck = uuidSchema.safeParse(req.params['groupId']);
  const invIdCheck = uuidSchema.safeParse(req.params['invitationId']);
  if (!groupIdCheck.success || !invIdCheck.success) {
    res.status(400).json({ error: 'Invalid identifier.' });
    return;
  }
  try {
    await revokeGroupInvitation(groupIdCheck.data, invIdCheck.data, req.profile!.id);
    res.json({ ok: true });
  } catch (error) {
    handleError(res, error, 'Could not revoke invitation.');
  }
});

router.patch('/:groupId/members/:memberId', async (req: AuthRequest, res) => {
  const groupIdCheck = uuidSchema.safeParse(req.params['groupId']);
  const memberIdCheck = uuidSchema.safeParse(req.params['memberId']);
  if (!groupIdCheck.success || !memberIdCheck.success) {
    res.status(400).json({ error: 'Invalid identifier.' });
    return;
  }
  const parsed = updateMemberSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid member update.' });
    return;
  }
  try {
    await updateGroupMember(groupIdCheck.data, memberIdCheck.data, req.profile!.id, parsed.data);
    res.json({ ok: true });
  } catch (error) {
    handleError(res, error, 'Could not update member.');
  }
});

router.post('/:groupId/announcements', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  const parsed = postAnnouncementSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid announcement.' });
    return;
  }
  try {
    await postGroupAnnouncement(idCheck.data, req.profile!.id, parsed.data.body);
    res.status(201).json({ ok: true });
  } catch (error) {
    handleError(res, error, 'Could not post announcement.');
  }
});

export default router;
