> **Superseded** (2026-12-15): describes the earlier Next.js-only design; [spec.md](./spec.md) now specifies a NestJS API, and this file is rewritten after that spec is approved.

# Research: Private Dashboard, Login, Roles and Security

**Feature**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md) | **Date**: 2026-12-10

Each section states the question, the options, a **Recommendation**, and the reason. Prices are AWS
list prices for us-east-2 as known on 2026-12-10; items marked *verify* must be checked on the AWS
pricing page or docs before the owner deploys, because they drive a decision.

Traffic assumption for every estimate: one admin, at most 10 guests a month, a few thousand public
page views a month, a handful of admin sessions a week.

---

## R1. Identity provider, pools and second factors

**Decided** (2026-12-10): Amazon Cognito. The comparison is kept for the record.

| | Cognito user pool | Auth.js + GitHub OAuth, allow-listed | CloudFront Function / Lambda@Edge gate |
|---|---|---|---|
| Who stores credentials | AWS | GitHub | nobody (it only checks a token someone else issued) |
| MFA enforced by | Cognito, per pool | GitHub account settings (outside this system) | n/a |
| Guests (recruiters) | admin-created users, groups, disable/delete APIs | every guest needs a GitHub account; allow-list in app config | n/a |
| Roles | groups in the token (`cognito:groups`) | app-side table | n/a |
| Phone / agents later | standard OAuth 2.0 + PKCE, public app clients | cookie-centric; native clients need extra work | n/a |
| Lockout, compromised-credential checks | built-in lockout; threat protection on Plus tier | GitHub's | n/a |
| New dependency | `aws-jwt-verify` (AWS-maintained) or `jose` | `next-auth`/`@auth/core` + adapter | edge code, us-east-1 deployment, logs in every edge region |
| Cost at this traffic | $0 (free tier) | $0 | about $0, but still needs an identity provider |

Lambda@Edge/CloudFront Functions are not an identity provider: they could only add a pre-check in
front of `/dashboard`, and the app must verify on every request anyway (Next.js guidance: never trust
an outer layer alone). Rejected as the primary gate; it can be added later as defence in depth.

### Tiers and features (*verify* tier names and free-tier terms)

- **Lite**: password, TOTP MFA, groups, hosted UI (classic). 10,000 MAU free per month.
- **Essentials**: adds **managed login**, **passkeys (WebAuthn)**, **passwordless email/SMS one-time
  codes** (choice-based sign-in), and refresh-token rotation. 10,000 MAU free per month, then about
  $0.015 per MAU.
- **Plus**: adds threat protection (compromised credentials, adaptive auth). About $0.02 per MAU, no
  free tier: for 11 users about $0.22 a month. Optional; not needed for the MVP.

At 1 admin and up to 10 guests, Essentials costs $0.

### One pool or two (spec Q4)

Cognito's MFA setting (`OFF`, `OPTIONAL`, `ON`) is per pool. The requirements are "MFA required for
the admin" and "low friction for guests".

| Option | Admin MFA enforced by | Guest friction | Blast radius |
|---|---|---|---|
| **(a) Two pools**: `portfolio-admin` (MFA ON, passkey/TOTP), `portfolio-guests` (MFA OPTIONAL, email code) | Cognito | low | The dashboard role's Cognito admin APIs (create, disable, delete user; add to group) are granted **only on the guest pool ARN**. IAM can't restrict `AdminAddUserToGroup` by group name, so with one pool a compromised dashboard function could add someone to `admin`; with two it can't. The `admin` role is only accepted from the admin pool's issuer. |
| (b) One pool, MFA ON | Cognito | every recruiter sets up an authenticator | the dashboard role could put any user in `admin` |
| (c) One pool, MFA OPTIONAL, app checks the admin has MFA (`AdminGetUser` → `UserMFASettingList`) at sign-in | app code | low | as (b), plus the MFA guarantee depends on app code |

**Recommendation**: (a). Same groups model, same verifier (configured with two issuers), same code
paths; the only cost is a second pool and app client in CDK.

### Admin second factor (Q6)

Passkeys (phishing-resistant, bound to the sign-in domain) first, TOTP as backup. Passkeys need
Essentials and managed login. Caveat: a passkey is bound to the relying-party domain; on Cognito's
prefix domain (`<prefix>.auth.us-east-2.amazoncognito.com`) it must be re-registered when moving to a
custom auth domain (spec Q3).

### Guest sign-in and MFA (Q5)

- Cognito's built-in invitation (`AdminCreateUser`) emails a temporary password that must be changed
  at first sign-in. Works on Lite. Guests then have a password to manage.
- Essentials passwordless **email one-time code**: no password at all; the guest proves control of the
  mailbox each time. *Verify*: whether email OTP needs Amazon SES configured for the pool rather than
  Cognito's default email (the default sender is limited to a small daily quota, enough for a few guests).
- Magic links are not a Cognito feature; they need custom-auth Lambda triggers (more code to secure).

**Recommendation**: email one-time code, guest MFA optional (offered, not required). Reasons: guests
are read-only, see only guest-readable data (no money, no hidden Kanban items), expire in days; the one-time code is already a possession
factor; there is no password to leak. Requiring TOTP would cost recruiters' attention for little risk
reduction. Revisit if a guest permission ever becomes a write.

### Libraries

- Token verification: `aws-jwt-verify` (AWS-maintained, verifies Cognito JWTs including `token_use`,
  `client_id`, groups, caches JWKS) is the reason to add a dependency (Principle VIII): hand-rolled JWT
  checking is a classic source of auth bugs. Alternative: `jose` (generic).
- Cognito admin APIs: `@aws-sdk/client-cognito-identity-provider`, same version line as the other
  `@aws-sdk/*` packages already in `package.json`.
- No Auth.js / next-auth.

---

## R2. Content store (Phase 4; spec Q10)

| | DynamoDB (existing `Portfolio` table) + S3 | Git-based CMS (dashboard commits, then the deploy workflow runs) |
|---|---|---|
| No deploy per edit | yes | **no**: every publish is a `workflow_dispatch` of `deploy.yml` (PR #22), which waits for Mauricio's approval in the "AWS deploy" environment; about 5 to 10 minutes |
| Secrets in Lambda | none new | a GitHub token or App key that can write to the repo and start workflows: a much bigger blast radius than a DynamoDB item |
| History | version items in DynamoDB (append-only) | git history (excellent) |
| Validation | zod on write and read, cross-document rules on publish | the same, in CI |
| Drafts and preview | draft items + admin-only preview route | branches + preview deploys (none exist) |
| Cost | cents | $0 AWS; GitHub Actions minutes (free for a public repo) |

**Recommendation**: DynamoDB + S3, repo MDX kept as seed (local dev, CI, tests, `AWS_MODE=fake`) and
as the read fallback, plus an "export to MDX" action so a snapshot can still be committed. A 400 KB
item limit is far above any document here (case studies are a few KB). Enable point-in-time recovery
on the table when content lands there (about $0.20 per GB-month; the table is a few MB, so cents).

Migration: an import command (and dashboard action) loads each repo file as version 1, published.
Afterwards the store is the source of truth; PRs that edit `content/*.mdx` no longer change the live
site unless re-imported. That changes the content-suggester agent's workflow (it would propose edits
through drafts or through a re-import).

---

## R3. Caching and publish propagation on Lambda behind CloudFront (Phase 4)

Facts from the code and `node_modules/next/dist/docs/`:

1. `src/server/content/loader.ts` reads files synchronously and caches them for the process, so every
   content page is **prerendered at build time**; the prerendered HTML ships inside the Lambda zip.
   A database read must happen at request time instead (`connection()`, as `/evals` already does), or
   inside `'use cache'` functions.
2. `next.config.ts` sets `Cache-Control: public, s-maxage=86400, stale-while-revalidate=604800` on every
   path except `/_next/*`, `/evals` and `/api/*`. CloudFront's pages policy honours the origin header.
   **That header also overrides Next's `private, no-store` on dynamic routes**, so a new `/dashboard`
   route would be cached publicly for a day unless excluded. Phase 1 must fix this first (plan.md).
3. `revalidateTag(tag, 'max')` / `updateTag(tag)` invalidate the **Next.js server cache of the
   instance that runs them** ("revalidation events are local by default", how-revalidation-works.md).
   The function has up to 10 concurrent instances (reserved concurrency), each with its own in-memory
   cache. Cross-instance invalidation needs a custom `cacheHandlers` implementation with
   `updateTags()`/`refreshTags()` backed by shared storage (DynamoDB works).
4. CDN caching does not learn about `revalidateTag` (cdn-caching.md): "trigger CDN purges alongside
   your revalidation call". CloudFront keeps its copy until `s-maxage` (1 day) or an invalidation.
5. `src/proxy.ts` caches the known project slugs for the life of the process ("content only changes
   with a deploy"), and `generateStaticParams` builds the slug list at build time.

Options:

| Option | How | Freshness | Complexity |
|---|---|---|---|
| **A. CloudFront is the cache** | Content pages render at request time from DynamoDB (strongly consistent reads, no in-process cache); publish = write + `CreateInvalidation` for the changed paths (and their `_rsc` variants are covered because invalidation is by path) + optional warm-up GETs | about 1 minute (invalidation time) | low |
| B. Next cache with tags | `'use cache'` + `cacheTag` on store reads; custom `cacheHandlers` storing tag timestamps in DynamoDB; `revalidateTag` on publish; plus CloudFront invalidation anyway | about 1 minute | high: a custom cache handler to write and test, and it must catch its own errors |
| C. Short TTLs only | `s-maxage=60` on content pages, no invalidation | up to 1 minute plus SWR | lowest code, but more Lambda renders and stale-while-revalidate can still serve old content |

**Pitfall to avoid**: any per-instance cache in front of the store combined with CloudFront
invalidation can let a warm instance render *stale* content right after the invalidation, which
CloudFront then caches for a day. Option A avoids it by not caching in the instance at all.

**Recommendation**: **A**. At this traffic, a CDN miss costs one Lambda render plus a few DynamoDB
reads (fractions of a cent per month). Invalidations: the first 1,000 paths a month are free, then
$0.005 per path; a publish touches 2 to 4 paths (the page, `/projects`, `/`, `/sitemap.xml`).
The proxy's slug set and the sitemap read the same published index. Fallback: on a store read error,
render the repo seed (same schemas) and log; CloudFront's `stale-while-revalidate` covers short outages.

---

## R4. Rendering safety for stored content (Phase 4)

Today bodies are MDX rendered by `next-mdx-remote` 6 (`src/components/Mdx.tsx`). MDX is a programming
language: JSX, expressions and `import`/`export`. `next-mdx-remote` 6 defaults to `blockJS: true` and
`blockDangerousJS: true`, which are best-effort filters, not a security boundary for content an
attacker (or a stolen session) can write.

**Recommendation**: stored bodies are **Markdown, not MDX**. Render with the unified pipeline already
present transitively (`remark-parse`, `remark-rehype`, `hast-util-to-jsx-runtime`, all in
`node_modules` through `next-mdx-remote`) plus `rehype-sanitize` (new, small, the standard allow-list
sanitizer; Principle VIII reason: HTML sanitisation must not be hand-written) with an explicit schema:
headings h2 to h4, paragraphs, lists, emphasis, code, blockquote, links (`http`, `https`, `mailto`
only, `rel="noopener noreferrer"` on external), images only from allowed origins with required alt.
Raw HTML is dropped, not escaped into the page. Components are mapped from element names (the same
typography as `Mdx.tsx`), never resolved from content. Validation on write rejects bodies that
contain MDX syntax (`import`, `export`, `{`, JSX tags) so authors see an error instead of silent
stripping. Repo MDX bodies are plain Markdown today, so the import loses nothing (*verify* with
`content:check` during the import).

Tests: a list of known XSS payloads (script tags, event attributes, `javascript:` and `data:` URLs,
SVG with script, HTML entities, nested Markdown link tricks) must render inert.

---

## R5. Sessions, tokens and CSRF behind CloudFront OAC

### Session design

Browser-based OAuth guidance (the "backend for frontend" pattern) keeps tokens out of the browser.

**Recommendation**:

- Sign-in: `/api/dashboard/auth/login` creates `state`, `nonce` and a PKCE verifier, stores them in a
  short-lived encrypted `__Host-` cookie, redirects to Cognito's managed login. `/api/dashboard/auth/callback`
  checks `state`, exchanges the code server-side (confidential app client; its secret in SSM
  SecureString), verifies the ID token (`nonce`, `aud`, `iss`, `token_use`), derives the role.
- Session: the browser gets **one opaque, random session ID** in a `__Host-session` cookie
  (`HttpOnly; Secure; SameSite=Strict; Path=/`). The server stores the session record in DynamoDB
  (principal, role, started, last seen, idle and absolute expiry, browser family, coarse location) with
  the Cognito tokens **encrypted** (AES-256-GCM, key from an SSM SecureString; no KMS customer key, so
  no $1/month). This gives a real session list, instant revocation and no tokens in the browser.
- Every request: load the session (one `GetItem`), check idle/absolute expiry and the principal's
  "valid after" marker, check the guest record (status, expiry) for guests, verify the access token
  (signature, `iss`, `client_id`, `token_use: access`, `exp`), and refresh it server-side when it is
  about to expire. Refresh tokens rotate (*verify* Cognito rotation on Essentials); a refresh failure
  ends the session.
- Lifetimes: access token 15 min (Cognito minimum is 5), refresh token = absolute session (8 h admin,
  8 h guest), idle 30 min admin / 1 h guest.

Alternative considered: tokens directly in `HttpOnly` cookies (stateless). Simpler, but revoking an
access token before it expires needs a server-side check anyway, and the session list needs records.

### CSRF and why not Server Actions for mutations

- Next.js Server Actions compare `Origin` to `Host`/`X-Forwarded-Host`. Behind CloudFront with OAC the
  function sees the **function URL host** (the pages origin request policy does not forward `Host`), so
  actions would fail unless `serverActions.allowedOrigins` lists the CloudFront domain.
- POST/PUT bodies to a function URL behind OAC need an `x-amz-content-sha256` header with the body's
  hash (`src/components/chat/sseClient.ts` already does this). A plain HTML form or a Server Action
  can't add it.
- **Recommendation**: mutations are JSON **route handlers** under `/api/dashboard/v1/*`, called through
  one client helper that adds the body hash and a required `x-dashboard-request: 1` header. The server
  checks `Origin` against `NEXT_PUBLIC_SITE_URL`, the custom header, and `SameSite=Strict` cookies do
  the rest. The same endpoints serve the phone and agents later (bearer token, no cookie, so no CSRF).

### Bearer tokens behind OAC (future clients)

OAC signs the origin request with SigV4 in the `Authorization` header, so a viewer's
`Authorization: Bearer …` can't reach the function unchanged (*verify* in CloudFront's OAC docs for
Lambda function URLs). Future clients send their token in a custom header (`x-dashboard-token`), which
the dashboard behavior's origin request policy forwards. Personal access tokens (R9) use the same header.

---

## R6. Where the signed-in area lives (spec Q7)

| | Same app, same function | **Same app, second function + role** | Separate app on a subdomain |
|---|---|---|---|
| Codebase and build | one | one (same zip deployed twice with different env and role) | two |
| Public function can write private data | yes (same role) | **no** | no |
| Session cookie reaches public function | yes unless filtered | **no**: CloudFront forwards cookies only on the dashboard behaviors | no |
| CloudFront changes | cookies on all behaviors | two behaviors: `/dashboard*` and `/api/dashboard/*` → second function URL, caching disabled, cookies and `x-dashboard-*` headers forwarded | second distribution or host routing |
| Extra cost | 0 | 0 (no idle cost) | 0 AWS, double maintenance |

**Recommendation**: second function + role. The public function gets `DASHBOARD_ENABLED` unset and
its dashboard routes answer 404 (defence against a misrouted behavior). Dashboard client components
are only imported under `src/app/dashboard/`, so route-based code splitting keeps them out of public
pages; an e2e marker test proves it (plan.md).

`robots.txt` disallows `/dashboard` and `/api/`; dashboard responses send `X-Robots-Tag: noindex` and
`Cache-Control: no-store`.

---

## R7. CV PDF (later epic)

Today `scripts/cv-pdf.ts` (PR #22) renders `content/cv.mdx` with Chromium in the deploy workflow and
`DeployCv` uploads `private/cv.pdf` with `prune: true`. If the dashboard uploads a PDF, **the next
deploy overwrites it**. Options: (1) upload only: presigned S3 PUT/POST from the browser (OAC is not in
the path, so no body-hash issue), server checks the object (PDF signature, at most 2 MB, page count)
before switching the served key; `DeployCv` then writes a seed key the app uses only when no uploaded
PDF exists. (2) regenerate in AWS: a container-image Lambda with Chromium invoked only by the admin
(about $0 at this use, but a heavy image to maintain). (3) regenerate in CI: the dashboard starts a
workflow that reads the published CV from DynamoDB (needs a read role for CI).
**Recommendation**: (1) first; choose (2) or (3) when content editing is live.

---

## R8. Metrics and cost data (Phase 2; spec Q9)

| Source | API | Price (*verify*) | IAM | Notes |
|---|---|---|---|---|
| Lambda, DynamoDB metrics | CloudWatch `GetMetricData` (us-east-2) | $0.01 per 1,000 metrics requested | `cloudwatch:GetMetricData` (no resource-level support, `Resource: *`, justified) | a daily snapshot of about 30 metrics is a fraction of a cent |
| CloudFront metrics | CloudWatch `GetMetricData` in **us-east-1** | same | same | CloudFront publishes metrics only in us-east-1 |
| Cost by service, month to date, daily trend | Cost Explorer `GetCostAndUsage` | **$0.01 per request** | `ce:GetCostAndUsage` (`Resource: *`) | data refreshes a few times a day; Cost Explorer must be enabled once in the console by the owner |
| Forecast | Cost Explorer `GetCostForecast` | $0.01 per request | `ce:GetCostForecast` | |
| Budget status | AWS Budgets `DescribeBudget` | *verify* whether reads are billed | `budgets:ViewBudget` on the budget ARN | the stack already defines a monthly budget (`infra/lib/budget.ts`) |
| Assistant spend | existing DynamoDB counters `SPEND#DAY`, `SPEND#MONTH` | free tier | existing table read | |
| Eval runs | `evals/results/runs.json` today (DynamoDB later) | 0 | none | |

**Recommendation**: a scheduled job (EventBridge Scheduler, free tier) fetches costs once a day
(3 requests: by-service month to date, daily trend, forecast) and metrics hourly or on demand; results
are cached as snapshot items in DynamoDB. Manual cost refresh: at most 3 a day, and a hard cap of
150 Cost Explorer requests a month enforced with the existing atomic counters, so the worst case is
$1.50/month and the expected case about $0.90 (90 requests). Guests read the metrics snapshots (real
operational data, `metrics:read`); cost snapshots are separate items behind `costs:read`, admin only. The IAM statements live on the jobs function only; the dashboard function
reads snapshots from DynamoDB.

---

## R9. MCP server authentication (Phase 3; spec Q8)

The MCP authorization spec (2025-06-18 and later) makes a remote MCP server an OAuth 2.1 resource
server: it publishes Protected Resource Metadata (RFC 9728), points to an authorization server, and
clients use authorization code + PKCE; dynamic client registration (RFC 7591) is how most clients
register.

| | Admin-issued personal access tokens (PATs) | OAuth 2.1 + PKCE against Cognito |
|---|---|---|
| Fits Claude Code locally | yes: a local stdio MCP server (in this repo) reads the token from the user's environment and calls `/api/dashboard/v1/kanban/*` | yes for a remote server, if the client supports the authorization server |
| Cognito support | not needed (tokens are app-issued) | Cognito has no dynamic client registration (*verify*), so each MCP client must be pre-registered as an app client; custom scopes need a resource server; machine-to-machine (client credentials) app clients are billed separately (*verify*) |
| Scopes, expiry, revocation | app-defined: `kanban:read`, `kanban:write`; max 90 days; revoke = mark revoked, effective on the next call | Cognito scopes; revocation of refresh tokens; access tokens live until expiry |
| Storage | SHA-256 hash of a 256-bit random token (prefix `pf_pat_` for secret scanners); shown once | none in the app |
| Attack surface | one header check in the policy layer | public OAuth metadata endpoints, redirect URIs, consent |

**Recommendation**: PATs with a local stdio MCP server first. Phase 1 already models a **principal**
as either a human (role) or a token (scopes), and the policy layer checks `permission ∈ role
permissions` or `permission ∈ token scopes`, so adding PATs in Phase 3 and OAuth later needs no change
to route code. A token's scopes can never exceed the admin's permissions and never include user,
session, token or cost permissions. Tool results from the MCP server mark card text as untrusted data,
because card content can carry prompt injection into an agent.

---

## R10. Rate limits, lockout and WAF

- Cognito locks out repeated failed sign-ins with escalating delays (managed login). The app sees only
  callbacks, not failed passwords, so its own limits apply to its endpoints.
- App limits use the existing `checkAndCountRate` (`src/server/limits/rateLimit.ts`), extended with new
  kinds: `auth` (login/callback, 20 per hour per client), `dash-read` (600 per hour per principal),
  `dash-write` (120 per hour per principal), `cost-refresh` (3 per day). Counting by client uses the
  existing visitor hash (HMAC of the viewer address with the rotating secret).
- AWS WAF: about $5 per web ACL per month plus $1 per rule; with managed rules about $8 to $10, which
  breaks the $10 ceiling (Principle IV). **Rejected** for now; revisit if abuse appears.

---

## R11. Alerts and audit storage

- Alerts: an SNS topic with an email subscription to the budget-alert address; the callback publishes
  "admin signed in" / "guest X signed in" (time, coarse location, browser family). SNS email: first
  1,000 notifications a month free.
- Audit: DynamoDB items `AUDIT#<yyyy-mm>` / `<iso>#<id>`, TTL 1 year (Q12). Writes use a condition
  (`attribute_not_exists`) so a record can't be overwritten; the roles have `PutItem` on audit keys only
  through a `dynamodb:LeadingKeys` condition and no `DeleteItem`/`UpdateItem` on them. Also mirrored to
  CloudWatch Logs (30-day retention, as today).

---

## Cost summary (monthly, at current traffic)

| Item | Estimate |
|---|---|
| Cognito Essentials, 2 pools, 1 admin + up to 10 guests | $0 (free tier) |
| Cognito Plus threat protection (optional) | about $0.22 |
| Second Lambda function (dashboard) and jobs function | $0 (free tier; no idle cost) |
| DynamoDB: sessions, audit, users, snapshots (and later content, Kanban) | < $0.10 |
| DynamoDB point-in-time recovery (Phase 4) | < $0.01 |
| SSM SecureString parameters (client secret, session key) | $0 (standard tier) |
| SNS email alerts | $0 (free tier) |
| EventBridge Scheduler | $0 (free tier) |
| CloudWatch `GetMetricData` (Phase 2) | < $0.05 |
| Cost Explorer API (Phase 2) | about $0.90 expected, $1.50 hard cap |
| CloudFront invalidations (Phase 4) | $0 (under 1,000 paths) |
| CloudWatch Logs for the new functions | < $0.10 |
| **Total added** | **about $1 expected, under $2 worst case** (under $0.20 for Phase 1 alone) |

Alternatives for comparison: AWS WAF about $8 to $10 (rejected); a KMS customer-managed key $1 (not
needed); Auth.js $0; git-based CMS $0 AWS.
