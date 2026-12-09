import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';

export const usersRouter = Router();

const updateProfileSchema = z.object({
  displayName: z.string().min(2).max(80).optional(),
  department: z.string().min(2).max(60).optional(),
  semester: z.string().min(2).max(20).optional(),
  year: z.string().min(2).max(20).optional(),
  bio: z.string().max(400).optional(),
  interests: z.array(z.string().max(40)).max(15).optional(),
  skills: z.array(z.string().max(40)).max(15).optional(),
  defaultAnonymous: z.boolean().optional(),
  discoverable: z.boolean().optional(),
});

usersRouter.patch('/me', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update payload.' });
    return;
  }

  const updated = await prisma.user.update({
    where: { id: req.auth!.userId },
    data: parsed.data,
    select: {
      id: true,
      email: true,
      displayName: true,
      handle: true,
      department: true,
      semester: true,
      year: true,
      bio: true,
      interests: true,
      skills: true,
      defaultAnonymous: true,
      discoverable: true,
      role: true,
    },
  });

  res.json({ user: { ...updated, role: updated.role.toLowerCase() } });
});

usersRouter.get('/notifications', requireAuth, async (req: AuthedRequest, res) => {
  const notifications = await prisma.notification.findMany({
    where: { userId: req.auth!.userId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  res.json({ notifications });
});

usersRouter.patch('/notifications/:id/read', requireAuth, async (req: AuthedRequest, res) => {
  await prisma.notification.updateMany({
    where: { id: String(req.params.id), userId: req.auth!.userId },
    data: { read: true },
  });
  res.json({ ok: true });
});

usersRouter.post('/notifications/read-all', requireAuth, async (req: AuthedRequest, res) => {
  await prisma.notification.updateMany({
    where: { userId: req.auth!.userId, read: false },
    data: { read: true },
  });
  res.json({ ok: true });
});

usersRouter.post('/appeals', requireAuth, async (req: AuthedRequest, res) => {
  const reason = String(req.body.reason || '').trim().slice(0, 1000);
  if (reason.length < 10) {
    res.status(400).json({ error: 'Please provide an appeal reason (at least 10 characters).' });
    return;
  }

  const appeal = await prisma.appeal.create({
    data: { userId: req.auth!.userId, reason },
  });
  res.status(201).json({ appeal });
});
