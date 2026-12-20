# CSP measurement (T059, research R11, FR-006)

Measured on a production build (`next build`, Next.js 16.4.6, Turbopack, `cacheComponents` on), served by
`next start`. Every sitemap URL was fetched, plus `/admin`, `/admin/signed-out`, an unknown URL and an
unknown case-study slug. Hashes are SHA-256 of each inline `<script>` body.

## Result

**No single cacheable strict policy fits.** The App Router streams each page's React Server Components
payload as inline `self.__next_f.push(...)` scripts. Their content is different on every page and
changes with any code or content change, so one static header can't list their hashes, and
`script-src 'self'` alone would block them and break hydration on every page.

## Per page

| Path | Rendering | Cache-Control | Inline scripts | Same on all pages |
| --- | --- | --- | --- | --- |
| `/` | static | public, s-maxage=86400 | 15 | 2 |
| `/about` | static | public, s-maxage=86400 | 14 | 2 |
| `/cv` | static | public, s-maxage=86400 | 15 | 2 |
| `/projects` | static | public, s-maxage=86400 | 12 | 2 |
| `/projects/portfolio-ai-assistant` | static | public, s-maxage=86400 | 17 | 2 |
| `/projects/code-migration` | static | public, s-maxage=86400 | 17 | 2 |
| `/assistant` | static | public, s-maxage=86400 | 11 | 2 |
| `/guardrails` | static | public, s-maxage=86400 | 13 | 2 |
| `/architecture` | static | public, s-maxage=86400 | 15 | 2 |
| `/evals` | partial prerender (dynamic data) | public, s-maxage=300 | 4 | 2 |
| `/admin` | static | private, no-store | 11 | 2 |
| `/admin/signed-out` | static | private, no-store | 13 | 2 |
| unknown URL, unknown slug | static 404 | private, no-store | 11 | 2 |

Counts include the JSON-LD block where present (`type="application/ld+json"`, a data block that
`script-src` does not govern).

- 116 distinct inline script hashes across the 14 responses; only 2 appear on every page: the
  Turbopack chunk bootstrap (`globalThis.TURBOPACK.push`, which names build-specific chunk files) and
  `(self.__next_f=self.__next_f||[]).push([0])`.
- Two rebuilds with no source change: 1 inline script per page changed hash (it carries the build ID).
  A code or content change also renames chunks, which changes most payload scripts.

## Everything else (fits a strict policy)

- External scripts: only same-origin `/_next/static/chunks/*.js`. No third-party script origins.
- Styles: one same-origin stylesheet per page; no inline `<style>` and no `style=""` attributes in the
  server HTML. Not checked in a browser: whether anything injects styles at runtime.
- Fonts: `next/font/google` self-hosts at build (`/_next/static/media/*.woff2`), so `font-src 'self'`.
- Images: same-origin only; absolute URLs in the HTML are links (GitHub, LinkedIn) and metadata, not loads.
- Connect: same-origin only (`/api/chat`, `/api/auth/session`, `/api/auth/logout`).
- Forms: one (`/assistant` chat), handled in script. Sign-in and sign-out reach Cognito by navigation
  (`window.location.assign` and server redirects), not by a form post, so `form-action 'self'` is
  enough for the current code.

## Options for review

| Option | Pages stay cacheable | Script protection | Cost |
| --- | --- | --- | --- |
| (a) Per-request nonce from the proxy, all pages dynamic | No: every page rendered per request, CloudFront can't cache HTML (a cached nonce is a replayable nonce) | Strict | Lambda runs on every page view; PPR and static shells are lost (Next.js guide) |
| (b) `'unsafe-inline'` for scripts, all other directives strict | Yes | Weak against injected inline script; still blocks external script origins, framing, `<base>`, foreign form targets and `object` | One static header in `next.config.ts` |
| (c) Per-page hashes computed after build into a per-path header map | Yes | Strict on prerendered pages | New post-build step and per-path headers (in the proxy or CloudFront); `/evals` streams request-time data and needs (a) or (b); breaks silently if a hash is missed |
| (d) Security headers now, CSP later | Yes | None from CSP | Ships `frame-ancestors`, `nosniff`, `Referrer-Policy` at once |
| (e) Strict policy as `Content-Security-Policy-Report-Only` next to (b) or (d) | Yes | Report only | Needs a report endpoint to be useful |

Open question I (a separate origin for `/admin` and the API once the custom domain exists) is what
removes the shared-origin risk that FR-006 guards against; with it, (b) on public pages leaves
`/admin` free to use (a) without losing public caching.
