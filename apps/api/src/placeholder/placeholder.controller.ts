import { Body, Controller, Get, Headers, HttpCode, Post, type RawBodyRequest, Req } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import { RequirePermission } from '../auth/adapters/inbound/http/permission.decorators.js';
import { hasBearerScheme } from '../auth/adapters/inbound/http/session.guard.js';
import { ZodBodyPipe } from '../platform/http/zod-body.pipe.js';

/** Longest `text` the echo route accepts (the contract's limit). */
export const MAX_ECHO_TEXT_LENGTH = 1000;

const ECHO_BODY = z.strictObject({ text: z.string().max(MAX_ECHO_TEXT_LENGTH) });

/**
 * Mock routes with fixed responses, used to prove the deploy path and the guard. The MCP one needs a permission no app can hold, so an app token gets 403.
 * `bearerReceived` says whether a Bearer scheme arrived, never its value; with stage 2's credential rule a bearer on
 * `/api/v1/*` is refused before these handlers run (see T068 in tasks.md).
 */
@Controller()
export class PlaceholderController {
  @Get('v1/placeholder')
  @RequirePermission('placeholder:read')
  read(@Headers('authorization') authorization?: string): { message: 'placeholder'; bearerReceived: boolean } {
    return { message: 'placeholder', bearerReceived: hasBearerScheme(authorization) };
  }

  /** Answers the byte count of the body as received, so a deployed check can tell whether CloudFront passed it unchanged. */
  @Post('v1/placeholder/echo')
  @RequirePermission('placeholder:write')
  @HttpCode(200)
  echo(
    // Bound only so ZodBodyPipe refuses a bad body; the answer counts the raw bytes.
    @Body(new ZodBodyPipe(ECHO_BODY)) _validatedBody: z.infer<typeof ECHO_BODY>,
    @Req() request: RawBodyRequest<IncomingMessage>,
    @Headers('authorization') authorization?: string,
  ): { bytes: number; bearerReceived: boolean } {
    return { bytes: request.rawBody?.length ?? 0, bearerReceived: hasBearerScheme(authorization) };
  }

  @Post('mcp/placeholder')
  @RequirePermission('placeholder:write')
  @HttpCode(200)
  mcp(): { message: 'placeholder' } {
    return { message: 'placeholder' };
  }
}
