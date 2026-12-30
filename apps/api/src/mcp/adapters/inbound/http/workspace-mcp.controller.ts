import { Controller, Inject, Post, Req, Res } from '@nestjs/common';
import { createMcpHandler } from '@modelcontextprotocol/server';
import type { ServerResponse } from 'node:http';
import { RequirePermission } from '../../../../auth/adapters/inbound/http/permission.decorators.js';
import type { GuardedRequest } from '../../../../auth/adapters/inbound/http/session.guard.js';
import { APP_CONFIG, type AppConfig } from '../../../../config/config.js';
import { JsonLogger } from '../../../../platform/logging/logger.js';
import { createWorkspaceServer } from './workspace-server.js';
import { type IncomingRequest, sendWebResponse, toWebRequest } from './web-exchange.js';

/** The JSON body Express parsed, which the MCP handler takes instead of reading the stream again. */
type McpHttpRequest = IncomingRequest & GuardedRequest & { body?: unknown };

/** The workspace MCP endpoint over stateless Streamable HTTP: one fresh server per request, acting for the guard's connection. */
@Controller()
export class WorkspaceMcpController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly logger: JsonLogger,
  ) {}

  /** Serves one MCP message; the guard has already checked the token and set the connection. */
  @Post('mcp/workspace')
  @RequirePermission('kanban:read')
  async serve(@Req() request: McpHttpRequest, @Res() reply: ServerResponse): Promise<void> {
    const connection = request.appConnection!;
    const handler = createMcpHandler(() => createWorkspaceServer(connection), {
      // The API's function URL buffers its answers, so a stream would only arrive at the end anyway. This applies to
      // 2026-era requests; the 2025-era stateless path answers as a one-event SSE stream that ends with the result.
      responseMode: 'json',
      onerror: (error) => this.logger.warn('mcp_request_error', { name: error.name }),
    });
    try {
      const response = await handler.fetch(toWebRequest(request, this.config.siteOrigin), { parsedBody: request.body });
      await sendWebResponse(response, reply);
    } catch (error) {
      // Once the headers are out the error filter can no longer answer, so a client that left is only logged.
      if (!reply.headersSent) throw error;
      this.logger.warn('mcp_response_aborted', { name: error instanceof Error ? error.name : 'unknown' });
    } finally {
      await handler.close();
    }
  }
}
