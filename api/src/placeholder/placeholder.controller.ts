import { Controller, Get, HttpCode, Post } from '@nestjs/common';

/** Mock routes with fixed responses, used only to prove the deploy path. */
@Controller()
export class PlaceholderController {
  @Get('v1/placeholder')
  read(): { message: 'placeholder' } {
    return { message: 'placeholder' };
  }

  @Post('mcp/placeholder')
  @HttpCode(200)
  mcp(): { message: 'placeholder' } {
    return { message: 'placeholder' };
  }
}
