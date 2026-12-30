import type { IncomingMessage, ServerResponse } from 'node:http';
import Provider, { type Adapter, type Configuration, errors } from 'oidc-provider';
import type { OAuthServerSettings } from '../../../../config/config.js';
import type { JsonLogger } from '../../../../platform/logging/logger.js';
import { CONNECTION_ABSOLUTE_LIFETIME_MS, CONNECTION_IDLE_TIMEOUT_MS } from '../../../domain/connection.js';
import { AGENT_PERMISSIONS } from '../../../domain/permissions.js';

/** Where the OAuth server is mounted; with the site's origin in front, also its issuer. */
export const OAUTH_SERVER_PATH = '/api/auth/oauth';
/** The one resource tokens are issued for: the MCP endpoint. */
export const MCP_RESOURCE_PATH = '/api/mcp/workspace';
/** Where the API answers an approval; the signed interaction cookie is scoped here so only this browser can answer. */
export const CONNECT_PATH = '/api/auth/connect';
/** The only client ID metadata document the server fetches: Claude Code's. */
export const CLAUDE_CODE_CLIENT_ID = 'https://claude.ai/oauth/claude-code-client-metadata';
/** The pre-registered public client for Codex. */
export const CODEX_CLIENT_ID = 'codex';
/** The pre-registered public client for Claude's custom connector; the admin types this ID in the connector dialog. */
export const CLAUDE_CLIENT_ID = 'claude';
/** Where Claude's web, desktop and mobile apps receive the authorization code. */
export const CLAUDE_REDIRECT_URI = 'https://claude.ai/api/mcp/auth_callback';

const MINUTE_SECONDS = 60;
const ACCESS_TOKEN_SECONDS = 60 * MINUTE_SECONDS;
const IDLE_SECONDS = CONNECTION_IDLE_TIMEOUT_MS / 1000;
const ABSOLUTE_SECONDS = CONNECTION_ABSOLUTE_LIFETIME_MS / 1000;

/** What the OAuth server needs: the site, its keys, its storage and the logger; tests also replace fetch. */
export interface OAuthServerOptions {
  readonly siteOrigin: string;
  readonly settings: OAuthServerSettings;
  readonly adapter: (kind: string) => Adapter;
  readonly logger: JsonLogger;
  readonly fetch?: Configuration['fetch'];
}

/** A refresh token's lifetime: the idle timeout, but never past the absolute lifetime counted from approval. */
export function refreshTokenSeconds(issuedAtSeconds: number, nowSeconds: number): number {
  return Math.max(1, Math.min(IDLE_SECONDS, issuedAtSeconds + ABSOLUTE_SECONDS - nowSeconds));
}

/** The oidc-provider instance and the request handler that serves it with its URLs pinned to the site's origin. */
export function createOAuthServer(options: OAuthServerOptions) {
  const { siteOrigin, settings, logger } = options;
  const resource = `${siteOrigin}${MCP_RESOURCE_PATH}`;
  const provider = new Provider(`${siteOrigin}${OAUTH_SERVER_PATH}`, {
    adapter: options.adapter,
    jwks: settings.jwks as Configuration['jwks'],
    // The interaction cookie would otherwise be scoped to the page's path, which the approval routes never receive.
    cookies: { keys: [...settings.cookieKeys], short: { path: CONNECT_PATH } },
    clients: [
      {
        client_id: CODEX_CLIENT_ID,
        client_name: 'Codex',
        application_type: 'native',
        redirect_uris: ['http://127.0.0.1/callback'],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      },
      {
        client_id: CLAUDE_CLIENT_ID,
        client_name: 'Claude',
        redirect_uris: [CLAUDE_REDIRECT_URI],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      },
    ],
    clientDefaults: {
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      // The algorithm of the P-256 keys the settings allow.
      id_token_signed_response_alg: 'ES256',
    },
    responseTypes: ['code'],
    pkce: { required: () => true },
    scopes: [],
    features: {
      devInteractions: { enabled: false },
      userinfo: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      revocation: { enabled: true },
      // On by default, but the API checks no proof of possession, so a bound token would be accepted as a plain bearer.
      dPoP: { enabled: false },
      clientIdMetadataDocument: {
        enabled: true,
        ack: 'draft-03',
        // Checked before any document is fetched.
        allowFetch: async (_ctx, clientId) => clientId === CLAUDE_CODE_CLIENT_ID,
        allowClient: async (_ctx, client) => client.clientId === CLAUDE_CODE_CLIENT_ID,
      },
      resourceIndicators: {
        enabled: true,
        // An authorization request must name the resource; token requests fall back to the granted one.
        defaultResource: async (ctx, _client, oneOf) => {
          if (oneOf) return oneOf;
          if (ctx.oidc.route !== 'token') throw new errors.InvalidTarget('resource indicator is required');
          return undefined;
        },
        useGrantedResource: async () => true,
        getResourceServerInfo: async (_ctx, indicator) => {
          if (indicator !== resource) throw new errors.InvalidTarget();
          return { scope: AGENT_PERMISSIONS.join(' '), audience: resource, accessTokenFormat: 'opaque', accessTokenTTL: ACCESS_TOKEN_SECONDS };
        },
      },
    },
    ttl: {
      AuthorizationCode: MINUTE_SECONDS,
      AccessToken: ACCESS_TOKEN_SECONDS,
      Interaction: 10 * MINUTE_SECONDS,
      Session: 10 * MINUTE_SECONDS,
      Grant: ABSOLUTE_SECONDS,
      RefreshToken: (_ctx, token) => refreshTokenSeconds(token.iiat ?? token.iat, Math.floor(Date.now() / 1000)),
    },
    rotateRefreshToken: true,
    issueRefreshToken: async (_ctx, client) => client.grantTypeAllowed('refresh_token'),
    expiresWithSession: async () => false,
    interactions: { url: async (_ctx, interaction) => `${siteOrigin}/admin/connect/${interaction.uid}` },
    findAccount: async (_ctx, sub) => ({ accountId: sub, claims: async () => ({ sub }) }),
    // Only the grant the approval just produced: a grant the session remembers would let a web client such as
    // Claude skip the approval page on its next sign-in, which only native clients are always shown by default.
    loadExistingGrant: async (ctx) => {
      const grantId = ctx.oidc.result?.consent?.grantId;
      return grantId ? ctx.oidc.provider.Grant.find(grantId) : undefined;
    },
    renderError: async (ctx, out) => {
      ctx.type = 'json';
      ctx.body = { error: out.error, error_description: out.error_description };
    },
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  // Koa then builds every URL from X-Forwarded-Host and X-Forwarded-Proto, which the handler sets itself.
  provider.proxy = true;
  provider.on('server_error', (_ctx, error: Error) => logger.error('oauth_server_error', { name: error.name }));
  // Koa prints the stack of an error that escapes the library unless something listens; the types omit Koa's event.
  (provider as unknown as NodeJS.EventEmitter).on('error', (error: Error) => logger.error('oauth_server_error', { name: error.name }));

  const site = new URL(siteOrigin);
  const handle = provider.callback();
  /** Replaces whatever Host and forwarding headers arrived, so no client can change the server's URLs. */
  const handler = (request: IncomingMessage, response: ServerResponse): void => {
    request.headers.host = site.host;
    request.headers['x-forwarded-host'] = site.host;
    request.headers['x-forwarded-proto'] = site.protocol.slice(0, -1);
    void handle(request, response);
  };
  return { provider, handler };
}
