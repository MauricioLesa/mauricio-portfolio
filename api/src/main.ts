import 'reflect-metadata';
import { createApp } from './create-app.js';

const DEFAULT_PORT = 4000;

/** Starts the HTTP server used locally and behind the Lambda Web Adapter. */
async function bootstrap(): Promise<void> {
  const app = await createApp();
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? DEFAULT_PORT));
}

await bootstrap();
