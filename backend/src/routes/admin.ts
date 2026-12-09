import { Router } from 'express';
import { z } from 'zod';
import type { ModerationStatus, ReportStatus, UserRole } from '@prisma/client';
import { prisma } from '../db.js';
import {
  requireAuth,
  requireRole,
  type AuthedRequest,
} from '../middleware/auth.js';

export const adminRouter = Router();

adminRouter.use(
  requireAuth,
  requireRole('COMMUNITY_MODERATOR', 'MODERATOR', 'ADMIN', 'SUPER_ADMIN')
);

adminRouter.get('/overview', async (_req, res) => {
  const [studentCount, pendingReports, pendingPosts, keywordCount, pendingAppeals] =
    await Promise.all([
      prisma.user.count({ where: { role: 'STUDENT' } }),
      prisma.report.count({ where: { status: 'PENDING' } }),
      prisma.post.count({ where: { moderationStatus: 'PENDING_REVIEW' } }),
      prisma.moderationKeyword.count(),
      prisma.appeal.count({ where: { status: 'Pending' } }),
    ]);

  res.json({
    studentCount,
    pendingReports,
    pendingPosts,
    keywordCount,
    pendingAppeals,
  });
});

adminRouter.get('/students', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const users = await prisma.user.findMany({
    where: q
      ? {
          OR: [
            { displayName: { contains: q, mode: 'insensitive' } },
            { email: { contains: q, mode: 'insensitive' } },
            { registrationNumber: { contains: q, mode: 'insensitive' } },
          ],
        }
      : undefined,
    take: 50,
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      email: true,
      registrationNumber: true,
      displayName: true,
      handle: true,
      department: true,
      year: true,
      role: true,
      strikeCount: true,
      isSuspended: true,
    },
  });

  res.json({ students: users });
});

const roleChangeSchema = z.object({
  role: z.enum(['STUDENT', 'COMMUNITY_MODERATOR', 'MODERATOR', 'ADMIN']),
});

/**
 * Super Admin ONLY: Promote or demote an existing student/staff account.
 * Never creates duplicate accounts and never allows ADMIN to grant SUPER_ADMIN.
 */
adminRouter.patch(
  '/students/:id/role',
  requireRole('SUPER_ADMIN'),
  async (req: AuthedRequest, res) => {
    const parsed = roleChangeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid role' });
      return;
    }

    const targetId = String(req.params.id);
    const updated = await prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: targetId },
        data: { role: parsed.data.role as UserRole },
        select: {
          id: true,
          displayName: true,
          email: true,
          role: true,
        },
      });

      await tx.auditLog.create({
        data: {
          adminId: req.auth!.userId,
          action: 'ROLE_UPDATED',
          targetId: user.id,
          details: `Updated ${user.displayName} role to ${parsed.data.role}`,
        },
      });

      return user;
    });

    res.json({ user: updated });
  }
);

adminRouter.patch(
  '/students/:id/suspend',
  requireRole('ADMIN', 'SUPER_ADMIN'),
  async (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    const suspend = Boolean(req.body.suspend);

    const updated = await prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: targetId },
        data: { isSuspended: suspend },
        select: { id: true, displayName: true, isSuspended: true },
      });

      await tx.auditLog.create({
        data: {
          adminId: req.auth!.userId,
          action: suspend ? 'USER_SUSPENDED' : 'USER_RESTORED',
          targetId: user.id,
          details: `${suspend ? 'Suspended' : 'Restored'} ${user.displayName}`,
        },
      });

      return user;
    });

    res.json({ user: updated });
  }
);

adminRouter.get('/reports', async (_req, res) => {
  const reports = await prisma.report.findMany({
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  res.json({ reports });
});

adminRouter.patch('/reports/:id', async (req: AuthedRequest, res) => {
  const status = String(req.body.status || '') as ReportStatus;
  if (!['REVIEWED', 'RESOLVED', 'DISMISSED'].includes(status)) {
    res.status(400).json({ error: 'Invalid report status.' });
    return;
  }

  const reportId = String(req.params.id);
  const updated = await prisma.$transaction(async (tx) => {
    const report = await tx.report.update({
      where: { id: reportId },
      data: { status },
    });

    if (report.targetType === 'Post') {
      await tx.post.updateMany({
        where: { id: report.targetId },
        data: {
          moderationStatus: status === 'RESOLVED' ? 'REMOVED' : 'PUBLISHED',
        },
      });
    }

    await tx.auditLog.create({
      data: {
        adminId: req.auth!.userId,
        action: `REPORT_${status}`,
        targetId: report.targetId,
        details: `Marked report ${report.id} as ${status}`,
      },
    });

    return report;
  });

  res.json({ report: updated });
});

adminRouter.get('/moderation/queue', async (_req, res) => {
  const [flaggedPosts, flaggedComments, flaggedMessages] = await Promise.all([
    prisma.post.findMany({
      where: { moderationStatus: 'PENDING_REVIEW' },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        title: true,
        content: true,
        isAnonymous: true,
        authorId: true,
        moderationEvidence: true,
        createdAt: true,
      },
    }),
    prisma.comment.findMany({
      where: { moderationStatus: 'PENDING_REVIEW' },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        postId: true,
        parentId: true,
        content: true,
        isAnonymous: true,
        authorId: true,
        moderationEvidence: true,
        createdAt: true,
      },
    }),
    prisma.communityMessage.findMany({
      where: { moderationStatus: 'PENDING_REVIEW' },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        communityId: true,
        text: true,
        isAnonymous: true,
        authorId: true,
        moderationEvidence: true,
        createdAt: true,
      },
    }),
  ]);

  res.json({ flaggedPosts, flaggedComments, flaggedMessages });
});

adminRouter.patch('/moderation/posts/:id', async (req: AuthedRequest, res) => {
  const status = String(req.body.status || '') as ModerationStatus;
  if (!['PUBLISHED', 'REMOVED'].includes(status)) {
    res.status(400).json({ error: 'Invalid moderation status.' });
    return;
  }

  const postId = String(req.params.id);
  const post = await prisma.$transaction(async (tx) => {
    const p = await tx.post.update({
      where: { id: postId },
      data: { moderationStatus: status },
    });
    await tx.auditLog.create({
      data: {
        adminId: req.auth!.userId,
        action: status === 'PUBLISHED' ? 'POST_APPROVED' : 'POST_REMOVED',
        targetId: postId,
        details: `Set post moderationStatus=${status}`,
      },
    });
    return p;
  });

  res.json({ post });
});

adminRouter.get('/dictionary', async (_req, res) => {
  const keywords = await prisma.moderationKeyword.findMany({
    orderBy: { addedAt: 'desc' },
    take: 6500,
  });
  res.json({ keywords });
});

adminRouter.post(
  '/dictionary',
  requireRole('MODERATOR', 'ADMIN', 'SUPER_ADMIN'),
  async (req: AuthedRequest, res) => {
    const word = String(req.body.word || '').trim().toLowerCase();
    const category = String(req.body.category || 'other');
    const severity = (req.body.severity || 'MEDIUM') as 'LOW' | 'MEDIUM' | 'HIGH';
    if (!word) {
      res.status(400).json({ error: 'Keyword word is required.' });
      return;
    }

    const keyword = await prisma.moderationKeyword.upsert({
      where: { word },
      update: { category, severity, isEnabled: true },
      create: { word, category, severity, isEnabled: true },
    });

    await prisma.auditLog.create({
      data: {
        adminId: req.auth!.userId,
        action: 'KEYWORD_ADDED',
        targetId: keyword.id,
        details: `Added keyword "${word}" (${severity})`,
      },
    });

    res.status(201).json({ keyword });
  }
);

adminRouter.patch(
  '/dictionary/:id',
  requireRole('MODERATOR', 'ADMIN', 'SUPER_ADMIN'),
  async (req, res) => {
    const keyword = await prisma.moderationKeyword.update({
      where: { id: String(req.params.id) },
      data: {
        ...(typeof req.body.isEnabled === 'boolean' ? { isEnabled: req.body.isEnabled } : {}),
        ...(typeof req.body.category === 'string' ? { category: req.body.category } : {}),
        ...(typeof req.body.severity === 'string'
          ? { severity: req.body.severity as 'LOW' | 'MEDIUM' | 'HIGH' }
          : {}),
      },
    });
    res.json({ keyword });
  }
);

adminRouter.delete(
  '/dictionary/:id',
  requireRole('ADMIN', 'SUPER_ADMIN'),
  async (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    await prisma.moderationKeyword.delete({ where: { id } });
    await prisma.auditLog.create({
      data: {
        adminId: req.auth!.userId,
        action: 'KEYWORD_REMOVED',
        targetId: id,
        details: 'Deleted moderation dictionary entry',
      },
    });
    res.json({ ok: true });
  }
);

adminRouter.post('/dictionary/bulk', async (req: AuthedRequest, res) => {
  const words: string[] = Array.isArray(req.body.words) ? req.body.words : [];
  const category = String(req.body.category || 'other');
  const severity = (req.body.severity || 'MEDIUM') as 'LOW' | 'MEDIUM' | 'HIGH';

  const clean = Array.from(
    new Set(words.map((w) => String(w).trim().toLowerCase()).filter(Boolean))
  ).slice(0, 6500);

  await prisma.moderationKeyword.createMany({
    data: clean.map((word) => ({ word, category, severity, isEnabled: true })),
    skipDuplicates: true,
  });

  await prisma.auditLog.create({
    data: {
      adminId: req.auth!.userId,
      action: 'DICTIONARY_CSV_IMPORT',
      targetId: 'dictionary',
      details: `Imported ${clean.length} moderation keywords`,
    },
  });

  res.status(201).json({ imported: clean.length });
});

adminRouter.get('/appeals', async (_req, res) => {
  const appeals = await prisma.appeal.findMany({
    orderBy: { createdAt: 'desc' },
    include: { user: { select: { id: true, displayName: true, email: true } } },
  });
  res.json({ appeals });
});

adminRouter.patch('/appeals/:id', async (req: AuthedRequest, res) => {
  const status = req.body.status === 'Approved' ? 'Approved' : 'Rejected';
  const appealId = String(req.params.id);

  const appeal = await prisma.$transaction(async (tx) => {
    const updated = await tx.appeal.update({
      where: { id: appealId },
      data: { status },
    });

    if (status === 'Approved') {
      await tx.user.update({
        where: { id: updated.userId },
        data: { isSuspended: false },
      });
    }

    await tx.auditLog.create({
      data: {
        adminId: req.auth!.userId,
        action: `APPEAL_${status.toUpperCase()}`,
        targetId: updated.id,
        details: `${status} appeal for user ${updated.userId}`,
      },
    });

    return updated;
  });

  res.json({ appeal });
});

adminRouter.get('/audit-logs', async (_req, res) => {
  const logs = await prisma.auditLog.findMany({
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: { admin: { select: { displayName: true } } },
  });
  res.json({ logs });
});
