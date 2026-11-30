import { describe, it, expect, afterEach } from 'vitest';
import { encryptSecret, decryptSecret } from '@/db/crypto';

describe('db/crypto', () => {
  const origEncKey = process.env.CONFIG_ENCRYPTION_KEY;
  const origJwt = process.env.JWT_SECRET;

  afterEach(() => {
    if (origEncKey === undefined) delete process.env.CONFIG_ENCRYPTION_KEY;
    else process.env.CONFIG_ENCRYPTION_KEY = origEncKey;

    if (origJwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = origJwt;
  });

  it('encrypts and decrypts secrets round-trip with unique random IVs', async () => {
    const plain = 'postgresql://neondb_owner:secret123@ep-test.neon.tech/neondb?sslmode=require';
    const c1 = await encryptSecret(plain);
    const c2 = await encryptSecret(plain);

    expect(c1.startsWith('v1:')).toBe(true);
    expect(c1).not.toBe(c2);
    expect(await decryptSecret(c1)).toBe(plain);
    expect(await decryptSecret(c2)).toBe(plain);
  });

  it('uses CONFIG_ENCRYPTION_KEY when set and rejects decryption with different key', async () => {
    process.env.CONFIG_ENCRYPTION_KEY = 'custom-key-alpha';
    const cipher = await encryptSecret('sensitive-uri');
    expect(await decryptSecret(cipher)).toBe('sensitive-uri');

    process.env.CONFIG_ENCRYPTION_KEY = 'custom-key-beta';
    await expect(decryptSecret(cipher)).rejects.toThrow();
  });

  it('rejects malformed payloads and missing key material', async () => {
    await expect(decryptSecret('v2:abc:def')).rejects.toThrow('Unsupported or corrupted');
    await expect(decryptSecret('v1:AQID:AQID')).rejects.toThrow('Invalid AES-GCM IV');

    delete process.env.CONFIG_ENCRYPTION_KEY;
    delete process.env.JWT_SECRET;
    await expect(encryptSecret('test')).rejects.toThrow('Missing CONFIG_ENCRYPTION_KEY or JWT_SECRET');
  });
});
