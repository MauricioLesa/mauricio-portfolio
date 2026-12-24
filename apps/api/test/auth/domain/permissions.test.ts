import { describe, expect, it } from 'vitest';
import { PERMISSIONS, can, grantablePermissions, roleFromGroups, type Permission, type Role } from '../../../src/auth/domain/permissions.js';

describe('can', () => {
  it.each(PERMISSIONS)('lets admin %s', (permission) => {
    expect(can('admin', permission)).toBe(true);
  });

  it('denies a permission no role lists, and an unknown role', () => {
    expect(can('admin', 'kanban:delete' as Permission)).toBe(false);
    expect(can('viewer' as Role, 'placeholder:read')).toBe(false);
    expect(can('constructor' as Role, 'placeholder:read')).toBe(false);
  });
});

describe('roleFromGroups', () => {
  it('grants admin only to the exact admin group', () => {
    expect(roleFromGroups(['users', 'admin'])).toBe('admin');
    expect(roleFromGroups(['Admin', 'admins', ' admin'])).toBeUndefined();
    expect(roleFromGroups([])).toBeUndefined();
  });
});

describe('grantablePermissions', () => {
  it('drops unknown, duplicate and non-agent permissions', () => {
    expect(grantablePermissions(['kanban:read', 'kanban:read', 'placeholder:write', 'tokens:manage', 'jobs:salary:read'])).toStrictEqual(['kanban:read']);
    expect(grantablePermissions([])).toStrictEqual([]);
  });

  it('always grants read with write', () => {
    expect(grantablePermissions(['kanban:write'])).toStrictEqual(['kanban:read', 'kanban:write']);
  });
});
