import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startAppSignIn } from '../../../fakes/app-sign-in.js';

let signIn: Awaited<ReturnType<typeof startAppSignIn>>;
let token: string;

// Starting PGlite can take over 10 s while the other test files run in parallel.
beforeAll(async () => {
  signIn = await startAppSignIn();
  token = await signIn.connectApp(['kanban:read']);
}, 60_000);

afterAll(() => signIn.app.app.close());

const MCP_HEADERS = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };

/** Posts a raw body to the MCP endpoint, with the app's token unless told otherwise. */
const post = (body: string, headers: Record<string, string> = { authorization: `Bearer ${token}` }) =>
  signIn.app.send('/api/mcp/workspace', { method: 'POST', headers: { ...MCP_HEADERS, ...headers }, body });

type RpcAnswer = { result?: Record<string, unknown>; error?: { code: number } };

/** The JSON-RPC answer in a body, which is plain JSON or, on the 2025-era path, one SSE `data:` line. */
function answerOf(body: string): RpcAnswer {
  const data = body.split('\n').find((line) => line.startsWith('data: '));
  return JSON.parse(data ? data.slice('data: '.length) : body) as RpcAnswer;
}

/** Sends one JSON-RPC request and returns the parsed answer. */
async function rpc(method: string, params: Record<string, unknown> = {}): Promise<RpcAnswer> {
  const response = await post(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }));
  expect(response.status, method).toBe(200);
  return answerOf(await response.text());
}

describe('POST /api/mcp/workspace', () => {
  it('answers 401 with where to sign in when there is no token', async () => {
    const response = await post('{}', {});
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain('resource_metadata=');
  });

  it('answers initialize, then lists whoami as the one tool', async () => {
    const initialize = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect(initialize.result).toMatchObject({ serverInfo: { name: 'mauricio-portfolio-workspace' }, capabilities: { tools: {} } });
    const list = await rpc('tools/list');
    expect((list.result!.tools as Array<{ name: string }>).map((tool) => tool.name)).toStrictEqual(['whoami']);
  });

  it('whoami gives the connection app name and permissions, and nothing else', async () => {
    const call = await rpc('tools/call', { name: 'whoami', arguments: {} });
    expect(call.result!.structuredContent).toStrictEqual({ appName: 'Codex', permissions: ['kanban:read'] });
  });

  it('refuses malformed input without calling a tool', async () => {
    const notJson = await post('{"jsonrpc":');
    expect(notJson.status).toBe(400);
    const notRpc = await post(JSON.stringify({ hello: 'world' }));
    expect(notRpc.status).toBe(400);
    expect(answerOf(await notRpc.text()).error?.code).toBe(-32600);
    const unknownTool = await rpc('tools/call', { name: 'delete_everything', arguments: {} });
    expect(unknownTool.error?.code).toBe(-32602);
    expect(unknownTool.result).toBeUndefined();
  });
});
