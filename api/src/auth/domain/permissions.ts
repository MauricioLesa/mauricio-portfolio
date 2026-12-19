/** Roles a signed-in user can hold; only `admin` exists. */
export const ROLES = ['admin'] as const;
export type Role = (typeof ROLES)[number];

/** Permissions a route can require. */
export const PERMISSIONS = ['placeholder:read', 'placeholder:write'] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** The Cognito group that grants the admin role; infra/lib/auth-stack.ts creates it. */
export const ADMIN_GROUP = 'admin';

const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  admin: ['placeholder:read', 'placeholder:write'],
};

/** True when the role holds the permission; anything not listed is denied. */
export function can(role: Role, permission: Permission): boolean {
  return Object.hasOwn(ROLE_PERMISSIONS, role) && ROLE_PERMISSIONS[role].includes(permission);
}

/** The role granted by a token's Cognito groups, or undefined when none applies. */
export function roleFromGroups(groups: readonly string[]): Role | undefined {
  return groups.includes(ADMIN_GROUP) ? 'admin' : undefined;
}
