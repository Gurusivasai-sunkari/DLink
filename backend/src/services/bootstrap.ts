import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '../db.js';

/**
 * One-time secure Super Admin bootstrap.
 * Uses SUPER_ADMIN_REG_NO (defaults to DLINK-SUPER-001).
 * If SUPER_ADMIN_INITIAL_PASSWORD is not provided, generates a strong
 * one-time random password locally and displays it once in stdout.
 * Stores only the bcrypt hash and enforces mustChangePassword=true.
 */
export async function ensureSuperAdminBootstrap(): Promise<void> {
  const regNo = process.env.SUPER_ADMIN_REG_NO?.trim() || 'DLINK-SUPER-001';
  const email = process.env.SUPER_ADMIN_EMAIL?.trim() || null;

  const existingSuperAdmin = await prisma.user.findFirst({
    where: { role: 'SUPER_ADMIN' },
  });

  if (existingSuperAdmin) {
    return;
  }

  const configuredPassword = process.env.SUPER_ADMIN_INITIAL_PASSWORD?.trim();
  const initialPassword =
    configuredPassword || crypto.randomBytes(14).toString('base64url');

  const passwordHash = await bcrypt.hash(initialPassword, 12);

  await prisma.user.create({
    data: {
      registrationNumber: regNo,
      email,
      passwordHash,
      displayName: 'DLink Super Admin',
      handle: `@${regNo.toLowerCase()}`,
      department: 'Administration',
      year: 'Staff',
      role: 'SUPER_ADMIN',
      mustChangePassword: true,
    },
  });

  console.log(`[bootstrap] Initial SUPER_ADMIN created for registrationNumber=${regNo}.`);
  if (!configuredPassword) {
    console.log(
      `[bootstrap] ONE-TIME INITIAL PASSWORD (shown once, change on first login): ${initialPassword}`
    );
  }
}
