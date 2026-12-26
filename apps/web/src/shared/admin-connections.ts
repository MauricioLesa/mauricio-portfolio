import { z } from './zod';

// The API's app-approval and connection routes as the admin pages use them.

export const CONNECT_API_PATH = '/api/auth/connect';
export const CONNECTIONS_URL = '/api/v1/connections';

/** The permissions an app can be granted, in the order the pages list them. */
export const APP_PERMISSIONS = ['kanban:read', 'kanban:write'] as const;
export type AppPermission = (typeof APP_PERMISSIONS)[number];

/** What each permission lets the app do, in plain words. */
export const PERMISSION_LABELS: Record<AppPermission, string> = {
  'kanban:read': 'See your Kanban board',
  'kanban:write': 'Change your Kanban board: add, edit and move cards',
};

/** `GET /api/auth/connect/:id`: the app asking, where it receives access, and what it may be granted. */
export const approvalDetails = z.object({
  clientName: z.string(),
  redirectHost: z.string(),
  loopback: z.boolean(),
  permissions: z.array(z.enum(APP_PERMISSIONS)),
});

export type ApprovalDetails = z.infer<typeof approvalDetails>;

/** `POST /api/auth/connect/:id/approve` and `/refuse`: where the browser goes next. */
export const answerResponse = z.object({ redirectTo: z.string() });

/** One connected app, as `GET /api/v1/connections` lists it. */
export const connectionView = z.object({
  id: z.string(),
  clientName: z.string(),
  permissions: z.array(z.string()),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  state: z.enum(['active', 'revoked', 'idle_expired', 'absolute_expired']),
});

export type ConnectionView = z.infer<typeof connectionView>;

export const connectionsResponse = z.object({ connections: z.array(connectionView) });

/** How each connection state reads in the list. */
export const STATE_LABELS: Record<ConnectionView['state'], string> = {
  active: 'Active',
  revoked: 'Revoked',
  idle_expired: 'Ended (unused)',
  absolute_expired: 'Ended',
};

/** The approval routes of one request. */
export function connectUrl(id: string, action?: 'approve' | 'refuse'): string {
  return `${CONNECT_API_PATH}/${encodeURIComponent(id)}${action ? `/${action}` : ''}`;
}

/** The revoke route of one connection. */
export function revokeUrl(id: string): string {
  return `${CONNECTIONS_URL}/${encodeURIComponent(id)}/revoke`;
}

/** The address to navigate to, only when it is on the site's own origin; anything else is undefined. */
export function sameOriginUrl(redirectTo: string, siteOrigin: string): string | undefined {
  try {
    const url = new URL(redirectTo, siteOrigin);
    return url.origin === siteOrigin ? url.href : undefined;
  } catch {
    return undefined;
  }
}
