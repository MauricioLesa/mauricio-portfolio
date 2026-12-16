import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import type { AppConfig } from './config/config.js';
import { applyApiResponseHeaders } from './platform/http/api-response-headers.middleware.js';
import { ErrorFilter } from './platform/http/error.filter.js';
import { JsonLogger } from './platform/logging/logger.js';
import { createRequestLogger } from './platform/logging/request-logger.middleware.js';

/** Largest JSON body the API accepts; larger requests get 413. */
export const JSON_BODY_LIMIT = '100kb';

/** Builds the Nest app with the settings shared by the server and the tests. No CORS is enabled. */
export async function createApp(config: AppConfig, logger = new JsonLogger(config.logLevel)): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), { bodyParser: false, logger });
  app.disable('x-powered-by');
  // Before the routes and the body parser, so 404, 413 and parse errors get the headers and a log line.
  app.use(applyApiResponseHeaders);
  app.use(createRequestLogger(logger));
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
  app.useGlobalFilters(new ErrorFilter(logger));
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  return app;
}
