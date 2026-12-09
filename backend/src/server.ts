import 'dotenv/config';
import http from 'node:http';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { Server as SocketIOServer } from 'socket.io';
import { prisma } from './db.js';
import { requireAuth } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { openApiSpec } from './openapi.js';
import { adminRouter } from './routes/admin.js';
import { authRouter } from './routes/auth.js';
import { communitiesRouter } from './routes/communities.js';
import { eventsRouter } from './routes/events.js';
import { postsRouter } from './routes/posts.js';
import { studyRouter } from './routes/study.js';
import { usersRouter } from './routes/users.js';
import { ensureSuperAdminBootstrap } from './services/bootstrap.js';
import { uploadMediaToR2 } from './services/storage.js';

export function createApp() {
  const app = express();
  const server = http.createServer(app);
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';

  const io = new SocketIOServer(server, {
    cors: { origin: frontendUrl, credentials: true },
  });
  app.set('io', io);

  io.on('connection', (socket) => {
    socket.on('community:join', (communityId: string) => {
      if (typeof communityId === 'string' && communityId.trim()) {
        socket.join(`community:${communityId}`);
      }
    });
    socket.on('community:leave', (communityId: string) => {
      if (typeof communityId === 'string' && communityId.trim()) {
        socket.leave(`community:${communityId}`);
      }
    });
  });

  app.use(helmet());
  app.use(cors({ origin: frontendUrl, credentials: true }));
  app.use(express.json({ limit: '2mb' }));

  // Structured request logging
  app.use((req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      if (process.env.NODE_ENV !== 'test') {
        console.log(
          JSON.stringify({
            ts: new Date().toISOString(),
            method: req.method,
            path: req.originalUrl,
            status: res.statusCode,
            ms: Date.now() - started,
          })
        );
      }
    });
    next();
  });

  const ALLOWED_MIME_TYPES = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/pdf',
    'text/markdown',
    'text/plain',
  ]);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (ALLOWED_MIME_TYPES.has(file.mimetype)) {
        cb(null, true);
      } else {
        cb(new Error('Unsupported file type. Allowed: JPEG, PNG, WEBP, PDF, MD, TXT.'));
      }
    },
  });

  app.get('/api/health', async (_req, res) => {
    let database: 'connected' | 'not_configured' | 'unreachable' = 'not_configured';
    if (process.env.DATABASE_URL) {
      try {
        await prisma.$queryRaw`SELECT 1`;
        database = 'connected';
      } catch {
        database = 'unreachable';
      }
    }
    res.json({
      ok: true,
      service: 'dlink-backend',
      campus: 'SRM AP',
      database,
    });
  });

  app.get('/api/docs.json', (_req, res) => {
    res.json(openApiSpec);
  });

  app.get('/api/docs', (_req, res) => {
    res.type('html').send(`<!doctype html>
<html>
  <head>
    <title>DLink API Docs</title>
    <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>SwaggerUIBundle({ url: '/api/docs.json', dom_id: '#swagger-ui' });</script>
  </body>
</html>`);
  });

  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/posts', postsRouter);
  app.use('/api/communities', communitiesRouter);
  app.use('/api/study', studyRouter);
  app.use('/api/events', eventsRouter);
  app.use('/api/admin', adminRouter);

  app.post('/api/media/upload', requireAuth, upload.single('file'), async (req, res, next) => {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded.' });
      return;
    }
    try {
      const url = await uploadMediaToR2(
        req.file.buffer,
        req.file.mimetype,
        req.file.originalname
      );
      res.status(201).json({ url });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Media storage unavailable.',
      });
    }
  });

  app.use(errorHandler);

  return { app, server };
}

const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));

if (isDirectRun) {
  const port = Number(process.env.PORT || 4000);
  const { server } = createApp();

  const start = async () => {
    if (process.env.DATABASE_URL) {
      try {
        await ensureSuperAdminBootstrap();
      } catch (err) {
        console.warn(
          '[bootstrap] Database not reachable yet:',
          err instanceof Error ? err.message : err
        );
      }
    } else {
      console.warn('[startup] DATABASE_URL not set; skipping database bootstrap.');
    }

    server.listen(port, () => {
      console.log(`DLink backend listening on http://localhost:${port}`);
    });
  };

  start();
}
