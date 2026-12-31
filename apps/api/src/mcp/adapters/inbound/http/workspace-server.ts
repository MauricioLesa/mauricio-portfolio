import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Connection } from '../../../../auth/domain/connection.js';
import { PERMISSIONS } from '../../../../auth/domain/permissions.js';

/** The MCP server's name and version as clients see them at initialize. */
const WORKSPACE_SERVER_INFO = { name: 'mauricio-portfolio-workspace', version: '0.1.0' };

const WHOAMI_OUTPUT = z.object({ appName: z.string(), permissions: z.array(z.enum(PERMISSIONS)) });

/** A fresh MCP server for one request, whose tools act for the connection that made it. */
export function createWorkspaceServer(connection: Connection): McpServer {
  // The tool list never changes; with listChanged on, a subscriptions/listen stream would stay open until the Lambda times out.
  const server = new McpServer(WORKSPACE_SERVER_INFO, { capabilities: { tools: { listChanged: false } } });
  server.registerTool(
    'whoami',
    {
      title: 'Who am I',
      description: 'The name of this connected app and the permissions the admin granted it.',
      outputSchema: WHOAMI_OUTPUT,
      annotations: { readOnlyHint: true },
    },
    async () => {
      const output = { appName: connection.clientName, permissions: [...connection.permissions] };
      return { content: [{ type: 'text', text: JSON.stringify(output) }], structuredContent: output };
    },
  );
  return server;
}
