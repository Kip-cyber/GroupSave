import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  ALLOWED_REACTIONS,
  getCommunityOverview,
  listGroupActivity,
  listGroupMessages,
  sendGroupMessage,
  softDeleteGroupMessage,
  toggleActivityReaction,
} from '../db/community.ts';
import { GroupDomainError } from '../db/groups.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';

const router = Router();
const uuidSchema = z.string().uuid('Invalid identifier.');

const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);

const MAX_ATTACHMENT_DATA_URL_LENGTH = 500_000; // ~350 KB binary file limit

const sendMessageSchema = z
  .object({
    body: z.string().trim().max(2000).default(''),
    messageType: z.enum(['chat', 'announcement']).optional(),
    attachmentDataUrl: z.string().max(MAX_ATTACHMENT_DATA_URL_LENGTH).optional(),
    attachmentMeta: z
      .object({
        fileName: z.string().trim().min(1).max(120),
        mimeType: z.string().trim().min(1).max(60),
        sizeBytes: z.number().int().positive().max(360_000),
      })
      .optional(),
  })
  .refine((d) => d.body.length > 0 || Boolean(d.attachmentDataUrl), {
    message: 'Enter a message or attach a file.',
  })
  .refine(
    (d) => {
      if (!d.attachmentDataUrl) return true;
      const mime = d.attachmentMeta?.mimeType ?? '';
      if (!ALLOWED_ATTACHMENT_MIMES.has(mime)) return false;
      return d.attachmentDataUrl.startsWith(`data:${mime};base64,`);
    },
    { message: 'Only PNG, JPEG, WebP images or PDF files up to 350 KB are supported.' },
  );

const reactSchema = z.object({
  reaction: z.enum(ALLOWED_REACTIONS),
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

router.get('/community/overview', async (req: AuthRequest, res) => {
  try {
    const overview = await getCommunityOverview(req.profile!.id);
    res.json(overview);
  } catch (error) {
    handleError(res, error, 'Could not load community feed.');
  }
});

router.get('/groups/:groupId/messages', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  try {
    const messages = await listGroupMessages(idCheck.data, req.profile!.id);
    res.json({ messages });
  } catch (error) {
    handleError(res, error, 'Could not load messages.');
  }
});

router.post('/groups/:groupId/messages', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  const parsed = sendMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid message.' });
    return;
  }
  try {
    const message = await sendGroupMessage(idCheck.data, req.profile!.id, parsed.data);
    res.status(201).json({ messageId: message.id });
  } catch (error) {
    handleError(res, error, 'Could not send message.');
  }
});

router.delete('/groups/:groupId/messages/:messageId', async (req: AuthRequest, res) => {
  const groupIdCheck = uuidSchema.safeParse(req.params['groupId']);
  const msgIdCheck = uuidSchema.safeParse(req.params['messageId']);
  if (!groupIdCheck.success || !msgIdCheck.success) {
    res.status(400).json({ error: 'Invalid identifier.' });
    return;
  }
  try {
    await softDeleteGroupMessage(groupIdCheck.data, msgIdCheck.data, req.profile!.id);
    res.json({ ok: true });
  } catch (error) {
    handleError(res, error, 'Could not delete message.');
  }
});

router.get('/groups/:groupId/activity', async (req: AuthRequest, res) => {
  const idCheck = uuidSchema.safeParse(req.params['groupId']);
  if (!idCheck.success) {
    res.status(400).json({ error: 'Invalid group ID.' });
    return;
  }
  try {
    const activity = await listGroupActivity(idCheck.data, req.profile!.id);
    res.json({ activity });
  } catch (error) {
    handleError(res, error, 'Could not load activity.');
  }
});

router.post('/groups/:groupId/activity/:activityId/react', async (req: AuthRequest, res) => {
  const groupIdCheck = uuidSchema.safeParse(req.params['groupId']);
  const actIdCheck = uuidSchema.safeParse(req.params['activityId']);
  if (!groupIdCheck.success || !actIdCheck.success) {
    res.status(400).json({ error: 'Invalid identifier.' });
    return;
  }
  const parsed = reactSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid reaction.' });
    return;
  }
  try {
    const reactions = await toggleActivityReaction(
      groupIdCheck.data,
      actIdCheck.data,
      req.profile!.id,
      parsed.data.reaction,
    );
    res.json({ reactions });
  } catch (error) {
    handleError(res, error, 'Could not update reaction.');
  }
});

export default router;
