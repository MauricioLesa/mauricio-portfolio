import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { canonicalHostFunctionCode } from '../lib/canonical-host-function';

type QueryParam = { value: string; multiValue?: { value: string }[] };
type Request = { method: string; uri: string; headers: Record<string, { value: string }>; querystring: Record<string, QueryParam> };
type Handler = (event: { request: Request }) => unknown;

// The exact string CloudFront runs, evaluated in an empty context (no Node globals), like CloudFront.
const handler = runInNewContext(`${canonicalHostFunctionCode('example.com')}\nhandler;`) as Handler;

function request(
  host: string | undefined,
  uri = '/',
  querystring: Record<string, QueryParam> = {},
  method = 'GET',
): Request {
  return { method, uri, headers: host === undefined ? {} : { host: { value: host } }, querystring };
}

const redirectTo = (location: string) => ({
  statusCode: 301,
  statusDescription: 'Moved Permanently',
  headers: { location: { value: location } },
});

/** vm results come from another realm, so compare plain copies. */
const run = (req: Request) => JSON.parse(JSON.stringify(handler({ request: req }))) as unknown;

describe('canonical-host CloudFront Function', () => {
  it('passes requests for the apex through unchanged', () => {
    const req = request('example.com', '/projects/x', { a: { value: '1' } });
    expect(run(req)).toEqual(req);
  });

  it('treats the Host header case-insensitively', () => {
    const req = request('Example.COM', '/');
    expect(run(req)).toEqual(req);
  });

  it('sends www to the apex with a 301, keeping the path', () => {
    expect(run(request('www.example.com', '/cv'))).toEqual(redirectTo('https://example.com/cv'));
  });

  it('sends the old *.cloudfront.net host to the apex with a 301', () => {
    expect(run(request('d1234abcd.cloudfront.net', '/architecture'))).toEqual(
      redirectTo('https://example.com/architecture'),
    );
  });

  it('keeps the query string, including repeated and empty parameters, without re-encoding', () => {
    const querystring = {
      q: { value: 'a%20b' },
      tag: { value: 'x', multiValue: [{ value: 'x' }, { value: 'y' }] },
      empty: { value: '' },
    };
    expect(run(request('www.example.com', '/search', querystring))).toEqual(
      redirectTo('https://example.com/search?q=a%20b&tag=x&tag=y&empty='),
    );
  });

  it('redirects HEAD with a 301 too', () => {
    expect(run(request('www.example.com', '/', {}, 'HEAD'))).toEqual(redirectTo('https://example.com/'));
  });

  it('redirects POST with a 308, so the method and body survive', () => {
    expect(run(request('d1234abcd.cloudfront.net', '/api/chat', {}, 'POST'))).toEqual({
      statusCode: 308,
      statusDescription: 'Permanent Redirect',
      headers: { location: { value: 'https://example.com/api/chat' } },
    });
  });

  it('passes a POST to the apex through', () => {
    const req = request('example.com', '/api/chat', {}, 'POST');
    expect(run(req)).toEqual(req);
  });

  it('redirects the root path without adding a query string', () => {
    expect(run(request('d1234abcd.cloudfront.net'))).toEqual(redirectTo('https://example.com/'));
  });

  it('redirects a request without a Host header rather than failing', () => {
    expect(run(request(undefined, '/x'))).toEqual(redirectTo('https://example.com/x'));
  });

  it('embeds the domain as a string literal', () => {
    expect(canonicalHostFunctionCode('my-site.dev')).toContain('var CANONICAL_HOST = "my-site.dev";');
  });
});
