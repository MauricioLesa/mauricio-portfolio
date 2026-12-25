import { describe, expect, it } from 'vitest';
import { isAdminNoncePath } from '../../../src/shared/security-headers';

describe('isAdminNoncePath', () => {
  it('names the admin pages and one approval page per request id', () => {
    for (const path of ['/admin', '/admin/signed-out', '/admin/connect/uid-1']) expect(isAdminNoncePath(path), path).toBe(true);
  });

  it('leaves out other paths, the bare approval path and deeper ones', () => {
    for (const path of ['/', '/admin/other', '/admin/connect', '/admin/connect/', '/admin/connect/a/b']) expect(isAdminNoncePath(path), path).toBe(false);
  });
});
