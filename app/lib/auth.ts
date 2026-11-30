import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';

const SECURE_JWT_SECRET = process.env.JWT_SECRET;

if (!SECURE_JWT_SECRET) {
  // We throw here because without a secret, JWTs are not secure and signatures cannot be verified.
  // In our Electron environment, this is set by the main process during server spawn.
  throw new Error('FATAL: JWT_SECRET environment variable is missing.');
}

const JWT_SECRET: string = SECURE_JWT_SECRET;

const PBKDF2_PREFIX = 'pbkdf2_sha256';
// 100,000 is the maximum iteration count supported natively by Cloudflare Workers WebCrypto
const PBKDF2_ITERATIONS = 100000;
const PBKDF2_KEY_BITS = 256;

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function derivePbkdf2Bits(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is unavailable in this runtime.');
  }
  const saltCopy = new Uint8Array(salt.length);
  saltCopy.set(salt);
  const key = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', salt: saltCopy, iterations, hash: 'SHA-256' },
    key,
    PBKDF2_KEY_BITS
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const derived = await derivePbkdf2Bits(password, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${toBase64Url(salt)}$${toBase64Url(derived)}`;
}

export function needsPasswordRehash(hash: string): boolean {
  return !hash.startsWith(`${PBKDF2_PREFIX}$`);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (hash.startsWith(`${PBKDF2_PREFIX}$`)) {
    const parts = hash.split('$');
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    if (!Number.isFinite(iterations) || iterations <= 0) return false;
    try {
      const salt = fromBase64Url(parts[2]);
      const expected = fromBase64Url(parts[3]);
      const actual = await derivePbkdf2Bits(password, salt, iterations);
      if (actual.length !== expected.length) return false;
      let diff = 0;
      for (let i = 0; i < actual.length; i++) {
        diff |= actual[i] ^ expected[i];
      }
      return diff === 0;
    } catch {
      return false;
    }
  }

  // Backward-compatible fallback for legacy $2a$ / $2b$ bcrypt hashes
  return bcrypt.compare(password, hash);
}

export function createToken(userId: string, email: string, role: string): string {
  return jwt.sign({ userId, email, role }, JWT_SECRET, { expiresIn: '7d' });
}

export function verifyToken(token: string): { userId: string; email: string; role: string } | null {
  try {
    return jwt.verify(token, JWT_SECRET) as unknown as { userId: string; email: string; role: string };
  } catch {
    return null;
  }
}

export function extractToken(authHeader: string | null): string | null {
  if (!authHeader) return null;
  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') return null;
  if (
    parts[1] === 'null' ||
    parts[1] === 'undefined' ||
    parts[1] === '' ||
    parts[1] === 'http-only-cookie-active'
  ) {
    return null;
  }
  return parts[1];
}
