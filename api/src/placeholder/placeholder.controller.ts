import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { RequirePermission } from '../auth/adapters/inbound/http/permission.decorators.js';

/** Mock routes with fixed responses, used to prove the deploy path and the guard. The MCP one refuses every bearer until tokens exist. */
@Controller()
export class PlaceholderController {
  @Get('v1/placeholder')
  @RequirePermission('placeholder:read')
  read(): { message: 'placeholder' } {
    return { message: 'placeholder' };
  }

  @Post('mcp/placeholder')
  @RequirePermission('placeholder:write')
  @HttpCode(200)
  mcp(): { message: 'placeholder' } {
    return { message: 'placeholder' };
  }
}
