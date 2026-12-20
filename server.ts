import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  getDashboardSummary,
  getUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  requestAccountDeletion,
  updateProfileRecord,
} from './src/db/profiles.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import { getDarajaConfigStatus } from './src/services/payments/darajaProvider.ts';
import {
  deleteRequestSchema,
  normalizeKenyanPhone,
  updateProfileSchema,
} from './src/shared/format.ts';
import groupsRouter from './src/routes/groups.ts';
import ledgerRouter from './src/routes/ledger.ts';
import paymentsRouter from './src/routes/payments.ts';
import communityRouter from './src/routes/community.ts';
import withdrawalsRouter from './src/routes/withdrawals.ts';
import adminRouter from './src/routes/admin.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env['PORT'] ?? 3000);

// Basic trust proxy for reverse-proxied Cloud Run hosting
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use(express.json({ limit: '1mb' }));

// Minimal in-memory sliding-window rate limiter per IP + route bucket
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    if (rateBuckets.size > 2000) {
      for (const [k, v] of rateBuckets) {
        if (now > v.resetAt) rateBuckets.delete(k);
      }
    }
    const key = `${req.ip ?? 'unknown'}:${req.baseUrl}${req.path}`;
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    bucket.count += 1;
    if (bucket.count > maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }
    next();
  };
}

function serializeProfile(profile: NonNullable<AuthRequest['profile']>) {
  return {
    id: profile.id,
    fullName: profile.fullName,
    email: profile.email,
    phoneE164: profile.phoneE164,
    avatarUrl: profile.avatarUrl,
    phoneVerified: profile.phoneVerified,
    emailVerified: profile.emailVerified,
    platformRole: profile.platformRole,
    accountStatus: profile.accountStatus,
    onboardingCompleted: profile.onboardingCompleted,
    notificationPrefs: profile.notificationPrefs,
    createdAt: profile.createdAt.toISOString(),
    updatedAt: profile.updatedAt.toISOString(),
  };
}

// Health endpoint (no DB probe on startup)
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// Current authenticated user profile
app.get('/api/me', rateLimit(120, 60_000), requireAuth, (req: AuthRequest, res) => {
  res.json({ profile: serializeProfile(req.profile!) });
});

// Update profile fields, Kenyan M-Pesa phone number, onboarding flag, or notification prefs
app.patch('/api/me', rateLimit(40, 60_000), requireAuth, async (req: AuthRequest, res) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Please check your profile details.',
    });
    return;
  }

  try {
    const { fullName, phoneNumber, onboardingCompleted, notificationPrefs } = parsed.data;
    const phoneChanged = phoneNumber !== undefined;
    const normalizedPhone =
      phoneNumber === undefined
        ? undefined
        : phoneNumber === ''
          ? null
          : normalizeKenyanPhone(phoneNumber);

    if (phoneChanged && phoneNumber !== '' && normalizedPhone === null) {
      res.status(400).json({ error: 'Enter a valid Kenyan mobile number.' });
      return;
    }

    const updated = await updateProfileRecord(req.profile!.id, {
      fullName,
      phoneE164: normalizedPhone,
      phoneChanged: phoneChanged && normalizedPhone !== req.profile!.phoneE164,
      onboardingCompleted,
      notificationPrefs,
    });

    res.json({ profile: serializeProfile(updated) });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Could not save your profile changes.';
    const status = message.includes('already linked') ? 409 : 500;
    res.status(status).json({ error: message });
  }
});

// Guarded account deletion workflow
app.post(
  '/api/me/delete-request',
  rateLimit(10, 60_000),
  requireAuth,
  async (req: AuthRequest, res) => {
    const parsed = deleteRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Type DELETE to confirm account deletion.',
      });
      return;
    }

    try {
      const updated = await requestAccountDeletion(req.profile!.id, parsed.data.reason);
      res.json({ profile: serializeProfile(updated) });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Could not submit account deletion request.';
      const status = message.startsWith('Transfer group administrator') ? 409 : 500;
      res.status(status).json({ error: message });
    }
  },
);

// Personal dashboard summary (real database aggregates, zero mock data)
app.get('/api/dashboard/summary', rateLimit(90, 60_000), requireAuth, async (req: AuthRequest, res) => {
  try {
    const daraja = getDarajaConfigStatus();
    const summary = await getDashboardSummary(req.profile!.id, daraja.configured);
    res.json({ summary });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not load dashboard summary.';
    res.status(500).json({ error: message });
  }
});

// Notifications center
app.get('/api/notifications', rateLimit(90, 60_000), requireAuth, async (req: AuthRequest, res) => {
  try {
    const items = await getUserNotifications(req.profile!.id);
    res.json({ notifications: items });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not load notifications.';
    res.status(500).json({ error: message });
  }
});

const uuidSchema = z.string().uuid('Invalid notification ID.');

app.post(
  '/api/notifications/:id/read',
  rateLimit(60, 60_000),
  requireAuth,
  async (req: AuthRequest, res) => {
    const parsedId = uuidSchema.safeParse(req.params['id']);
    if (!parsedId.success) {
      res.status(400).json({ error: 'Invalid notification ID.' });
      return;
    }
    try {
      const updated = await markNotificationRead(req.profile!.id, parsedId.data);
      if (!updated) {
        res.status(404).json({ error: 'Notification not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not update notification.';
      res.status(500).json({ error: message });
    }
  },
);

app.post(
  '/api/notifications/read-all',
  rateLimit(30, 60_000),
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      await markAllNotificationsRead(req.profile!.id);
      res.json({ ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not update notifications.';
      res.status(500).json({ error: message });
    }
  },
);

// Phase 4: Safaricom Daraja STK Push, idempotent callbacks, status verification & receipts
app.use('/api/payments', rateLimit(120, 60_000), paymentsRouter);

// Phase 6: Platform Administration Oversight (strictly gated by platform_admin role, read-only for funds)
app.use('/api/admin', rateLimit(60, 60_000), adminRouter);

// Phase 2, 3, 5 & 6: Savings groups, schedules, ledger, reconciliations, community, and withdrawals
app.use('/api/groups', rateLimit(90, 60_000), groupsRouter);
app.use('/api', rateLimit(120, 60_000), ledgerRouter);
app.use('/api', rateLimit(120, 60_000), communityRouter);
app.use('/api', rateLimit(90, 60_000), withdrawalsRouter);

// Unknown API routes return clean JSON 404
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

// Mount Vite middlewares in dev, serve static dist in production
async function startServer() {
  if (process.env['NODE_ENV'] === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GroupSave server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start GroupSave server:', err);
  process.exit(1);
});
