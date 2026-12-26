import { Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { parseUuid } from '../../../../shared/domain/ids.js';
import { type ConnectionView, ManageConnections } from '../../../application/manage-connections.js';
import { clientLocationFromHeaders } from './client-location-headers.js';
import { RequirePermission } from './permission.decorators.js';
import { type GuardedRequest, header } from './session.guard.js';

/** `/api/v1/connections`: the apps the admin connected, and revoking one. */
@Controller('v1/connections')
@RequirePermission('connections:manage')
export class ConnectionsController {
  constructor(@Inject(ManageConnections) private readonly manage: ManageConnections) {}

  @Get()
  async list(): Promise<{ connections: ConnectionView[] }> {
    return { connections: await this.manage.list() };
  }

  @Post(':id/revoke')
  @HttpCode(204)
  async revoke(@Param('id') id: string, @Req() request: GuardedRequest): Promise<void> {
    const connectionId = parseUuid(id);
    const location = clientLocationFromHeaders((name) => header(request, name));
    const result = connectionId === undefined ? 'not_found' : await this.manage.revoke({ id: connectionId, session: request.authSession!, location });
    if (result === 'not_found') throw new NotFoundException();
  }
}
