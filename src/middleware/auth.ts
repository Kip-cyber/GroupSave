import type { DecodedIdToken } from 'firebase-admin/auth';
import type { NextFunction, Request, Response } from 'express';
import { getOrCreateProfile } from '../db/profiles.ts';
import { adminAuth } from '../lib/firebase-admin.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  profile?: Awaited<ReturnType<typeof getOrCreateProfile>>;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication token is missing.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    const profile = await getOrCreateProfile({
      authUid: decoded.uid,
      email: decoded.email ?? '',
      fullName: decoded.name ?? decoded.email?.split('@')[0] ?? 'GroupSave Member',
      avatarUrl: decoded.picture ?? null,
      emailVerified: Boolean(decoded.email_verified),
    });
    if (profile.accountStatus === 'suspended') {
      res.status(403).json({ error: 'This account has been suspended. Contact support.' });
      return;
    }
    req.profile = profile;
    next();
  } catch (error) {
    console.error('Authentication check failed:', error);
    res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
  }
};

export const requirePlatformAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  if (!req.profile || req.profile.platformRole !== 'platform_admin') {
    res.status(403).json({ error: 'Platform administrator access is required.' });
    return;
  }
  next();
};
