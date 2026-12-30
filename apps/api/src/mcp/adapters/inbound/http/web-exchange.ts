import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';

/** The part of Express's request this adapter reads. */
export interface IncomingRequest extends IncomingMessage {
  readonly originalUrl: string;
}

/** The incoming request as a web Request on the site's origin; the body parser has read the body, so it travels separately. */
export function toWebRequest(request: IncomingRequest, siteOrigin: string): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item);
  }
  return new Request(`${siteOrigin}${request.originalUrl}`, { method: request.method, headers });
}

/** Writes a web Response to Node's response, streaming its body so an SSE answer is sent as it is produced. */
export async function sendWebResponse(response: Response, reply: ServerResponse): Promise<void> {
  reply.statusCode = response.status;
  response.headers.forEach((value, name) => reply.setHeader(name, value));
  if (!response.body) {
    reply.end();
    return;
  }
  await new Promise<void>((resolve, reject) => {
    Readable.fromWeb(response.body as ReadableStream).pipe(reply).on('finish', resolve).on('error', reject);
  });
}
