import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import {
  contentWriteRateLimiter,
  reportRateLimiter,
  requireAuth,
  type AuthedRequest,
} from '../middleware/auth.js';
import { moderationPipeline } from '../services/moderationPipeline.js';

export const postsRouter = Router();

const createPostSchema = z.object({
  communityId: z.string().optional(),
  category: z.string().min(1).max(40),
  isAnonymous: z.boolean().default(false),
  title: z.string().max(180).optional(),
  content: z.string().min(1).max(4000),
  imageUrls: z.array(z.string().url()).max(4).optional(),
  tags: z.array(z.string().max(30)).max(6).optional(),
  pollJson: z.unknown().optional(),
});

const editPostSchema = z.object({
  title: z.string().max(180).optional(),
  content: z.string().min(1).max(4000),
});

const createCommentSchema = z.object({
  content: z.string().min(1).max(1500),
  isAnonymous: z.boolean().default(false),
  parentId: z.string().optional(),
});

/**
 * List published posts with feed filters & pagination.
 * Never leaks authorId/author for anonymous posts to students.
 */
postsRouter.get('/', requireAuth, async (req: AuthedRequest, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)));
  const communityId = typeof req.query.communityId === 'string' ? req.query.communityId : undefined;
  const filter = typeof req.query.filter === 'string' ? req.query.filter : 'latest';
  const category = typeof req.query.category === 'string' ? req.query.category : undefined;

  const where = {
    moderationStatus: 'PUBLISHED' as const,
    ...(communityId ? { communityId } : {}),
    ...(category ? { category } : {}),
    ...(filter === 'opinions' ? { category: { in: ['opinion', 'confession'] } } : {}),
  };

  const posts = await prisma.post.findMany({
    where,
    orderBy:
      filter === 'popular' || filter === 'trending'
        ? [{ reactions: { _count: 'desc' } }, { createdAt: 'desc' }]
        : { createdAt: 'desc' },
    skip: (page - 1) * limit,
    take: limit,
    include: {
      author: {
        select: { id: true, displayName: true, handle: true, department: true, year: true },
      },
      community: { select: { id: true, name: true } },
      reactions: true,
      bookmarks: { where: { userId: req.auth!.userId }, select: { id: true } },
      comments: {
        where: { moderationStatus: 'PUBLISHED', parentId: null },
        include: {
          author: {
            select: { id: true, displayName: true, handle: true, department: true, year: true },
          },
          replies: {
            where: { moderationStatus: 'PUBLISHED' },
            include: {
              author: {
                select: { id: true, displayName: true, handle: true, department: true, year: true },
              },
            },
          },
        },
      },
    },
  });

  const sanitized = posts.map((p) => ({
    id: p.id,
    communityId: p.communityId,
    communityName: p.community?.name,
    category: p.category,
    isAnonymous: p.isAnonymous,
    isOwnPost: p.authorId === req.auth!.userId,
    bookmarked: p.bookmarks.length > 0,
    author: p.isAnonymous ? undefined : p.author,
    title: p.title,
    content: p.content,
    imageUrls: p.imageUrls,
    tags: p.tags,
    poll: p.pollJson,
    createdAt: p.createdAt,
    reactions: p.reactions,
    comments: p.comments.map((c) => ({
      id: c.id,
      postId: c.postId,
      isAnonymous: c.isAnonymous,
      author: c.isAnonymous ? undefined : c.author,
      content: c.content,
      createdAt: c.createdAt,
      replies: c.replies.map((r) => ({
        id: r.id,
        postId: r.postId,
        isAnonymous: r.isAnonymous,
        author: r.isAnonymous ? undefined : r.author,
        content: r.content,
        createdAt: r.createdAt,
      })),
    })),
  }));

  res.json({ posts: sanitized, page, limit });
});

postsRouter.get('/bookmarks/me', requireAuth, async (req: AuthedRequest, res) => {
  const bookmarks = await prisma.bookmark.findMany({
    where: { userId: req.auth!.userId },
    orderBy: { createdAt: 'desc' },
    include: {
      post: {
        include: {
          author: { select: { id: true, displayName: true, handle: true, department: true, year: true } },
          community: { select: { id: true, name: true } },
        },
      },
    },
  });

  res.json({
    bookmarks: bookmarks
      .filter((b) => b.post.moderationStatus === 'PUBLISHED')
      .map((b) => ({
        ...b.post,
        author: b.post.isAnonymous ? undefined : b.post.author,
      })),
  });
});

postsRouter.post('/:id/bookmark', requireAuth, async (req: AuthedRequest, res) => {
  const postId = String(req.params.id);
  const existing = await prisma.bookmark.findUnique({
    where: { userId_postId: { userId: req.auth!.userId, postId } },
  });

  if (existing) {
    await prisma.bookmark.delete({ where: { id: existing.id } });
    res.json({ bookmarked: false });
    return;
  }

  await prisma.bookmark.create({
    data: { userId: req.auth!.userId, postId },
  });
  res.json({ bookmarked: true });
});

postsRouter.post('/', requireAuth, contentWriteRateLimiter, async (req: AuthedRequest, res) => {
  const parsed = createPostSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid post payload', details: parsed.error.flatten() });
    return;
  }

  const decision = await moderationPipeline.evaluate(
    `${parsed.data.title ?? ''} ${parsed.data.content}`,
    'post'
  );

  const post = await prisma.post.create({
    data: {
      authorId: req.auth!.userId,
      communityId: parsed.data.communityId,
      category: parsed.data.category,
      isAnonymous: parsed.data.isAnonymous,
      title: parsed.data.title,
      content: parsed.data.content,
      imageUrls: parsed.data.imageUrls ?? [],
      tags: parsed.data.tags ?? [],
      pollJson: parsed.data.pollJson as object | undefined,
      moderationStatus: decision.status,
      moderationEvidence: decision.evidence ? (decision.evidence as object) : undefined,
    },
  });

  res.status(201).json({
    post: {
      id: post.id,
      moderationStatus: post.moderationStatus,
      isAnonymous: post.isAnonymous,
    },
    heldForReview: decision.flagged,
  });
});

postsRouter.patch('/:id', requireAuth, contentWriteRateLimiter, async (req: AuthedRequest, res) => {
  const postId = String(req.params.id);
  const existing = await prisma.post.findUnique({ where: { id: postId } });
  if (!existing || existing.authorId !== req.auth!.userId) {
    res.status(403).json({ error: 'Only the post author can edit this post.' });
    return;
  }

  const parsed = editPostSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid post edit payload.' });
    return;
  }

  const decision = await moderationPipeline.evaluate(
    `${parsed.data.title ?? ''} ${parsed.data.content}`,
    'post'
  );

  const updated = await prisma.post.update({
    where: { id: existing.id },
    data: {
      title: parsed.data.title ?? existing.title,
      content: parsed.data.content,
      moderationStatus: decision.status,
      moderationEvidence: decision.evidence ? (decision.evidence as object) : undefined,
    },
  });

  res.json({ post: updated, heldForReview: decision.flagged });
});

postsRouter.delete('/:id', requireAuth, async (req: AuthedRequest, res) => {
  const postId = String(req.params.id);
  const existing = await prisma.post.findUnique({ where: { id: postId } });
  if (!existing || existing.authorId !== req.auth!.userId) {
    res.status(403).json({ error: 'Only the post author can delete this post.' });
    return;
  }

  await prisma.post.update({
    where: { id: existing.id },
    data: { moderationStatus: 'REMOVED' },
  });
  res.json({ ok: true });
});

/**
 * Create a comment or nested reply on a post, moderated via the same pipeline.
 */
postsRouter.post(
  '/:id/comments',
  requireAuth,
  contentWriteRateLimiter,
  async (req: AuthedRequest, res) => {
    const postId = String(req.params.id);
    const parsed = createCommentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid comment payload.' });
      return;
    }

    const targetType = parsed.data.parentId ? 'reply' : 'comment';
    const decision = await moderationPipeline.evaluate(parsed.data.content, targetType);

    const comment = await prisma.comment.create({
      data: {
        postId,
        authorId: req.auth!.userId,
        parentId: parsed.data.parentId,
        isAnonymous: parsed.data.isAnonymous,
        content: parsed.data.content,
        moderationStatus: decision.status,
        moderationEvidence: decision.evidence ? (decision.evidence as object) : undefined,
      },
    });

    res.status(201).json({
      comment: {
        id: comment.id,
        moderationStatus: comment.moderationStatus,
        isAnonymous: comment.isAnonymous,
      },
      heldForReview: decision.flagged,
    });
  }
);

postsRouter.post('/:id/react', requireAuth, async (req: AuthedRequest, res) => {
  const postId = String(req.params.id);
  const type = String(req.body.type || 'like');
  const existing = await prisma.postReaction.findUnique({
    where: { postId_userId: { postId, userId: req.auth!.userId } },
  });

  if (existing && existing.type === type) {
    await prisma.postReaction.delete({ where: { id: existing.id } });
    res.json({ reacted: null });
    return;
  }

  await prisma.postReaction.upsert({
    where: { postId_userId: { postId, userId: req.auth!.userId } },
    create: { postId, userId: req.auth!.userId, type },
    update: { type },
  });
  res.json({ reacted: type });
});

postsRouter.post('/:id/report', requireAuth, reportRateLimiter, async (req: AuthedRequest, res) => {
  const reason = String(req.body.reason || '').trim().slice(0, 500);
  if (!reason) {
    res.status(400).json({ error: 'Report reason is required.' });
    return;
  }

  const post = await prisma.post.findUnique({ where: { id: String(req.params.id) } });
  if (!post) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }

  try {
    const report = await prisma.report.create({
      data: {
        reporterId: req.auth!.userId,
        targetType: 'Post',
        targetId: post.id,
        snippet: post.content.slice(0, 120),
        reason,
      },
    });
    res.status(201).json({ report });
  } catch {
    res.status(409).json({ error: 'You have already reported this post.' });
  }
});
