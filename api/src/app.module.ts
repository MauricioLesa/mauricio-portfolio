import { type DynamicModule, Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from './config/config.js';
import { HealthController } from './health/health.controller.js';
import { PlaceholderController } from './placeholder/placeholder.controller.js';
import { SharedModule } from './shared/shared.module.js';

/** Root module; `forRoot` makes the settings available to every module. */
@Module({})
export class AppModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [SharedModule],
      controllers: [HealthController, PlaceholderController],
      providers: [{ provide: APP_CONFIG, useValue: config }],
      exports: [APP_CONFIG],
    };
  }
}
