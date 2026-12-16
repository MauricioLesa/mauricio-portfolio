import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';
import { PlaceholderController } from './placeholder/placeholder.controller.js';

/** Root module: stage 1 has only the health check and the placeholder routes. */
@Module({ controllers: [HealthController, PlaceholderController] })
export class AppModule {}
