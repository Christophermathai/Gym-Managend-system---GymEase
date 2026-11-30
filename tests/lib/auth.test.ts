import bcrypt from 'bcryptjs';
import { describe, it, expect } from 'vitest';
import {
  hashPassword,
  verifyPassword,
  needsPasswordRehash,
  createToken,
  verifyToken,
  extractToken,
} from '@/app/lib/auth';

describe('app/lib/auth', () => {
  it('hashes and verifies passwords with WebCrypto PBKDF2-SHA256 (100000 iterations)', async () => {
    const h1 = await hashPassword('StrongPass!99');
    const h2 = await hashPassword('StrongPass!99');

    expect(h1.startsWith('pbkdf2_sha256$100000$')).toBe(true);
    expect(h1).not.toBe(h2);
    expect(needsPasswordRehash(h1)).toBe(false);

    expect(await verifyPassword('StrongPass!99', h1)).toBe(true);
    expect(await verifyPassword('WrongPass!99', h1)).toBe(false);
    expect(await verifyPassword('StrongPass!99', 'pbkdf2_sha256$invalid')).toBe(false);
    expect(await verifyPassword('StrongPass!99', 'pbkdf2_sha256$0$abc$def')).toBe(false);
  });

  it('verifies legacy bcrypt hashes and flags them for rehash', async () => {
    const legacy = await bcrypt.hash('OldSecret1!', 4);
    expect(needsPasswordRehash(legacy)).toBe(true);
    expect(await verifyPassword('OldSecret1!', legacy)).toBe(true);
    expect(await verifyPassword('Nope', legacy)).toBe(false);
  });

  it('creates and verifies JWT tokens and rejects tampered tokens', () => {
    const token = createToken('user_123', 'owner@gym.test', 'owner');
    const decoded = verifyToken(token);
    expect(decoded).toMatchObject({
      userId: 'user_123',
      email: 'owner@gym.test',
      role: 'owner',
    });

    expect(verifyToken(`${token}tampered`)).toBeNull();
    expect(verifyToken('not-a-jwt')).toBeNull();
  });

  it('extractToken parses Bearer tokens and rejects invalid/sentinel values', () => {
    expect(extractToken(null)).toBeNull();
    expect(extractToken('Basic abc')).toBeNull();
    expect(extractToken('Bearer')).toBeNull();
    expect(extractToken('Bearer null')).toBeNull();
    expect(extractToken('Bearer undefined')).toBeNull();
    expect(extractToken('Bearer ')).toBeNull();
    expect(extractToken('Bearer http-only-cookie-active')).toBeNull();
    expect(extractToken('Bearer real-jwt-token')).toBe('real-jwt-token');
  });
});
