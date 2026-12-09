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

export const studyRouter = Router();

const doubtSchema = z.object({
  subject: z.string().min(1).max(80),
  department: z.string().min(1).max(60),
  semester: z.string().min(1).max(20),
  category: z.string().min(1).max(40),
  title: z.string().min(3).max(200),
  details: z.string().min(3).max(3000),
  isAnonymous: z.boolean().default(false),
});

const answerSchema = z.object({
  content: z.string().min(2).max(2500),
  isAnonymous: z.boolean().default(false),
});

const noteSchema = z.object({
  title: z.string().min(3).max(180),
  subject: z.string().min(1).max(80),
  department: z.string().min(1).max(60),
  semester: z.string().min(1).max(20),
  description: z.string().min(3).max(1000),
  fileType: z.enum(['PDF', 'MD', 'Deck']),
  fileUrl: z.string().url().optional(),
  previewText: z.string().max(4000).optional(),
});

studyRouter.get('/doubts', requireAuth, async (req, res) => {
  const department = typeof req.query.department === 'string' ? req.query.department : undefined;
  const semester = typeof req.query.semester === 'string' ? req.query.semester : undefined;
  const subject = typeof req.query.subject === 'string' ? req.query.subject : undefined;

  const doubts = await prisma.studyDoubt.findMany({
    where: {
      ...(department && department !== 'All' ? { department } : {}),
      ...(semester && semester !== 'All' ? { semester } : {}),
      ...(subject && subject !== 'All' ? { subject } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: {
      author: { select: { id: true, displayName: true, department: true, year: true } },
      answers: {
        orderBy: [{ isAccepted: 'desc' }, { upvotes: 'desc' }],
        include: {
          author: { select: { id: true, displayName: true, department: true, year: true } },
        },
      },
    },
  });

  res.json({
    doubts: doubts.map((d) => ({
      ...d,
      authorId: undefined,
      author: d.isAnonymous ? undefined : d.author,
      answers: d.answers.map((a) => ({
        ...a,
        authorId: undefined,
        author: a.isAnonymous ? undefined : a.author,
      })),
    })),
  });
});

studyRouter.post('/doubts', requireAuth, contentWriteRateLimiter, async (req: AuthedRequest, res) => {
  const parsed = doubtSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid doubt payload.' });
    return;
  }

  const doubt = await prisma.studyDoubt.create({
    data: {
      ...parsed.data,
      authorId: req.auth!.userId,
    },
  });
  res.status(201).json({ doubt });
});

studyRouter.post(
  '/doubts/:id/answers',
  requireAuth,
  contentWriteRateLimiter,
  async (req: AuthedRequest, res) => {
    const parsed = answerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid answer payload.' });
      return;
    }

    const decision = await moderationPipeline.evaluate(parsed.data.content, 'comment');
    if (decision.flagged) {
      res.status(202).json({
        heldForReview: true,
        message: 'Answer matched restricted keywords and requires moderation review.',
      });
      return;
    }

    const answer = await prisma.doubtAnswer.create({
      data: {
        doubtId: String(req.params.id),
        authorId: req.auth!.userId,
        content: parsed.data.content,
        isAnonymous: parsed.data.isAnonymous,
      },
    });
    res.status(201).json({ answer });
  }
);

studyRouter.post('/doubts/:doubtId/answers/:answerId/upvote', requireAuth, async (req, res) => {
  const answer = await prisma.doubtAnswer.update({
    where: { id: String(req.params.answerId) },
    data: { upvotes: { increment: 1 } },
  });
  res.json({ answer });
});

studyRouter.post('/doubts/:doubtId/answers/:answerId/accept', requireAuth, async (req: AuthedRequest, res) => {
  const doubtId = String(req.params.doubtId);
  const answerId = String(req.params.answerId);

  const doubt = await prisma.studyDoubt.findUnique({ where: { id: doubtId } });
  if (!doubt) {
    res.status(404).json({ error: 'Doubt not found.' });
    return;
  }
  if (doubt.authorId !== req.auth!.userId && req.auth!.role === 'STUDENT') {
    res.status(403).json({ error: 'Only the doubt author or staff can mark useful answers.' });
    return;
  }

  const [updatedAnswer] = await prisma.$transaction([
    prisma.doubtAnswer.update({
      where: { id: answerId },
      data: { isAccepted: true },
    }),
    prisma.studyDoubt.update({
      where: { id: doubtId },
      data: { solved: true },
    }),
  ]);

  res.json({ answer: updatedAnswer, solved: true });
});

studyRouter.get('/notes', requireAuth, async (req, res) => {
  const semester = typeof req.query.semester === 'string' ? req.query.semester : undefined;
  const fileType = typeof req.query.fileType === 'string' ? req.query.fileType : undefined;
  const department = typeof req.query.department === 'string' ? req.query.department : undefined;

  const notes = await prisma.studyNote.findMany({
    where: {
      ...(semester && semester !== 'All' ? { semester } : {}),
      ...(fileType && fileType !== 'All' ? { fileType } : {}),
      ...(department && department !== 'All' ? { department } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: { uploader: { select: { displayName: true } } },
  });

  res.json({ notes });
});

studyRouter.post('/notes', requireAuth, contentWriteRateLimiter, async (req: AuthedRequest, res) => {
  const parsed = noteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid note payload.' });
    return;
  }

  const note = await prisma.studyNote.create({
    data: {
      ...parsed.data,
      uploaderId: req.auth!.userId,
    },
  });
  res.status(201).json({ note });
});

studyRouter.post('/notes/:id/download', requireAuth, async (req, res) => {
  const note = await prisma.studyNote.update({
    where: { id: String(req.params.id) },
    data: { downloads: { increment: 1 } },
  });
  res.json({ downloads: note.downloads, fileUrl: note.fileUrl });
});

studyRouter.post('/notes/:id/report', requireAuth, reportRateLimiter, async (req: AuthedRequest, res) => {
  const reason = String(req.body.reason || 'Reported Study Hub resource').trim().slice(0, 500);
  const noteId = String(req.params.id);

  const note = await prisma.studyNote.findUnique({ where: { id: noteId } });
  if (!note) {
    res.status(404).json({ error: 'Note not found.' });
    return;
  }

  try {
    const report = await prisma.report.create({
      data: {
        reporterId: req.auth!.userId,
        targetType: 'Resource',
        targetId: note.id,
        snippet: `${note.title} (${note.subject})`,
        reason,
      },
    });
    res.status(201).json({ report });
  } catch {
    res.status(409).json({ error: 'You have already reported this resource.' });
  }
});
