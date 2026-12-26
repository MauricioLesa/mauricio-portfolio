import { describe, expect, it } from 'vitest';
import { AGENT_PERMISSIONS, PERMISSIONS, approvedPermissions, can, grantablePermissions, roleFromGroups, type Permission, type Role } from '../../../src/auth/domain/permissions.js';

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

  it('never lets an agent manage connections', () => {
    expect(AGENT_PERMISSIONS).not.toContain('connections:manage');
    expect(grantablePermissions(['connections:manage'])).toStrictEqual([]);
  });
});

describe('approvedPermissions', () => {
  it('grants write only when the app asked for it and the admin chose it', () => {
    expect(approvedPermissions(['kanban:read', 'kanban:write'], ['kanban:read', 'kanban:write'])).toStrictEqual(['kanban:read', 'kanban:write']);
    expect(approvedPermissions(['kanban:read', 'kanban:write'], ['kanban:read'])).toStrictEqual(['kanban:read']);
    expect(approvedPermissions(['kanban:read'], ['kanban:read', 'kanban:write'])).toStrictEqual(['kanban:read']);
  });

  it('always includes read once anything is grantable, and nothing otherwise', () => {
    expect(approvedPermissions(['kanban:write'], [])).toStrictEqual(['kanban:read']);
    expect(approvedPermissions(['openid', 'placeholder:write'], ['kanban:read', 'kanban:write', 'placeholder:write'])).toStrictEqual([]);
  });
});
