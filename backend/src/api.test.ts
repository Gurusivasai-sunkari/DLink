import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type http from 'node:http';
import { createApp } from './server.js';
import { signAuthToken } from './middleware/auth.js';

let server: http.Server;
let baseUrl = '';

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'test-only-jwt-secret-at-least-32-characters-long';
  const created = createApp();
  server = created.server;
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
});

test('GET /api/health returns service readiness and database status', async () => {
  const res = await fetch(`${baseUrl}/api/health`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { ok: boolean; service: string; database: string };
  assert.equal(body.ok, true);
  assert.equal(body.service, 'dlink-backend');
  assert.equal(body.database, 'not_configured');
  assert.ok(res.headers.get('x-content-type-options') === 'nosniff');
});

test('GET /api/docs.json returns OpenAPI 3.0.3 specification', async () => {
  const res = await fetch(`${baseUrl}/api/docs.json`);
  assert.equal(res.status, 200);
  const spec = (await res.json()) as { openapi: string; paths: Record<string, unknown> };
  assert.equal(spec.openapi, '3.0.3');
  assert.ok(spec.paths['/api/posts']);
  assert.ok(spec.paths['/api/admin/students/{id}/role']);
});

test('Protected endpoints reject unauthenticated requests with 401', async () => {
  const endpoints = [
    ['GET', '/api/posts'],
    ['GET', '/api/communities'],
    ['GET', '/api/study/doubts'],
    ['GET', '/api/events'],
    ['GET', '/api/admin/overview'],
    ['PATCH', '/api/users/me'],
  ] as const;

  for (const [method, path] of endpoints) {
    const res = await fetch(`${baseUrl}${path}`, { method });
    assert.equal(res.status, 401, `Expected 401 for ${method} ${path}`);
  }
});

test('RBAC blocks STUDENT from admin endpoints and blocks ADMIN from SUPER_ADMIN role promotion', async () => {
  const studentToken = signAuthToken({ userId: 'stu-1', role: 'STUDENT' });
  const adminToken = signAuthToken({ userId: 'adm-1', role: 'ADMIN' });

  const stuAdminRes = await fetch(`${baseUrl}/api/admin/overview`, {
    headers: { Authorization: `Bearer ${studentToken}` },
  });
  assert.equal(stuAdminRes.status, 403);

  const stuEventCreate = await fetch(`${baseUrl}/api/events`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${studentToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      title: 'Unauthorized Event',
      description: 'Should fail',
      date: '2026-12-20',
      time: '5:00 PM',
      venue: 'Quad',
      category: 'Academic',
    }),
  });
  assert.equal(stuEventCreate.status, 403);

  const adminPromoteRes = await fetch(`${baseUrl}/api/admin/students/stu-1/role`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ role: 'ADMIN' }),
  });
  assert.equal(adminPromoteRes.status, 403);
});

test('Zod validation rejects malformed payloads with 400', async () => {
  const studentToken = signAuthToken({ userId: 'stu-1', role: 'STUDENT' });
  const superToken = signAuthToken({ userId: 'sup-1', role: 'SUPER_ADMIN' });

  const badGoogle = await fetch(`${baseUrl}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: 'short' }),
  });
  assert.equal(badGoogle.status, 400);

  const badPost = await fetch(`${baseUrl}/api/posts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${studentToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ category: '', content: '' }),
  });
  assert.equal(badPost.status, 400);

  const badRole = await fetch(`${baseUrl}/api/admin/students/stu-1/role`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${superToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ role: 'SUPER_ADMIN' }),
  });
  assert.equal(badRole.status, 400);
});
