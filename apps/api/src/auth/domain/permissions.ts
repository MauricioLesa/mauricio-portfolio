/** Roles a signed-in user can hold; only `admin` exists. */
export const ROLES = ['admin'] as const;
export type Role = (typeof ROLES)[number];

/** Permissions a route can require. */
export const PERMISSIONS = ['placeholder:read', 'placeholder:write', 'kanban:read', 'kanban:write', 'connections:manage'] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** The Cognito group that grants the admin role; infra/lib/auth-stack.ts creates it. */
export const ADMIN_GROUP = 'admin';

const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  admin: ['placeholder:read', 'placeholder:write', 'kanban:read', 'kanban:write', 'connections:manage'],
};

/** True when the role holds the permission; anything not listed is denied. */
export function can(role: Role, permission: Permission): boolean {
  return Object.hasOwn(ROLE_PERMISSIONS, role) && ROLE_PERMISSIONS[role].includes(permission);
}

/** The role granted by a token's Cognito groups, or undefined when none applies. */
export function roleFromGroups(groups: readonly string[]): Role | undefined {
  return groups.includes(ADMIN_GROUP) ? 'admin' : undefined;
}

/** The only permissions an approved agent connection may hold. */
export const AGENT_PERMISSIONS: readonly Permission[] = ['kanban:read', 'kanban:write'];

/** The requested permissions an agent may be granted: unknown and duplicate ones dropped, write bringing read with it. */
export function grantablePermissions(requested: readonly string[]): Permission[] {
  const granted = new Set(AGENT_PERMISSIONS.filter((permission) => requested.includes(permission)));
  if (granted.has('kanban:write')) granted.add('kanban:read');
  return AGENT_PERMISSIONS.filter((permission) => granted.has(permission));
}

/** What an approval grants: what the app may be granted, with read always and anything more only if the admin chose it. */
export function approvedPermissions(requested: readonly string[], chosen: readonly Permission[]): Permission[] {
  return grantablePermissions(requested).filter((permission) => permission === 'kanban:read' || chosen.includes(permission));
}
