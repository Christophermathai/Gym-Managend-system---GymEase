import { describe, it, expect } from 'vitest';
import {
  generateId,
  generateMemberId,
  formatCurrency,
  formatDate,
  cn,
} from '@/app/lib/utils';

describe('app/lib/utils', () => {
  it('generateId generates 16-hex ids with optional prefix', () => {
    const bare = generateId();
    const prefixed = generateId('mem_');
    expect(bare).toMatch(/^[0-9a-f]{16}$/);
    expect(prefixed).toMatch(/^mem_[0-9a-f]{16}$/);
    expect(bare).not.toBe(generateId());
  });

  it('generateMemberId produces GM + 9 digits', () => {
    expect(generateMemberId()).toMatch(/^GM\d{9}$/);
  });

  it('formatCurrency formats INR amounts cleanly', () => {
    const formatted = formatCurrency(1500);
    expect(formatted).toContain('1,500');
    expect(formatted).toMatch(/₹|INR/);
  });

  it('formatDate handles null, undefined, invalid strings, Date, epoch ms, and ISO strings', () => {
    expect(formatDate(null)).toBe('N/A');
    expect(formatDate(undefined)).toBe('N/A');
    expect(formatDate('')).toBe('N/A');
    expect(formatDate('not-a-date')).toBe('N/A');

    const dateObj = new Date(2026, 4, 15, 12, 0, 0);
    expect(formatDate(dateObj)).toBe('May 15, 2026');
    expect(formatDate(dateObj.getTime())).toBe('May 15, 2026');
    expect(formatDate('2026-05-15T12:00:00Z')).toContain('2026');
  });

  it('cn joins truthy class names and filters falsy values', () => {
    expect(cn('px-4', undefined, null, false, 'py-2', 'text-sm')).toBe('px-4 py-2 text-sm');
    expect(cn(false, null, undefined)).toBe('');
  });
});
