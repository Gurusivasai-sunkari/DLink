import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import {
  contentWriteRateLimiter,
  requireAuth,
  requireRole,
  type AuthedRequest,
} from '../middleware/auth.js';
import { moderationPipeline } from '../services/moderationPipeline.js';

export const communitiesRouter = Router();

const createCommunitySchema = z.object({
  name: z.string().min(2).max(80),
  description: z.string().min(5).max(500),
  category: z.enum(['DEPARTMENT', 'HOSTEL', 'CLUB', 'INTEREST']),
  rules: z.array(z.string().max(200)).max(10).optional(),
});

const sendMessageSchema = z.object({
  text: z.string().min(1).max(2000),
  isAnonymous: z.boolean().default(false),
  imageUrl: z.string().url().optional(),
  fileName: z.string().max(180).optional(),
  replyToId: z.string().optional(),
});

communitiesRouter.get('/', requireAuth, async (req: AuthedRequest, res) => {
  const communities = await prisma.community.findMany({
    include: {
      _count: { select: { members: true } },
      members: {
        where: { userId: req.auth!.userId },
        select: { id: true },
      },
    },
    orderBy: { name: 'asc' },
  });

  res.json({
    communities: communities.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      category: c.category.toLowerCase(),
      memberCount: c._count.members,
      isJoined: c.members.length > 0,
      rules: c.rules,
    })),
  });
});

communitiesRouter.post(
  '/',
  requireAuth,
  requireRole('MODERATOR', 'ADMIN', 'SUPER_ADMIN'),
  async (req: AuthedRequest, res) => {
    const parsed = createCommunitySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid community payload.' });
      return;
    }

    const community = await prisma.community.create({
      data: {
        ...parsed.data,
        rules: parsed.data.rules ?? ['Be respectful to all SRM AP students.'],
        members: {
          create: { userId: req.auth!.userId, isModerator: true },
        },
      },
    });
    res.status(201).json({ community });
  }
);

communitiesRouter.get('/:id', requireAuth, async (req: AuthedRequest, res) => {
  const communityId = String(req.params.id);
  const community = await prisma.community.findUnique({
    where: { id: communityId },
    include: {
      _count: { select: { members: true, posts: true } },
      members: {
        take: 50,
        include: {
          user: {
            select: {
              id: true,
              displayName: true,
              handle: true,
              department: true,
              year: true,
            },
          },
        },
      },
    },
  });

  if (!community) {
    res.status(404).json({ error: 'Community not found.' });
    return;
  }

  res.json({
    community: {
      id: community.id,
      name: community.name,
      description: community.description,
      category: community.category.toLowerCase(),
      rules: community.rules,
      memberCount: community._count.members,
      postCount: community._count.posts,
      isJoined: community.members.some((m) => m.userId === req.auth!.userId),
      members: community.members.map((m) => ({
        ...m.user,
        role: m.isModerator ? 'moderator' : 'member',
      })),
    },
  });
});

communitiesRouter.post('/:id/join', requireAuth, async (req: AuthedRequest, res) => {
  const communityId = String(req.params.id);
  const existing = await prisma.communityMember.findUnique({
    where: {
      userId_communityId: {
        userId: req.auth!.userId,
        communityId,
      },
    },
  });

  if (existing) {
    await prisma.communityMember.delete({ where: { id: existing.id } });
    res.json({ joined: false });
    return;
  }

  await prisma.communityMember.create({
    data: { userId: req.auth!.userId, communityId },
  });
  res.json({ joined: true });
});

communitiesRouter.get('/:id/messages', requireAuth, async (req, res) => {
  const communityId = String(req.params.id);
  const messages = await prisma.communityMessage.findMany({
    where: { communityId, moderationStatus: 'PUBLISHED' },
    orderBy: { createdAt: 'asc' },
    take: 100,
    include: {
      author: { select: { id: true, displayName: true } },
      replyTo: {
        select: {
          id: true,
          isAnonymous: true,
          text: true,
          author: { select: { displayName: true } },
        },
      },
    },
  });

  res.json({
    messages: messages.map((m) => ({
      id: m.id,
      communityId: m.communityId,
      isAnonymous: m.isAnonymous,
      author: m.isAnonymous ? undefined : m.author,
      text: m.text,
      imageUrl: m.imageUrl,
      fileName: m.fileName,
      replyTo: m.replyTo
        ? {
            id: m.replyTo.id,
            authorLabel: m.replyTo.isAnonymous
              ? 'Anonymous Student'
              : m.replyTo.author.displayName,
            text: m.replyTo.text.slice(0, 70),
          }
        : undefined,
      reactions: m.reactionsJson,
      createdAt: m.createdAt,
    })),
  });
});

communitiesRouter.post(
  '/:id/messages',
  requireAuth,
  contentWriteRateLimiter,
  async (req: AuthedRequest, res) => {
    const parsed = sendMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid message payload.' });
      return;
    }

    const decision = await moderationPipeline.evaluate(
      parsed.data.text,
      'community_message'
    );

    const communityId = String(req.params.id);
    const msg = await prisma.communityMessage.create({
      data: {
        communityId,
        authorId: req.auth!.userId,
        isAnonymous: parsed.data.isAnonymous,
        text: parsed.data.text,
        imageUrl: parsed.data.imageUrl,
        fileName: parsed.data.fileName,
        replyToId: parsed.data.replyToId,
        moderationStatus: decision.status,
        moderationEvidence: decision.evidence ? (decision.evidence as object) : undefined,
      },
      include: {
        author: { select: { id: true, displayName: true } },
      },
    });

    const io = req.app.get('io');
    if (io && msg.moderationStatus === 'PUBLISHED') {
      io.to(`community:${communityId}`).emit('community:message', {
        id: msg.id,
        communityId: msg.communityId,
        isAnonymous: msg.isAnonymous,
        author: msg.isAnonymous ? undefined : msg.author,
        text: msg.text,
        imageUrl: msg.imageUrl,
        fileName: msg.fileName,
        createdAt: msg.createdAt,
      });
    }

    res.status(201).json({
      id: msg.id,
      heldForReview: decision.flagged,
    });
  }
);

communitiesRouter.post('/:id/messages/:messageId/react', requireAuth, async (req, res) => {
  const emoji = String(req.body.emoji || '👍').slice(0, 8);
  const messageId = String(req.params.messageId);
  const msg = await prisma.communityMessage.findUnique({ where: { id: messageId } });
  if (!msg) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }

  const current = (msg.reactionsJson as Record<string, number>) || {};
  const next = { ...current, [emoji]: (current[emoji] ?? 0) + 1 };
  await prisma.communityMessage.update({
    where: { id: messageId },
    data: { reactionsJson: next },
  });

  res.json({ reactions: next });
});

communitiesRouter.delete(
  '/:id/messages/:messageId',
  requireAuth,
  requireRole('COMMUNITY_MODERATOR', 'MODERATOR', 'ADMIN', 'SUPER_ADMIN'),
  async (req: AuthedRequest, res) => {
    const messageId = String(req.params.messageId);
    await prisma.communityMessage.update({
      where: { id: messageId },
      data: { moderationStatus: 'REMOVED' },
    });
    await prisma.auditLog.create({
      data: {
        adminId: req.auth!.userId,
        action: 'MESSAGE_REMOVED',
        targetId: messageId,
        details: 'Removed community chat message',
      },
    });
    res.json({ ok: true });
  }
);
