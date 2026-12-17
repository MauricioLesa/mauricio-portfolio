/** What credential a request carries. */
export type CredentialKind = 'session_cookie' | 'bearer' | 'both' | 'none';

/** Protected routes are either for the browser (cookie) or for MCP clients (bearer token). */
export type RouteGroup = 'browser' | 'mcp';

/** Result of matching a request's credential to its route group. */
export type CredentialCheck = 'accepted' | 'missing' | 'wrong_kind';

/** Names the credential a request carries from what it presented. */
export function classifyCredential(presented: { hasSessionCookie: boolean; hasBearer: boolean }): CredentialKind {
  if (presented.hasSessionCookie && presented.hasBearer) return 'both';
  if (presented.hasSessionCookie) return 'session_cookie';
  if (presented.hasBearer) return 'bearer';
  return 'none';
}

/** The group of a protected route: `/api/mcp/*` is MCP, every other protected route is the browser's.
 * Takes the router's matched path, without a query string. */
export function routeGroupFor(path: string): RouteGroup {
  const lowerPath = path.toLowerCase();
  return lowerPath === '/api/mcp' || lowerPath.startsWith('/api/mcp/') ? 'mcp' : 'browser';
}

/** Browser routes take only the session cookie and MCP routes only a bearer; both at once is wrong too (FR-036). */
export function checkCredential(group: RouteGroup, kind: CredentialKind): CredentialCheck {
  if (kind === 'none') return 'missing';
  const expected: CredentialKind = group === 'mcp' ? 'bearer' : 'session_cookie';
  return kind === expected ? 'accepted' : 'wrong_kind';
}
