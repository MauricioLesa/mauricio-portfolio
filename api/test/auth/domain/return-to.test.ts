import { describe, expect, it } from 'vitest';
import { DEFAULT_RETURN_TO, safeReturnTo } from '../../../src/auth/domain/return-to.js';

describe('safeReturnTo', () => {
  it.each(['/admin', '/admin/', '/admin/kanban', '/admin?tab=jobs', '/admin#top'])('keeps %s', (path) => {
    expect(safeReturnTo(path)).toBe(path);
  });

  it.each([
    ['another site', 'https://evil.example/admin'],
    ['a protocol-relative URL', '//evil.example/admin'],
    ['a backslash trick', '/admin\\@evil.example'],
    ['a look-alike prefix', '/administrator'],
    ['a path outside admin', '/api/v1/placeholder'],
    ['a javascript URL', 'javascript:alert(1)'],
    ['a line break', '/admin\r\nSet-Cookie: x=1'],
    ['a tab', '/admin\t'],
    ['an empty value', ''],
    ['a non-string', 42],
    ['an overlong path', `/admin/${'a'.repeat(600)}`],
  ])('replaces %s with /admin', (_case, value) => {
    expect(safeReturnTo(value)).toBe(DEFAULT_RETURN_TO);
  });
});
