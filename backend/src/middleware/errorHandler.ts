import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof multer.MulterError) {
    res.status(400).json({ error: `Upload error: ${err.message}` });
    return;
  }

  if (typeof err === 'object' && err !== null && 'code' in err) {
    const prismaErr = err as { code?: string; message?: string };
    if (prismaErr.code === 'P2002') {
      res.status(409).json({ error: 'Duplicate record violates unique constraint.' });
      return;
    }
    if (prismaErr.code === 'P2025') {
      res.status(404).json({ error: 'Requested record was not found.' });
      return;
    }
    if (prismaErr.code === 'P1001' || prismaErr.code === 'P1002') {
      res.status(503).json({ error: 'Database is currently unreachable.' });
      return;
    }
  }

  const message = err instanceof Error ? err.message : 'Internal server error';
  console.error('[error]', message);
  res.status(500).json({ error: 'Internal server error' });
}
