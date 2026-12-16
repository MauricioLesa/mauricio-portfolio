import { Controller, Get } from '@nestjs/common';

const COMMIT_LENGTH = 7;

/** Public liveness check; shows only the status and the short commit. */
@Controller('health')
export class HealthController {
  @Get()
  getHealth(): { status: 'ok'; commit: string } {
    return { status: 'ok', commit: (process.env.COMMIT || 'unknown').slice(0, COMMIT_LENGTH) };
  }
}
