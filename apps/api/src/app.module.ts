import { type DynamicModule, Module, type Type } from '@nestjs/common';
import { type AuthPorts, AuthModule } from './auth/auth.module.js';
import { APP_CONFIG, type AppConfig } from './config/config.js';
import { HealthController } from './health/health.controller.js';
import { WorkspaceMcpController } from './mcp/adapters/inbound/http/workspace-mcp.controller.js';
import { PlaceholderController } from './placeholder/placeholder.controller.js';
import { JsonLogger } from './platform/logging/logger.js';
import { SharedModule } from './shared/shared.module.js';

/** Root module; `forRoot` makes the settings and the logger available to every module. */
@Module({})
export class AppModule {
  static forRoot(config: AppConfig, logger: JsonLogger, authPorts: AuthPorts, extraControllers: Type[] = []): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [SharedModule, AuthModule.forRoot(authPorts)],
      controllers: [HealthController, PlaceholderController, WorkspaceMcpController, ...extraControllers],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        { provide: JsonLogger, useValue: logger },
      ],
      exports: [APP_CONFIG, JsonLogger],
    };
  }
}
