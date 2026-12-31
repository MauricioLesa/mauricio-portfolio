import { Controller, Delete, Get, Inject, Post, Req, Res } from '@nestjs/common';
import { createMcpHandler } from '@modelcontextprotocol/server';
import type { ServerResponse } from 'node:http';
import { RequirePermission } from '../../../../auth/adapters/inbound/http/permission.decorators.js';
import type { GuardedRequest } from '../../../../auth/adapters/inbound/http/session.guard.js';
import { APP_CONFIG, type AppConfig } from '../../../../config/config.js';
import { JsonLogger } from '../../../../platform/logging/logger.js';
import { sdkLoggerFor } from './sdk-logger.js';
import { createWorkspaceServer } from './workspace-server.js';
import { type IncomingRequest, sendWebResponse, toWebRequest } from './web-exchange.js';

/** The JSON body Express parsed, which the MCP handler takes instead of reading the stream again. */
type McpHttpRequest = IncomingRequest & GuardedRequest & { body?: unknown };

/** The JSON-RPC error a stateless MCP server gives for GET and DELETE, which only a server with sessions or streams serves. */
const METHOD_NOT_ALLOWED = { jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null };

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
      logger: sdkLoggerFor(this.logger),
      onerror: (error) => this.logger.warn('mcp_request_error', { name: error.name }),
    });
    try {
      const response = await handler.fetch(toWebRequest(request, this.config.siteOrigin), { parsedBody: request.body });
      await sendWebResponse(response, reply);
    } catch (error) {
      const name = error instanceof Error ? error.name : 'unknown';
      // A client that left is not a server fault; once the headers are out the error filter can no longer answer either.
      if (reply.destroyed) this.logger.debug('mcp_client_left', { name });
      else if (!reply.headersSent) throw error;
      else this.logger.warn('mcp_response_aborted', { name });
    } finally {
      await handler.close();
    }
  }

  /** Answers 405: this stateless server opens no stream for GET. */
  @Get('mcp/workspace')
  @RequirePermission('kanban:read')
  refuseGet(@Res() reply: ServerResponse): void {
    refuseMethod(reply);
  }

  /** Answers 405: this stateless server has no session for DELETE to end. */
  @Delete('mcp/workspace')
  @RequirePermission('kanban:read')
  refuseDelete(@Res() reply: ServerResponse): void {
    refuseMethod(reply);
  }
}

/** Writes the 405 that names POST as the one method served. */
function refuseMethod(reply: ServerResponse): void {
  reply.statusCode = 405;
  reply.setHeader('Allow', 'POST');
  reply.setHeader('Content-Type', 'application/json');
  reply.end(JSON.stringify(METHOD_NOT_ALLOWED));
}
