import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth, requireRole, type AuthedRequest } from '../middleware/auth.js';

export const eventsRouter = Router();

const eventSchema = z.object({
  title: z.string().min(2).max(160),
  description: z.string().min(1).max(2000),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().min(1).max(60),
  venue: z.string().min(1).max(120),
  category: z.string().min(1).max(50),
});

eventsRouter.get('/', requireAuth, async (req: AuthedRequest, res) => {
  const events = await prisma.campusEvent.findMany({
    orderBy: { date: 'asc' },
    include: {
      _count: { select: { interests: true } },
      interests: { where: { userId: req.auth!.userId }, select: { id: true } },
      reminders: { where: { userId: req.auth!.userId }, select: { id: true } },
    },
  });

  res.json({
    events: events.map((ev) => ({
      id: ev.id,
      title: ev.title,
      description: ev.description,
      date: ev.date,
      time: ev.time,
      venue: ev.venue,
      category: ev.category,
      organizer: ev.organizer,
      interestedCount: ev._count.interests,
      interested: ev.interests.length > 0,
      reminderSet: ev.reminders.length > 0,
    })),
  });
});

eventsRouter.get('/:id', requireAuth, async (req: AuthedRequest, res) => {
  const ev = await prisma.campusEvent.findUnique({
    where: { id: String(req.params.id) },
    include: {
      _count: { select: { interests: true } },
      interests: { where: { userId: req.auth!.userId }, select: { id: true } },
      reminders: { where: { userId: req.auth!.userId }, select: { id: true } },
    },
  });
  if (!ev) {
    res.status(404).json({ error: 'Event not found.' });
    return;
  }
  res.json({
    event: {
      ...ev,
      interestedCount: ev._count.interests,
      interested: ev.interests.length > 0,
      reminderSet: ev.reminders.length > 0,
    },
  });
});

eventsRouter.post(
  '/',
  requireAuth,
  requireRole('ADMIN', 'SUPER_ADMIN'),
  async (req, res) => {
    const parsed = eventSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid event payload.' });
      return;
    }

    const event = await prisma.campusEvent.create({ data: parsed.data });
    res.status(201).json({ event });
  }
);

eventsRouter.patch(
  '/:id',
  requireAuth,
  requireRole('ADMIN', 'SUPER_ADMIN'),
  async (req, res) => {
    const parsed = eventSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid event update payload.' });
      return;
    }

    const event = await prisma.campusEvent.update({
      where: { id: String(req.params.id) },
      data: parsed.data,
    });
    res.json({ event });
  }
);

eventsRouter.delete(
  '/:id',
  requireAuth,
  requireRole('ADMIN', 'SUPER_ADMIN'),
  async (req, res) => {
    await prisma.campusEvent.delete({ where: { id: String(req.params.id) } });
    res.json({ ok: true });
  }
);

eventsRouter.post('/:id/interest', requireAuth, async (req: AuthedRequest, res) => {
  const eventId = String(req.params.id);
  const existing = await prisma.eventInterest.findUnique({
    where: { userId_eventId: { userId: req.auth!.userId, eventId } },
  });

  if (existing) {
    await prisma.eventInterest.delete({ where: { id: existing.id } });
    res.json({ interested: false });
    return;
  }

  await prisma.eventInterest.create({
    data: { userId: req.auth!.userId, eventId },
  });
  res.json({ interested: true });
});

eventsRouter.post('/:id/reminder', requireAuth, async (req: AuthedRequest, res) => {
  const eventId = String(req.params.id);
  const existing = await prisma.eventReminder.findUnique({
    where: { userId_eventId: { userId: req.auth!.userId, eventId } },
  });

  if (existing) {
    await prisma.eventReminder.delete({ where: { id: existing.id } });
    res.json({ reminderSet: false });
    return;
  }

  await prisma.eventReminder.create({
    data: { userId: req.auth!.userId, eventId },
  });
  res.json({ reminderSet: true });
});
