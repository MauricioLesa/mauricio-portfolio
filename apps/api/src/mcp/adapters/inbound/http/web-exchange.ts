import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';

/** The part of Express's request this adapter reads. */
export interface IncomingRequest extends IncomingMessage {
  readonly originalUrl: string;
}

/** The request headers the MCP handler reads; credentials and the origin secret stay behind, since the guard has used them. */
const MCP_REQUEST_HEADERS = new Set([
  'accept',
  'content-type',
  'content-length',
  'origin',
  'last-event-id',
  'mcp-protocol-version',
  'mcp-session-id',
  'mcp-method',
  'mcp-name',
]);

/** The prefix of headers a tool's input schema may declare, which the handler checks against the arguments. */
const MCP_PARAM_HEADER_PREFIX = 'mcp-param-';

/** Whether the MCP handler may see a request header; Node gives header names in lower case. */
function isMcpRequestHeader(name: string): boolean {
  return MCP_REQUEST_HEADERS.has(name) || name.startsWith(MCP_PARAM_HEADER_PREFIX);
}

/** The incoming request as a web Request on the site's origin; the body parser has read the body, so it travels separately. */
export function toWebRequest(request: IncomingRequest, siteOrigin: string): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined || !isMcpRequestHeader(name)) continue;
    for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item);
  }
  return new Request(`${siteOrigin}${request.originalUrl}`, { method: request.method, headers });
}

/** Writes a web Response to Node's response, streaming its body; rejects when the client leaves or the body fails midway. */
export async function sendWebResponse(response: Response, reply: ServerResponse): Promise<void> {
  reply.statusCode = response.status;
  response.headers.forEach((value, name) => reply.setHeader(name, value));
  if (!response.body) {
    reply.end();
    return;
  }
  await pipeline(Readable.fromWeb(response.body as ReadableStream), reply);
}
