import type { Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { createCleanUpTrigger } from './auth/adapters/inbound/http/clean-up-trigger.middleware.js';
import { createOAuthDiscovery } from './auth/adapters/inbound/http/oauth-discovery.js';
import { createOAuthServer, MCP_RESOURCE_PATH, OAUTH_SERVER_PATH } from './auth/adapters/inbound/http/oauth-server.js';
import { awsAuthPorts } from './auth/adapters/outbound/aws-auth-ports.js';
import { OidcAppTokens } from './auth/adapters/outbound/oidc-app-tokens.js';
import { OidcApprovalRequests } from './auth/adapters/outbound/oidc-approval-requests.js';
import { CleanUpSessions } from './auth/application/clean-up-sessions.js';
import { type AuthPorts, notConfiguredAuthPorts } from './auth/auth.module.js';
import type { AppConfig } from './config/config.js';
import { applyApiResponseHeaders } from './platform/http/api-response-headers.middleware.js';
import { ErrorFilter } from './platform/http/error.filter.js';
import { createOriginSecretCheck } from './platform/http/origin-secret.middleware.js';
import { JsonLogger } from './platform/logging/logger.js';
import { createRequestLogger } from './platform/logging/request-logger.middleware.js';

/** Largest JSON body the API accepts; larger requests get 413. */
export const JSON_BODY_LIMIT = '100kb';

/** The AWS adapters when their settings are present, otherwise the fail-closed stand-ins. */
function defaultAuthPorts(config: AppConfig, logger: JsonLogger): AuthPorts {
  return config.awsAuth ? awsAuthPorts(config.awsAuth, logger) : notConfiguredAuthPorts();
}

/** What the server or a test may replace: the logger and the auth adapters; a test may also add a controller of its own. */
export interface AppOverrides {
  logger?: JsonLogger;
  authPorts?: AuthPorts;
  controllers?: Type[];
}

/** Builds the Nest app with the settings shared by the server and the tests. No CORS is enabled. */
export async function createApp(config: AppConfig, overrides: AppOverrides = {}): Promise<NestExpressApplication> {
  const logger = overrides.logger ?? new JsonLogger(config.logLevel);
  const authPorts = overrides.authPorts ?? defaultAuthPorts(config, logger);
  const { siteOrigin, oauthServer: settings } = config;
  // Off unless its keys and its storage are both there; its routes then fall through to the 404.
  const oauth = settings && authPorts.oauthRecords ? createOAuthServer({ siteOrigin, settings, adapter: authPorts.oauthRecords, logger }) : undefined;
  const oauthPorts = oauth
    ? { approvalRequests: new OidcApprovalRequests(oauth.provider, `${siteOrigin}${MCP_RESOURCE_PATH}`), appTokens: new OidcAppTokens(oauth.provider) }
    : {};
  const module = AppModule.forRoot(config, logger, { ...authPorts, ...oauthPorts }, overrides.controllers);
  // rawBody keeps each JSON body's bytes (at most 100 KB) for the placeholder echo's byte count (T068).
  const app = await NestFactory.create<NestExpressApplication>(module, { bodyParser: false, rawBody: true, logger });
  app.disable('x-powered-by');
  // Before the routes and the body parser, so 404, 413 and parse errors get the headers and a log line.
  app.use(applyApiResponseHeaders);
  app.use(createRequestLogger(logger));
  // Ahead of the body parser and every route: a request that did not come through CloudFront stops here.
  app.use(createOriginSecretCheck(config.originSecrets));
  // Only requests that came through CloudFront start the hourly history cleanup.
  app.use(createCleanUpTrigger(app.get(CleanUpSessions), logger));
  if (oauth) {
    app.use(OAUTH_SERVER_PATH, oauth.handler);
    app.use(createOAuthDiscovery(siteOrigin, oauth.handler));
  }
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
  app.useGlobalFilters(new ErrorFilter(logger));
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  return app;
}
