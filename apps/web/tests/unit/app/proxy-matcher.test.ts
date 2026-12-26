import { describe, expect, it } from 'vitest';
import { config } from '../../../src/proxy';
import { ADMIN_NONCE_PATHS } from '../../../src/shared/security-headers';

// The proxy's matcher must be a literal (Next.js reads it at build time), so it repeats
// ADMIN_NONCE_PATHS by hand. An admin page it misses would go out with the public policy.
describe('proxy matcher', () => {
  it('runs the proxy on every admin page that gets the nonce policy', () => {
    expect(config.matcher).toEqual(expect.arrayContaining([...ADMIN_NONCE_PATHS, '/admin/connect/:id']));
  });
});
