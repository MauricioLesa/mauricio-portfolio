import 'reflect-metadata';
import { ConfigError, loadConfig } from './config/config.js';
import { createApp } from './create-app.js';

/** Reads the settings, then starts the HTTP server used locally and behind the Lambda Web Adapter. */
async function bootstrap(): Promise<void> {
  const config = loadConfig(process.env);
  const app = await createApp(config);
  await app.listen(config.port);
}

try {
  await bootstrap();
} catch (error) {
  // A ConfigError names the settings only, so its message is safe to print.
  console.error(error instanceof ConfigError ? error.message : error);
  process.exit(1);
}
