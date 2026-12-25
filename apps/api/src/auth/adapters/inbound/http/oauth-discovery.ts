import type { IncomingMessage, ServerResponse } from 'node:http';
import { AGENT_PERMISSIONS } from '../../../domain/permissions.js';
import { MCP_RESOURCE_PATH, OAUTH_SERVER_PATH } from './oauth-server.js';

/** Where MCP clients look for the resource's metadata, at the site root (RFC 9728). */
export const PROTECTED_RESOURCE_METADATA_PATH = `/.well-known/oauth-protected-resource${MCP_RESOURCE_PATH}`;
/** Where clients look for the metadata of an issuer with a path: RFC 8414, then OpenID's variant. */
export const AUTHORIZATION_SERVER_METADATA_PATHS: readonly string[] = [
  `/.well-known/oauth-authorization-server${OAUTH_SERVER_PATH}`,
  `/.well-known/openid-configuration${OAUTH_SERVER_PATH}`,
];

/** The MCP endpoint's protected resource metadata: which server issues its tokens, and how they are sent. */
export function protectedResourceMetadata(siteOrigin: string) {
  return {
    resource: `${siteOrigin}${MCP_RESOURCE_PATH}`,
    authorization_servers: [`${siteOrigin}${OAUTH_SERVER_PATH}`],
    scopes_supported: [...AGENT_PERMISSIONS],
    bearer_methods_supported: ['header'],
  };
}

/**
 * Express middleware that answers the site-root metadata addresses: the resource's from the settings, the
 * server's from oidc-provider's own discovery route. Every other request goes on.
 */
export function createOAuthDiscovery(siteOrigin: string, oauthHandler: (request: IncomingMessage, response: ServerResponse) => void) {
  const resourceMetadata = JSON.stringify(protectedResourceMetadata(siteOrigin));
  return (request: IncomingMessage, response: ServerResponse, next: () => void): void => {
    const path = (request.url ?? '').split('?')[0];
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      next();
    } else if (path === PROTECTED_RESOURCE_METADATA_PATH) {
      response.statusCode = 200;
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      response.end(resourceMetadata);
    } else if (AUTHORIZATION_SERVER_METADATA_PATHS.includes(path!)) {
      // The library builds its URLs from the mount path it finds in baseUrl, so they stay under the issuer.
      request.url = '/.well-known/openid-configuration';
      (request as IncomingMessage & { baseUrl?: string }).baseUrl = OAUTH_SERVER_PATH;
      oauthHandler(request, response);
    } else {
      next();
    }
  };
}
