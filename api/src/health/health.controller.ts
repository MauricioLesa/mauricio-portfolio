import { Controller, Get, Inject } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config.js';

const COMMIT_LENGTH = 7;

/** Public liveness check; shows only the status and the short commit. */
@Controller('health')
export class HealthController {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  @Get()
  getHealth(): { status: 'ok'; commit: string } {
    return { status: 'ok', commit: this.config.commit.slice(0, COMMIT_LENGTH) };
  }
}
