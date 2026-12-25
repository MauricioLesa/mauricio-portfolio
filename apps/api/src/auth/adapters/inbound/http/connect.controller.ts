import { Body, ConflictException, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Req, Res, UnprocessableEntityException } from '@nestjs/common';
import { z } from 'zod';
import { ZodBodyPipe } from '../../../../platform/http/zod-body.pipe.js';
import { type AnswerResult, type ApprovalDetails, ConnectionApproval } from '../../../application/connection-approval.js';
import { PERMISSIONS } from '../../../domain/permissions.js';
import { clientLocationFromHeaders } from './client-location-headers.js';
import { RequirePermission } from './permission.decorators.js';
import { type GuardedRequest, header } from './session.guard.js';

/** `POST /api/auth/connect/:id/approve` body: the permissions the admin chose. */
const APPROVE_BODY = z.strictObject({ permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length) });

/** The library's interaction ids are short URL-safe strings; anything else cannot be one. */
const INTERACTION_ID = /^[\w-]{1,64}$/;

/** `/api/auth/connect/*`: the admin approves or refuses an app's sign-in, from the browser that started it. */
@Controller('auth/connect')
@RequirePermission('connections:manage')
export class ConnectController {
  constructor(@Inject(ConnectionApproval) private readonly approval: ConnectionApproval) {}

  @Get(':id')
  async details(@Param('id') id: string, @Req() request: GuardedRequest, @Res({ passthrough: true }) response: unknown): Promise<ApprovalDetails> {
    const details = INTERACTION_ID.test(id) ? await this.approval.details(id, { request, response }) : undefined;
    if (details === undefined) throw new NotFoundException();
    return details;
  }

  @Post(':id/approve')
  @HttpCode(200)
  async approve(
    @Param('id') id: string,
    @Body(new ZodBodyPipe(APPROVE_BODY)) body: z.infer<typeof APPROVE_BODY>,
    @Req() request: GuardedRequest,
    @Res({ passthrough: true }) response: unknown,
  ): Promise<{ redirectTo: string }> {
    return answered(INTERACTION_ID.test(id) ? await this.approval.approve(answer(id, request, response), body.permissions) : undefined);
  }

  @Post(':id/refuse')
  @HttpCode(200)
  async refuse(@Param('id') id: string, @Req() request: GuardedRequest, @Res({ passthrough: true }) response: unknown): Promise<{ redirectTo: string }> {
    return answered(INTERACTION_ID.test(id) ? await this.approval.refuse(answer(id, request, response)) : undefined);
  }
}

/** The answer given by this request's session, from where it came. */
function answer(id: string, request: GuardedRequest, response: unknown) {
  return { id, exchange: { request, response }, session: request.authSession!, location: clientLocationFromHeaders((name) => header(request, name)) };
}

/** The page navigates to `redirectTo`, as it does with logout's `logoutUrl`; a request this browser does not have is 404. */
function answered(result: AnswerResult | undefined): { redirectTo: string } {
  if (result === undefined || (!result.ok && result.reason === 'not_found')) throw new NotFoundException();
  if (!result.ok && result.reason === 'answered') throw new ConflictException({ error: 'already_answered' });
  if (!result.ok) throw new UnprocessableEntityException({ error: 'nothing_grantable' });
  return { redirectTo: result.redirectTo };
}
