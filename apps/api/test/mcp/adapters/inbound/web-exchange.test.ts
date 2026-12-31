import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { type IncomingRequest, sendWebResponse, toWebRequest } from '../../../../src/mcp/adapters/inbound/http/web-exchange.js';

let server: Server | undefined;

afterEach(() => server?.close());

/** Serves one request with `body`, and resolves with how sendWebResponse ended. */
async function serve(body: ReadableStream<Uint8Array>): Promise<{ outcome: Promise<string>; url: string }> {
  let settle!: (outcome: string) => void;
  const outcome = new Promise<string>((resolve) => (settle = resolve));
  server = createServer((_request, reply) => {
    sendWebResponse(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }), reply).then(
      () => settle('sent'),
      () => settle('rejected'),
    );
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return { outcome, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` };
}

describe('sendWebResponse', () => {
  it('resolves once the whole body is written', async () => {
    const { outcome, url } = await serve(new Response('data: 1\n\n').body!);
    expect(await (await fetch(url)).text()).toBe('data: 1\n\n');
    expect(await outcome).toBe('sent');
  });

  it('rejects when the client leaves before the body ends, so the caller can clean up', async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({ start: (controller) => controller.enqueue(encoder.encode('data: 1\n\n')) });
    const { outcome, url } = await serve(body);
    const abort = new AbortController();
    const response = await fetch(url, { signal: abort.signal });
    await response.body!.getReader().read();
    abort.abort();
    expect(await outcome).toBe('rejected');
  });

  it('rejects when the body fails midway', async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: 1\n\n'));
        setTimeout(() => controller.error(new Error('source failed')), 10);
      },
    });
    const { outcome, url } = await serve(body);
    await fetch(url).then((response) => response.text()).catch(() => undefined);
    expect(await outcome).toBe('rejected');
  });
});

describe('toWebRequest', () => {
  it('passes the MCP headers and keeps the credentials and the origin secret behind', () => {
    const request = {
      method: 'POST',
      originalUrl: '/api/mcp/workspace',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        'mcp-protocol-version': '2026-07-28',
        'mcp-param-region': 'eu',
        authorization: 'Bearer secret-token',
        cookie: 'session=secret',
        'x-origin-secret': 'origin-secret',
        host: 'api.example.test',
      },
    } as unknown as IncomingRequest;

    const headers = Object.fromEntries(toWebRequest(request, 'https://site.example.test').headers);

    expect(headers).toStrictEqual({
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'mcp-protocol-version': '2026-07-28',
      'mcp-param-region': 'eu',
    });
  });
});
