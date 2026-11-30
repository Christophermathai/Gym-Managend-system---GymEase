import { describe, it, expect } from 'vitest';
import {
  normalizeNeonConnectionString,
  validateNeonConnectionString,
  maskConnectionString,
  classifyNeonError,
} from '@/db/connectionString';

describe('db/connectionString', () => {
  describe('normalizeNeonConnectionString', () => {
    it('trims whitespace, removes psql wrapper, and strips surrounding quotes', () => {
      expect(normalizeNeonConnectionString('')).toBe('');
      expect(normalizeNeonConnectionString("  psql 'postgresql://u:p@ep.neon.tech/db?sslmode=require'  ")).toBe(
        'postgresql://u:p@ep.neon.tech/db?sslmode=require'
      );
      expect(normalizeNeonConnectionString('psql "postgres://u:p@host/db"')).toBe(
        'postgres://u:p@host/db'
      );
      expect(normalizeNeonConnectionString('"postgresql://u:p@host/db"')).toBe(
        'postgresql://u:p@host/db'
      );
    });
  });

  describe('validateNeonConnectionString', () => {
    it('rejects empty, malformed, non-postgres protocols, and missing URI components', () => {
      expect(validateNeonConnectionString('   ').valid).toBe(false);
      expect(validateNeonConnectionString('not-a-url').valid).toBe(false);
      expect(validateNeonConnectionString('mysql://u:p@host/db').error).toContain('Unsupported protocol');
      expect(validateNeonConnectionString('postgresql://u:p@/db').valid).toBe(false);
      expect(validateNeonConnectionString('postgresql://host/db').error).toContain('missing a database username');
      expect(validateNeonConnectionString('postgresql://u:p@host/').error).toContain('missing a database name');
    });

    it('accepts valid URIs and warns when .neon.tech omits sslmode', () => {
      const noSsl = validateNeonConnectionString('postgresql://user:pass@ep-cool.us-east-2.aws.neon.tech/neondb');
      expect(noSsl.valid).toBe(true);
      expect(noSsl.warning).toContain('sslmode=require');

      const withSsl = validateNeonConnectionString(
        "psql 'postgres://user:pass@ep-cool.us-east-2.aws.neon.tech/neondb?sslmode=require'"
      );
      expect(withSsl.valid).toBe(true);
      expect(withSsl.warning).toBeUndefined();
      expect(withSsl.normalized).toBe('postgres://user:pass@ep-cool.us-east-2.aws.neon.tech/neondb?sslmode=require');
    });
  });

  describe('maskConnectionString', () => {
    it('masks passwords while preserving protocol, user, host, port, and database', () => {
      expect(maskConnectionString('postgresql://alice:SuperSecret!@ep.neon.tech:5432/gymdb?sslmode=require')).toBe(
        'postgresql://alice:****@ep.neon.tech:5432/gymdb'
      );
      expect(maskConnectionString('garbage')).toBe('postgresql://****');
    });
  });

  describe('classifyNeonError', () => {
    it('classifies auth, database missing, host unreachable, timeout, SSL, and fallback errors safely', () => {
      expect(
        classifyNeonError({ code: '28P01', message: 'password authentication failed for postgresql://u:secret@h/d' })
      ).toMatchObject({
        code: '28P01',
        title: 'Authentication Failed',
        detail: 'password authentication failed for postgresql://u:****@h/d',
      });

      expect(classifyNeonError({ code: '3D000', message: 'database "foo" does not exist' }).title).toBe(
        'Database Not Found'
      );
      expect(classifyNeonError({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND host' }).title).toBe(
        'Host Unreachable'
      );
      expect(classifyNeonError(new Error('Request timed out after 15000ms')).title).toBe('Connection Timed Out');
      expect(classifyNeonError(new Error('TLS certificate mismatch')).code).toBe('SSL_ERROR');
      expect(classifyNeonError(new Error('Weird failure')).code).toBe('CONNECTION_FAILED');
    });
  });
});
