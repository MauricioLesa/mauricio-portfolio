/**
 * T033: source of the CloudFront Function (viewer request, cloudfront-js-2.0) that redirects every
 * host but the apex to the apex: `www.<domain>` and the distribution's old *.cloudfront.net address,
 * so search engines and old links end up on one canonical URL. The apex passes through. GET and HEAD
 * get a 301; other methods a 308, because browsers turn a 301 POST into a body-less GET.
 *
 * CloudFront only accepts requests for the distribution's alternate names and its default domain,
 * so "not the apex" means exactly those two. Nothing needs the default domain to keep serving: ACM
 * validates through DNS records, and the cache invalidation addresses the distribution by ID.
 *
 * It is a string because CloudFront runs it, not Node; infra/test/canonical-host-function.test.ts
 * evaluates this exact string. Query values arrive as the viewer sent them (still percent-encoded),
 * so they are joined back without re-encoding.
 */
export function canonicalHostFunctionCode(domainName: string): string {
  return `var CANONICAL_HOST = ${JSON.stringify(domainName)};

function formatQuery(params) {
  var parts = [];
  Object.keys(params).forEach(function (name) {
    var param = params[name];
    (param.multiValue || [param]).forEach(function (entry) {
      parts.push(name + '=' + entry.value);
    });
  });
  return parts.length ? '?' + parts.join('&') : '';
}

function handler(event) {
  var request = event.request;
  var host = request.headers.host ? request.headers.host.value.toLowerCase() : '';
  if (host === CANONICAL_HOST) return request;
  var keepsMethod = request.method !== 'GET' && request.method !== 'HEAD';
  return {
    statusCode: keepsMethod ? 308 : 301,
    statusDescription: keepsMethod ? 'Permanent Redirect' : 'Moved Permanently',
    headers: {
      location: { value: 'https://' + CANONICAL_HOST + request.uri + formatQuery(request.querystring) },
    },
  };
}
`;
}
