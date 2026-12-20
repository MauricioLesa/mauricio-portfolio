import { SetMetadata } from '@nestjs/common';
import type { Permission } from '../../../domain/permissions.js';

/** Metadata key holding a route's access declaration. */
export const ROUTE_ACCESS = 'auth:route-access';

/** What a route declared: public, any active session, or a permission. Routes without one are denied. */
export type RouteAccess = { kind: 'public' } | { kind: 'any_session' } | { kind: 'permission'; permission: Permission };

/** Marks a route as reachable without a credential. */
export const Public = () => SetMetadata(ROUTE_ACCESS, { kind: 'public' } satisfies RouteAccess);

/** Requires an active session and nothing else; only for `GET /api/auth/session` and `POST /api/auth/logout`. */
export const RequireSession = () => SetMetadata(ROUTE_ACCESS, { kind: 'any_session' } satisfies RouteAccess);

/** Requires an active session whose role holds the permission. */
export const RequirePermission = (permission: Permission) =>
  SetMetadata(ROUTE_ACCESS, { kind: 'permission', permission } satisfies RouteAccess);
