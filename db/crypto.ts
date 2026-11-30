/**
 * Web Crypto API AES-256-GCM encryption helpers.
 * Runs identically in Node.js (Electron) and Cloudflare Workers (OpenNext).
 */

const PREFIX = 'v1';

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function getKeyMaterial(): string {
  const secret = process.env.CONFIG_ENCRYPTION_KEY || process.env.JWT_SECRET;
  if (!secret || !secret.trim()) {
    throw new Error(
      'Missing CONFIG_ENCRYPTION_KEY or JWT_SECRET environment variable required to encrypt database configuration.'
    );
  }
  return secret.trim();
}

async function deriveAesKey(): Promise<CryptoKey> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is unavailable in this runtime.');
  }
  const encoder = new TextEncoder();
  const rawMaterial = encoder.encode(getKeyMaterial());
  const digest = await subtle.digest('SHA-256', rawMaterial);
  return subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(plaintext: string): Promise<string> {
  const subtle = globalThis.crypto.subtle;
  const key = await deriveAesKey();
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuffer = await subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  const cipherBytes = new Uint8Array(cipherBuffer);
  return `${PREFIX}:${encodeBase64Url(iv)}:${encodeBase64Url(cipherBytes)}`;
}

export async function decryptSecret(encoded: string): Promise<string> {
  const parts = encoded.split(':');
  if (parts.length !== 3 || parts[0] !== PREFIX) {
    throw new Error('Unsupported or corrupted encrypted configuration payload.');
  }
  const iv = decodeBase64Url(parts[1]);
  const cipherBytes = decodeBase64Url(parts[2]);
  if (iv.length !== 12 || cipherBytes.length === 0) {
    throw new Error('Invalid AES-GCM IV or ciphertext.');
  }
  const subtle = globalThis.crypto.subtle;
  const key = await deriveAesKey();
  const ivCopy = new Uint8Array(iv.length);
  ivCopy.set(iv);
  const cipherCopy = new Uint8Array(cipherBytes.length);
  cipherCopy.set(cipherBytes);
  const plainBuffer = await subtle.decrypt({ name: 'AES-GCM', iv: ivCopy }, key, cipherCopy);
  return new TextDecoder().decode(plainBuffer);
}
