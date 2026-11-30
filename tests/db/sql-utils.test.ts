import { describe, it, expect } from 'vitest';
import {
  convertPlaceholdersToPostgres,
  normalizeSqlParams,
  coercePostgresRow,
} from '@/db/sql-utils';

describe('db/sql-utils', () => {
  describe('convertPlaceholdersToPostgres', () => {
    it('converts positional ? placeholders sequentially to $1, $2, ...', () => {
      const sql = 'SELECT * FROM members WHERE is_active = ? AND name LIKE ? LIMIT ? OFFSET ?';
      expect(convertPlaceholdersToPostgres(sql)).toBe(
        'SELECT * FROM members WHERE is_active = $1 AND name LIKE $2 LIMIT $3 OFFSET $4'
      );
    });

    it('preserves ? inside single-quoted string literals and escaped quotes', () => {
      const sql = "SELECT 'what??' AS q, 'it''s?' AS e, id FROM users WHERE email = ? AND bio != '?'";
      expect(convertPlaceholdersToPostgres(sql)).toBe(
        "SELECT 'what??' AS q, 'it''s?' AS e, id FROM users WHERE email = $1 AND bio != '?'"
      );
    });

    it('preserves ? inside SQL line comments and block comments', () => {
      const sql = [
        '-- ignore ? here',
        'SELECT * FROM expenses /* ignore ? also here */ WHERE category = ?',
        '-- trailing ? without newline',
      ].join('\n');

      expect(convertPlaceholdersToPostgres(sql)).toBe(
        [
          '-- ignore ? here',
          'SELECT * FROM expenses /* ignore ? also here */ WHERE category = $1',
          '-- trailing ? without newline',
        ].join('\n')
      );
    });
  });

  describe('normalizeSqlParams', () => {
    it('normalizes booleans to 1/0, undefined to null, and leaves other values unchanged', () => {
      expect(normalizeSqlParams([true, false, undefined, null, 'hello', 42, 0])).toEqual([
        1,
        0,
        null,
        null,
        'hello',
        42,
        0,
      ]);
      expect(normalizeSqlParams()).toEqual([]);
    });
  });

  describe('coercePostgresRow', () => {
    it('coerces string numbers when field Postgres OID is numeric', () => {
      const row = {
        total_big: '1700000000123',
        price_float: '99.5',
        neg_int: '-15',
        name: 'Alice',
        empty_str: '',
      };
      const fields = [
        { name: 'total_big', dataTypeID: 20 },
        { name: 'price_float', dataTypeID: 1700 },
        { name: 'neg_int', dataTypeID: 23 },
        { name: 'name', dataTypeID: 25 },
        { name: 'empty_str', dataTypeID: 20 },
      ];

      expect(coercePostgresRow(row, fields)).toEqual({
        total_big: 1700000000123,
        price_float: 99.5,
        neg_int: -15,
        name: 'Alice',
        empty_str: '',
      });
    });

    it('coerces known NUMERIC_COLUMNS even without fields metadata', () => {
      const row = {
        count: '12',
        amount: '1500.75',
        end_date: '1795945282384',
        is_active: '1',
        notes: 'not a number 123',
        member_id: '00123',
      };

      expect(coercePostgresRow(row)).toEqual({
        count: 12,
        amount: 1500.75,
        end_date: 1795945282384,
        is_active: 1,
        notes: 'not a number 123',
        member_id: '00123',
      });
    });

    it('keeps integer strings exceeding Number.MAX_SAFE_INTEGER as strings', () => {
      const huge = '9007199254740993123';
      expect(coercePostgresRow({ count: huge })).toEqual({ count: huge });
    });
  });
});
