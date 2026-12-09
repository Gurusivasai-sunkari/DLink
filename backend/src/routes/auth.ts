import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { OAuth2Client } from 'google-auth-library';
import { z } from 'zod';
import { prisma } from '../db.js';
import {
  authRateLimiter,
  requireAuth,
  signAuthToken,
  type AuthedRequest,
} from '../middleware/auth.js';

export const authRouter = Router();

const googleSchema = z.object({
  idToken: z.string().min(10),
});

const adminLoginSchema = z.object({
  registrationNumber: z.string().min(3),
  password: z.string().min(6),
});

const changePasswordSchema = z.object({
  newPassword: z.string().min(10),
});

/**
 * Student Google Sign-In ONLY (@srmapu.edu.in enforced on backend).
 * Verifies Google ID token, email_verified, and domain, and maps 1:1 to DLink account.
 */
authRouter.post('/google', authRateLimiter, async (req, res) => {
  const parsed = googleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid Google ID token is required.' });
    return;
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const allowedDomain = (process.env.ALLOWED_EMAIL_DOMAIN || 'srmapu.edu.in').toLowerCase();

  if (!clientId) {
    res.status(503).json({
      error: 'Google OAuth is not configured on the server (missing GOOGLE_CLIENT_ID).',
    });
    return;
  }

  try {
    const oauthClient = new OAuth2Client(clientId);
    const ticket = await oauthClient.verifyIdToken({
      idToken: parsed.data.idToken,
      audience: clientId,
    });
    const payload = ticket.getPayload();

    if (!payload?.email || !payload.email_verified) {
      res.status(403).json({ error: 'Verified Google account is required.' });
      return;
    }

    const email = payload.email.toLowerCase();
    const domain = email.split('@')[1];
    if (domain !== allowedDomain) {
      res.status(403).json({
        error: `Only verified @${allowedDomain} accounts are permitted on DLink.`,
      });
      return;
    }

    const googleId = payload.sub;
    const baseName = payload.name || email.split('@')[0];

    let user = await prisma.user.findFirst({
      where: { OR: [{ googleId }, { email }] },
    });

    if (!user) {
      const handleBase = email.split('@')[0].replace(/[^a-z0-9.]/gi, '');
      user = await prisma.user.create({
        data: {
          email,
          googleId,
          displayName: baseName,
          handle: `@${handleBase}`,
          role: 'STUDENT',
        },
      });
    } else if (!user.googleId) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { googleId },
      });
    }

    if (user.isSuspended) {
      res.status(403).json({ error: 'Account is suspended. Submit an appeal to review.' });
      return;
    }

    const token = signAuthToken({ userId: user.id, role: user.role });
    res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        handle: user.handle,
        role: user.role.toLowerCase(),
        department: user.department,
        semester: user.semester,
        year: user.year,
        strikeCount: user.strikeCount,
        isSuspended: user.isSuspended,
        defaultAnonymous: user.defaultAnonymous,
      },
    });
  } catch {
    res.status(401).json({ error: 'Google token verification failed.' });
  }
});

/**
 * Separate Admin Login (Registration Number + Password).
 */
authRouter.post('/admin/login', authRateLimiter, async (req, res) => {
  const parsed = adminLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Registration number and password are required.' });
    return;
  }

  const user = await prisma.user.findUnique({
    where: { registrationNumber: parsed.data.registrationNumber.trim() },
  });

  if (!user || !user.passwordHash || user.role === 'STUDENT') {
    res.status(401).json({ error: 'Invalid credentials or unauthorized role.' });
    return;
  }

  const valid = await bcrypt.compare(parsed.data.password, user.passwordHash);
  if (!valid) {
    res.status(401).json({ error: 'Invalid credentials or unauthorized role.' });
    return;
  }

  const token = signAuthToken({ userId: user.id, role: user.role });
  res.json({
    token,
    mustChangePassword: user.mustChangePassword,
    user: {
      id: user.id,
      registrationNumber: user.registrationNumber,
      displayName: user.displayName,
      handle: user.handle,
      role: user.role.toLowerCase(),
      department: user.department,
      year: user.year,
      mustChangePassword: user.mustChangePassword,
    },
  });
});

authRouter.post('/admin/change-password', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Password must be at least 10 characters.' });
    return;
  }

  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
  await prisma.user.update({
    where: { id: req.auth!.userId },
    data: { passwordHash, mustChangePassword: false },
  });

  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.auth!.userId },
    select: {
      id: true,
      email: true,
      registrationNumber: true,
      displayName: true,
      handle: true,
      role: true,
      department: true,
      semester: true,
      year: true,
      bio: true,
      strikeCount: true,
      isSuspended: true,
      mustChangePassword: true,
      defaultAnonymous: true,
      discoverable: true,
    },
  });
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  res.json({ user: { ...user, role: user.role.toLowerCase() } });
});
