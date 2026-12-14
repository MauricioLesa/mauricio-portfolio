import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildCanonicalHostFunctionCode } from '../lib/canonical-host-function';

type ViewerRequest = {
  method: string;
  uri: string;
  headers: Record<string, { value: string }>;
  rawQueryString: () => string | undefined;
};
type Handler = (event: { request: ViewerRequest }) => unknown;

// The exact string CloudFront runs, evaluated in an empty context (no Node globals), like CloudFront.
const handler = runInNewContext(`${buildCanonicalHostFunctionCode('example.com')}\nhandler;`) as Handler;

/** Builds a viewer request; rawQuery follows CloudFront's rawQueryString(): no `?`, "" for a bare `?`, undefined for none. */
function buildViewerRequest(
  host: string | undefined,
  { uri = '/', rawQuery, method = 'GET' }: { uri?: string; rawQuery?: string; method?: string } = {},
): ViewerRequest {
  return { method, uri, headers: host === undefined ? {} : { host: { value: host } }, rawQueryString: () => rawQuery };
}

/** The 301 response the function returns for a GET or HEAD to another host. */
const movedPermanentlyTo = (location: string) => ({
  statusCode: 301,
  statusDescription: 'Moved Permanently',
  headers: { location: { value: location } },
});

/** Runs the handler and returns a plain copy, because vm results come from another realm. */
const runHandlerAsPlainObject = (req: ViewerRequest) => JSON.parse(JSON.stringify(handler({ request: req }))) as unknown;

describe('canonical-host CloudFront Function', () => {
  it('passes requests for the apex through unchanged', () => {
    const req = buildViewerRequest('example.com', { uri: '/projects/x', rawQuery: 'a=1' });
    expect(handler({ request: req })).toBe(req);
  });

  it('treats the Host header case-insensitively', () => {
    const req = buildViewerRequest('Example.COM');
    expect(handler({ request: req })).toBe(req);
  });

  it('sends www to the apex with a 301, keeping the path', () => {
    expect(runHandlerAsPlainObject(buildViewerRequest('www.example.com', { uri: '/cv' }))).toEqual(movedPermanentlyTo('https://example.com/cv'));
  });

  it('sends the old *.cloudfront.net host to the apex with a 301', () => {
    expect(runHandlerAsPlainObject(buildViewerRequest('d1234abcd.cloudfront.net', { uri: '/architecture' }))).toEqual(
      movedPermanentlyTo('https://example.com/architecture'),
    );
  });

  it('keeps the query string byte for byte: order, repeats, empty and valueless parameters, encodings', () => {
    const rawQuery = 'q=a%20b&tag=x&empty=&tag=y&flag&plus=a+b&utf=%C3%B1';
    expect(runHandlerAsPlainObject(buildViewerRequest('www.example.com', { uri: '/search', rawQuery }))).toEqual(
      movedPermanentlyTo(`https://example.com/search?${rawQuery}`),
    );
  });

  it('drops a bare trailing ? rather than adding an empty query', () => {
    expect(runHandlerAsPlainObject(buildViewerRequest('www.example.com', { uri: '/cv', rawQuery: '' }))).toEqual(movedPermanentlyTo('https://example.com/cv'));
  });

  it('redirects HEAD with a 301 too', () => {
    expect(runHandlerAsPlainObject(buildViewerRequest('www.example.com', { method: 'HEAD' }))).toEqual(movedPermanentlyTo('https://example.com/'));
  });

  it('redirects POST with a 308, so the method and body survive', () => {
    expect(runHandlerAsPlainObject(buildViewerRequest('d1234abcd.cloudfront.net', { uri: '/api/chat', rawQuery: 'x=1', method: 'POST' }))).toEqual({
      statusCode: 308,
      statusDescription: 'Permanent Redirect',
      headers: { location: { value: 'https://example.com/api/chat?x=1' } },
    });
  });

  it('passes a POST to the apex through', () => {
    const req = buildViewerRequest('example.com', { uri: '/api/chat', method: 'POST' });
    expect(handler({ request: req })).toBe(req);
  });

  it('redirects the root path without adding a query string', () => {
    expect(runHandlerAsPlainObject(buildViewerRequest('d1234abcd.cloudfront.net'))).toEqual(movedPermanentlyTo('https://example.com/'));
  });

  it('redirects a request without a Host header rather than failing', () => {
    expect(runHandlerAsPlainObject(buildViewerRequest(undefined, { uri: '/x' }))).toEqual(movedPermanentlyTo('https://example.com/x'));
  });

  it('embeds the domain as a string literal', () => {
    expect(buildCanonicalHostFunctionCode('my-site.dev')).toContain('var CANONICAL_HOST = "my-site.dev";');
  });
});
