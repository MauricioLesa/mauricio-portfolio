import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { applyApiResponseHeaders } from './http/api-response-headers.js';

/** Largest JSON body the API accepts; larger requests get 413. */
export const JSON_BODY_LIMIT = '100kb';

/** Builds the Nest app with the settings shared by the server and the tests. */
export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    rawBody: true,
    logger: ['error', 'warn'],
  });
  app.disable('x-powered-by');
  // Registered before the routes and the body parser, so errors such as 404 and 413 get the headers too.
  app.use(applyApiResponseHeaders);
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
  app.setGlobalPrefix('api');
  return app;
}
