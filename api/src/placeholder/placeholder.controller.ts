import { Body, Controller, Get, Headers, HttpCode, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import { hasBearerToken } from '../http/bearer.js';
import { ZodBodyPipe } from '../http/zod-body.pipe.js';

/** Body of the echo route: one short text field and nothing else. */
export const echoBodySchema = z.strictObject({ text: z.string().max(1000) });

/**
 * Fixed responses used to prove the deploy path. `bearerReceived` shows whether an `Authorization`
 * header reached the API through CloudFront (open question H); it goes away with these routes.
 */
@Controller()
export class PlaceholderController {
  @Get('v1/placeholder')
  read(@Headers('authorization') authorization?: string): { message: 'placeholder'; bearerReceived: boolean } {
    return { message: 'placeholder', bearerReceived: hasBearerToken(authorization) };
  }

  @Post('v1/placeholder/echo')
  @HttpCode(200)
  echo(
    @Body(new ZodBodyPipe(echoBodySchema)) _body: z.infer<typeof echoBodySchema>,
    @Req() request: RawBodyRequest<IncomingMessage>,
    @Headers('authorization') authorization?: string,
  ): { bytes: number; bearerReceived: boolean } {
    return { bytes: request.rawBody?.length ?? 0, bearerReceived: hasBearerToken(authorization) };
  }

  @Post('mcp/placeholder')
  @HttpCode(200)
  mcp(): { message: 'placeholder' } {
    return { message: 'placeholder' };
  }
}
