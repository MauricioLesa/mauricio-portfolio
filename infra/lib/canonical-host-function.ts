/** Returns the source of the viewer-request CloudFront Function that redirects every host but the apex to the apex. */
export function buildCanonicalHostFunctionCode(domainName: string): string {
  // GET and HEAD get a 301; other methods a 308, because browsers turn a 301 POST into a body-less GET.
  // rawQueryString() (cloudfront-js-2.0) returns the query exactly as the viewer sent it, so nothing is re-encoded.
  return `var CANONICAL_HOST = ${JSON.stringify(domainName)};

function handler(event) {
  var request = event.request;
  var host = request.headers.host ? request.headers.host.value.toLowerCase() : '';
  if (host === CANONICAL_HOST) return request;
  var mustPreserveMethod = request.method !== 'GET' && request.method !== 'HEAD';
  var query = request.rawQueryString();
  return {
    statusCode: mustPreserveMethod ? 308 : 301,
    statusDescription: mustPreserveMethod ? 'Permanent Redirect' : 'Moved Permanently',
    headers: {
      location: { value: 'https://' + CANONICAL_HOST + request.uri + (query ? '?' + query : '') },
    },
  };
}
`;
}
