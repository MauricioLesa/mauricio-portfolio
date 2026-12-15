> **Superseded** (2026-12-15): describes the earlier Next.js-only design; [spec.md](./spec.md) now specifies a NestJS API, and this file is rewritten after that spec is approved.

# Implementation Plan: Private Dashboard, Login, Roles and Security

**Branch**: `spec/002-admin-dashboard` | **Date**: 2026-12-10 | **Spec**: [spec.md](./spec.md)

**Input**: [spec.md](./spec.md), [research.md](./research.md), the code on `main` at ddd619d, and PR #22
(`epic/deploy-from-ci`, not merged).

**Status**: Draft. Phase 1 is designed in detail; Phases 2 to 4 in outline. Recommendations depend on
the open questions in spec.md; where an answer would change this plan, the section says so.

## Summary

Turn the portfolio into a small private platform without weakening the public site. Phase 1 adds
Cognito sign-in (two pools recommended: admin with MFA required, guests invite-only with email codes),
roles `admin` and `guest`, one server-side policy layer (deny by default) that every page, API route
and future MCP tool goes through, server-side sessions in DynamoDB with a session list and instant
revocation, guest lifecycle (create, expire, revoke, clean up), an append-only audit log, rate limits,
sign-in alerts and security headers. The signed-in area `/dashboard` is part of the same Next.js
build but runs on a **second Lambda function with its own IAM role**, reached through its own
CloudFront behaviors, so the public function never sees a session cookie and can't touch private
data. Later phases (metrics and cost, Kanban with MCP, content editing without deploys) plug into the
same principal, permission and data-classification model.

---

## Current state

What exists today, and what each later phase must change.

### Content flow (relevant to Phase 4)

| Piece | File | Behaviour today | Impact |
|---|---|---|---|
| Content files | `content/cv.mdx`, `content/pages/{home,about,architecture,guardrails}.mdx`, `content/projects/*.mdx` | YAML frontmatter + MDX body, in git | become the seed and fallback |
| Schemas | `src/server/content/schemas.ts` | strict zod objects per file type (`ProjectFrontmatter`, `CvFrontmatter`, `PageSchemas`), plus required lists (`REQUIRED_ABOUT_STACK`, `REQUIRED_PRACTICES`, `GUARDRAIL_CATEGORY_IDS`) | reused unchanged for the store (write and read) |
| Loader | `src/server/content/loader.ts` | synchronous `readFileSync` + `gray-matter`, cached per process "so pages are prerendered at build time" | a store-backed source with the same interface is added beside it |
| Content API | `src/server/content/index.ts` | `createContent(root)` → `getProjects`, `getFeaturedProjects` (1 to 3), `getProject`, `getProjectSlugs`, `getCv`, `getPage`, `getPublicEmail` | the seam: same functions, source chosen by mode |
| Rendering | `src/components/Mdx.tsx` | `next-mdx-remote/rsc` `MDXRemote` with typography components and an alt-text check | stored bodies switch to sanitized Markdown (research R4) |
| Cross-file rules | `scripts/content-checks.ts`, `scripts/check-content.ts` (`npm run content:check`) | featured count, slug = file name, case-study H2 sections, CV skill parentheses, eval-count prose, guardrail prompts = eval-case messages | must become a pure module the publish action also calls |
| Assistant tools | `src/server/assistant/tools.ts` | `list_projects`, `get_project`, `get_profile` call `getProjects`/`getProject`/`getCv` | read published content only; no change to the tool contract |
| Proxy | `src/proxy.ts` (matcher `/projects/:slug`) | caches the known slug set for the life of the process ("content only changes with a deploy") and rewrites unknown slugs to a 404 | must read the published slug index (Phase 4); matcher becomes an array in Phase 1 for `/dashboard` |
| Sitemap, robots | `src/app/sitemap.ts`, `src/app/robots.ts` | request-time (`connection()`), list `NAV_ITEMS` and projects; robots disallows `/api/` | robots also disallows `/dashboard` (Phase 1) |
| Case-study pages | `src/app/projects/[slug]/page.tsx` | `generateStaticParams` prerenders every slug at build | request-time read in Phase 4 (research R3) |
| Cache headers | `src/shared/cache.ts`, `next.config.ts` | `public, s-maxage=86400, stale-while-revalidate=604800` on every path except `/_next/*`, `/evals` (300 s) and `/api/*` (`no-store`) | **Phase 1 blocker**: the catch-all would make `/dashboard` HTML publicly cacheable; it must exclude `/dashboard` |
| CV PDF | `scripts/cv-pdf.ts`, `scripts/cv-pdf-render.ts` (PR #22); `DeployCv` in `infra/lib/portfolio-stack.ts` | rendered from `content/cv.mdx` with Chromium in the deploy workflow into `private/cv.pdf`; `DeployCv` uploads it to `cv/cv.pdf` with `prune: true` | an uploaded PDF would be overwritten on the next deploy (research R7) |
| Deploy | `.github/workflows/deploy.yml` (PR #22) | `workflow_dispatch`, build + `cv:pdf`, then `cdk deploy` with an OIDC role behind the "AWS deploy" environment approval | new infra in this feature ships through it (or by hand if PR #22 isn't merged) |

### Infrastructure (`infra/lib/portfolio-stack.ts`)

- DynamoDB `Portfolio` (PK/SK strings, on-demand, TTL `ttl`, PITR off, RETAIN). Used for rate-limit
  windows, spend counters, CV grants (data-model.md of 001). No GSIs. The function role has
  Get/Put/Update/Query/DeleteItem on the table, no Scan.
- S3: `StaticBucket` (CloudFront origin, `_next/static` and `public/`) and `CvBucket` (private, read
  only through 60-second presigned links; the role can `GetObject` on `cv/cv.pdf` only).
- One Lambda (`ServerFunction`, Node 22, arm64, Lambda Web Adapter, response streaming, reserved
  concurrency 10 by default) behind a function URL with `AWS_IAM` auth, reached only through
  CloudFront OAC. Reads two SSM SecureStrings (Anthropic key, visitor-hash secret).
- CloudFront: default behavior (pages; cache key path + `_rsc` + `rsc`/`next-router-prefetch`; **no
  cookies forwarded**; `Host` not forwarded because OAC signs for the function URL host);
  `/_next/static/*` from S3; `/api/*` uncached, all query strings, no cookies. A custom resource
  invalidates `/*` once per build.
- Monthly budget alerts at $5 and $8 (`infra/lib/budget.ts`).

---

## Technical Context

**Language/Version**: TypeScript 5.9 (strict), Node.js 22 on Lambda (arm64)

**Primary Dependencies**: Next.js 16.4 (App Router, `cacheComponents: true`, proxy), React 19.3, zod 4,
AWS SDK v3 (DynamoDB, S3, SSM already). New (each justified in Constitution Check):
`@aws-sdk/client-cognito-identity-provider`, `@aws-sdk/client-sns`, `aws-jwt-verify`. Phase 2 adds
`@aws-sdk/client-cloudwatch`, `@aws-sdk/client-cost-explorer`; Phase 3 `@modelcontextprotocol/sdk`;
Phase 4 `rehype-sanitize`.

**Storage**: the existing DynamoDB table (new key prefixes, no new table, no GSI in Phase 1); SSM
SecureStrings for the app-client secrets and the session-encryption key.

**Testing**: Vitest (unit, authorization matrix, policy, token verification with a local test JWKS),
Playwright (dashboard smoke + axe, bundle-leak check, cache-header checks), CDK assertion tests.

**Target Platform**: AWS us-east-2 (Cognito, Lambda, DynamoDB, SNS), CloudFront global.

**Project Type**: one Next.js web app + CDK infra (existing layout).

**Performance Goals**: dashboard requests p95 under 500 ms warm (one session read, one token check,
the handler's reads).

**Constraints**: total AWS spend under $10/month (Principle IV); no long-lived keys; agents never
deploy; public pages keep their caching and stay identical for anonymous and signed-in visitors.

**Scale/Scope**: 1 admin, up to about 10 guests a month; Phase 1 adds about 8 pages/endpoints groups.

---

## Architecture (Phase 1)

```text
Browser ──HTTPS──► CloudFront (one distribution)
                    ├─ default (pages)          → ServerFunction (public)      no cookies forwarded, cached
                    ├─ /_next/static/*           → StaticBucket
                    ├─ /api/dashboard/*  (NEW, ordered before /api/*) ─┐
                    ├─ /dashboard*       (NEW) ────────────────────────┼► DashboardFunction (same zip,
                    │                                                  │   DASHBOARD_ENABLED=1, own role)
                    │    caching disabled; forwards __Host- cookies,   │   ├─ DynamoDB: sessions, users,
                    │    query strings, x-dashboard-* headers,         │   │   audit, rate windows (LeadingKeys-scoped)
                    │    CloudFront-Viewer-Address/-Country            │   ├─ Cognito admin APIs: guest pool only
                    └─ /api/*                    → ServerFunction        │   ├─ SSM: client secrets, session key
                                                                       │   └─ SNS: alert topic
Cognito (us-east-2)                                                    │
  ├─ admin pool: MFA ON (passkey/TOTP), self-signup off, group admin ◄─┤ OAuth code + PKCE
  └─ guest pool: MFA OPTIONAL, email OTP, self-signup off, group guest◄┘ (managed login)

EventBridge Scheduler (daily) ──► JobsFunction (plain Node handler, own role)
                                   └─ disables/deletes expired guests, writes audit
```

Same build, two functions: `npm run package:lambda` produces one zip; CDK deploys it twice with
different environments and roles. The public function has `DASHBOARD_ENABLED` unset, and every
dashboard route and API handler returns 404 there before any other work.

### Request flow (dashboard)

1. `src/proxy.ts` (matcher gains `/dashboard/:path*`): optimistic check only. No `__Host-session` cookie
   → redirect to `/api/dashboard/auth/login?returnTo=…` (validated relative path). It never grants
   access; Next.js docs say proxy checks are not authorization.
2. Every page and route handler calls `requirePrincipal(permission)` from `src/server/auth/policy.ts`:
   - reads the session cookie, hashes it, loads `SESSION#<hash>` (one `GetItem`, strongly consistent);
   - rejects ended, idle-expired or absolute-expired sessions, and sessions older than the principal's
     `validAfter` (sign-out-everywhere);
   - for guests, loads `USER#<sub>` and rejects `expired`/`revoked`/disabled or past `expiresAt`;
   - verifies the stored access token (`aws-jwt-verify`: signature from the pool's JWKS, `iss`,
     `client_id`, `token_use: access`, `exp` with 60 s skew), refreshing it server-side when within
     2 minutes of expiry (refresh-token rotation; a failed refresh ends the session);
   - derives the role: `admin` only if issuer = admin pool **and** `cognito:groups` contains `admin`;
     `guest` only if issuer = guest pool and group `guest`; anything else → 403;
   - checks `permission ∈ ROLE_PERMISSIONS[role]` (deny by default) → 403 + audit on failure;
   - counts the request in the role's rate window → 429 past the limit;
   - updates `lastSeenAt` (at most once a minute, to bound writes).
3. Data functions take the `Principal` as their first argument and filter by class before returning
   (spec, "Data classification"): admin-only resources refuse guests; guest results are built from
   explicit zod projections; Kanban queries exclude hidden boards and `private` items for guests.
4. Mutations are JSON route handlers under `/api/dashboard/v1/*` (not Server Actions; research R5),
   called via one client helper that adds `x-amz-content-sha256` (reusing the hashing in
   `src/components/chat/sseClient.ts`, moved to a shared helper) and `x-dashboard-request: 1`. The
   server checks the header and `Origin` = `NEXT_PUBLIC_SITE_URL`.

With Cache Components on, dashboard pages read cookies, so they render at request time; following
`node_modules/next/dist/docs/01-app/02-guides/authentication-with-cache-components.md`, the principal
is read outside any `'use cache'` scope and passed down, and nothing session-derived is ever placed in
a cache key or tag.

### Sign-in flow

```text
GET /api/dashboard/auth/login?pool=admin|guest&returnTo=/dashboard
  → rate limit (auth), create state, nonce, PKCE verifier; store in __Host-auth-tx
    (AES-GCM encrypted, 10 min, SameSite=Lax so it survives the redirect back)
  → 302 to the pool's managed login /oauth2/authorize (response_type=code, S256)
GET /api/dashboard/auth/callback?code&state
  → check state against __Host-auth-tx, exchange code at /oauth2/token with the client secret,
    verify ID token (nonce, aud, iss, token_use: id) and access token, derive role
  → guests: check USER#<sub> active and not expired; first sign-in moves status invited → active
  → create SESSION#<hash(sid)>, set __Host-session (HttpOnly, Secure, SameSite=Strict, Path=/,
    no Max-Age beyond the absolute expiry), clear __Host-auth-tx
  → audit auth.signin, publish SNS alert, 302 to returnTo
POST /api/dashboard/v1/auth/logout         → revoke refresh token (/oauth2/revoke), end session, clear cookie
POST /api/dashboard/v1/auth/logout-all     → set validAfter=now on the principal, AdminUserGlobalSignOut, end all
```

The pool picker: `/dashboard/sign-in` shows "I'm Mauricio" (admin pool) and "I have a guest invite"
(guest pool). Separate pools mean separate managed-login domains and app clients.

---

## Authorization model

### Principals

```ts
type Principal =
  | { kind: 'human'; sub: string; pool: 'admin' | 'guest'; role: 'admin' | 'guest'; sessionId: string }
  | { kind: 'token'; tokenId: string; ownerSub: string; scopes: Permission[] }; // Phase 3 (PATs)
```

### Permissions (Phase 1 set; later phases add theirs to the same map)

| Permission | admin | guest | Notes |
|---|---|---|---|
| `dashboard:view` | yes | yes | shell, feature tour |
| `self:read` | yes | yes | own profile, own sessions, own audit entries |
| `self:signout` | yes | yes | ends only the caller's own sessions; the one guest action that changes state, and it only reduces access |
| `users:read` | yes | no | list users, statuses |
| `users:write` | yes | no | create guest, extend, revoke, delete; **never** adds to `admin` (no API for it) |
| `sessions:read` | yes | no | all sessions |
| `sessions:end` | yes | no | end any session |
| `audit:read` | yes | no | full audit log |
| Phase 2: `metrics:read` | yes | **yes** | operational metrics and monitoring views, real data; responses carry no money field |
| Phase 2: `costs:read` / `costs:refresh` | yes/yes | **no/no** | all money data (Cost Explorer, forecast, budgets, assistant spend and caps, per-call and per-turn costs, eval run costs); only `/api/dashboard/v1/costs/*` |
| Phase 3: `kanban:read` | yes (all) | **yes, filtered**: guest-visible boards, non-`private` cards, real content | the filter is in the repository query, not the route |
| Phase 3: `kanban:write` / `tokens:manage` | yes/yes | no/no | PAT scopes ⊆ {`kanban:read`, `kanban:write`}; a PAT never gets `costs:*`, `users:*`, `sessions:*`, `tokens:*` |
| Phase 4: `content:read-drafts` / `content:write` / `content:publish` | yes/yes/yes | no/no/no | |

Implementation: `src/server/auth/permissions.ts` exports `ROLE_PERMISSIONS` as a frozen map and a
type-level `Permission` union; `src/server/auth/route-permissions.ts` is the **route registry**: every
dashboard page and every `/api/dashboard/*` method maps to exactly one permission (or `public-auth` for
login/callback). A unit test walks `src/app/dashboard/**` and `src/app/api/dashboard/**` and fails if a
route file is missing from the registry or vice versa (SC-001).

### Data classification in code

Each repository module (`users`, `sessions`, `audit`, later `metrics`, `costs`, `kanban`, `content`)
declares its class (`public`, `guest-readable`, `admin-only`; undeclared = admin-only) and exports only
functions that take a `Principal`. Money lives in its own module (`costs`) and its own endpoints, so no
shared response can carry it. Guest projections are zod schemas (`GuestSessionView`,
`GuestProfileView`, later `GuestMetricsView`, `GuestBoardView`); a schema test walks every guest
projection and fails on any key matching the forbidden list: money (`/usd|cost|spend|budget|cap|price|amount|currency/i`),
AWS identifiers (`accountId`, `arn`), other people's `email`, raw `ip`, tokens (SC-002). The
authorization matrix also scans real guest response bodies with the same list.

---

## Data model (Phase 1; existing `Portfolio` table)

| Entity | PK | SK | Attributes | TTL |
|---|---|---|---|---|
| Session | `SESSION#<sha256(sid)>` | `SESSION` | `sub`, `pool`, `role`, `createdAt`, `lastSeenAt`, `idleExpiresAt`, `absoluteExpiresAt`, `endedAt?`, `endedReason?`, `uaFamily`, `geo` (country/city from CloudFront), `tokens` (AES-GCM ciphertext of access + refresh tokens, key version) | absolute expiry + 1 day |
| Session index | `SESSIONS` | `<createdAt>#<sha256(sid)>` | `sub`, `role`, `absoluteExpiresAt`, `endedAt?` (for the Sessions page; small partition) | same |
| User | `USER#<sub>` | `PROFILE` | `pool`, `role`, `email`, `status` (`invited`/`active`/`expired`/`revoked`), `createdBy`, `createdAt`, `expiresAt?`, `note?`, `lastSignInAt?`, `signInCount`, `validAfter` | none (deleted by cleanup after the grace period) |
| User index | `USERS` | `<createdAt>#<sub>` | `role`, `email`, `status`, `expiresAt` | none |
| Audit record | `AUDIT#<yyyy-mm>` | `<iso>#<ulid>` | `actor` (`sub` or `anonymous` or token ID), `role`, `action` (`auth.signin`, `auth.signin.denied`, `auth.signout`, `user.create`, `user.extend`, `user.revoke`, `user.delete`, `session.end`, `authz.denied`, …), `target`, `outcome`, `clientHash` (existing visitor HMAC), `uaFamily`, `geo`, `detail` (small, no secrets) | 1 year (Q12) |
| Audit by actor | `AUDITBY#<sub>` | `<iso>#<ulid>` | copy of the fields a guest may see about themselves | 1 year |
| Rate window | existing `RATE#<kind>#<id>` | existing `W#<hour>` | kinds added: `auth`, `dash-read`, `dash-write` | existing |

The raw session ID is never stored (only its SHA-256), so a table read does not reveal live session
cookies. Audit items are written with `attribute_not_exists(PK)` so they can't be overwritten.

Later phases (outline): `METRICS#<source>`/`<date>` snapshots (guest-readable) and
`COST#<yyyy-mm>`/`<date>` snapshots (admin-only, separate items and module) (Phase 2); `BOARD#<id>`, `CARD#<boardId>`, `PAT#<sha256(token)>`, `PATS#<ownerSub>`
(Phase 3); `CONTENT#<doc>`/`DRAFT|PUBLISHED|V#<n>`, `CONTENTINDEX` (Phase 4).

---

## API contract (Phase 1)

All JSON, all under the dashboard behavior, all `Cache-Control: no-store`, all zod-validated.
Errors: `{ error: { code, message } }` with 400/401/403/404/409/429; 401 and 403 bodies never say
whether a resource exists.

| Method + path | Permission | Body / query | Result |
|---|---|---|---|
| GET `/api/dashboard/auth/login` | public-auth | `pool`, `returnTo` | 302 |
| GET `/api/dashboard/auth/callback` | public-auth | `code`, `state` | 302 |
| POST `/api/dashboard/v1/auth/logout` | `self:signout` | – | 204 |
| POST `/api/dashboard/v1/auth/logout-all` | `self:signout` | – | 204 |
| GET `/api/dashboard/v1/me` | `self:read` | – | principal view (role, email, expiry for guests) |
| GET `/api/dashboard/v1/me/sessions` | `self:read` | – | own sessions |
| DELETE `/api/dashboard/v1/me/sessions/:id` | `self:signout` | – | 204 |
| GET `/api/dashboard/v1/me/audit` | `self:read` | `cursor` | own audit entries |
| GET `/api/dashboard/v1/users` | `users:read` | `cursor` | users |
| POST `/api/dashboard/v1/users/guests` | `users:write` | `{ email, expiresInDays (1..max), note? }` | created guest |
| PATCH `/api/dashboard/v1/users/guests/:sub` | `users:write` | `{ expiresAt }` (extend, ≤ max from now) | guest |
| POST `/api/dashboard/v1/users/guests/:sub/revoke` | `users:write` | – | guest |
| DELETE `/api/dashboard/v1/users/guests/:sub` | `users:write` | – | 204 |
| GET `/api/dashboard/v1/sessions` | `sessions:read` | `cursor` | all sessions |
| DELETE `/api/dashboard/v1/sessions/:id` | `sessions:end` | – | 204 |
| GET `/api/dashboard/v1/audit` | `audit:read` | `month`, `cursor` | audit records |

Pages: `/dashboard` (shell), `/dashboard/sign-in`, `/dashboard/me`, `/dashboard/users` (admin),
`/dashboard/sessions` (admin), `/dashboard/audit` (admin). All render server-side; the client part is
forms and buttons calling the API helper.

---

## Infrastructure changes (Phase 1; CDK code only, the owner deploys)

1. **Cognito**: `AdminUserPool` (self-signup off, MFA required, passkey + TOTP, Essentials tier,
   deletion protection, RETAIN, advanced security off unless Plus is chosen) with group `admin`;
   `GuestUserPool` (self-signup off, MFA optional, email OTP choice-based sign-in, Essentials) with
   group `guest`; one confidential app client per pool (code grant only, PKCE, scopes `openid email`,
   callback `<siteUrl>/api/dashboard/auth/callback`, sign-out `<siteUrl>/dashboard/sign-in`, access/ID
   token 15 min, refresh 8 h with rotation, `preventUserExistenceErrors`, token revocation on); a
   managed-login prefix domain per pool. The client secrets are read by the function from SSM
   parameters the owner creates (CDK can't put a generated client secret into a SecureString without a
   custom resource; *verify* the cleanest way, e.g. owner copies it once with the CLI).
2. **DashboardFunction**: same code asset, same layer, env = public env minus the Anthropic settings,
   plus the Cognito and session variables and `DASHBOARD_ENABLED=1`; no reserved concurrency (the
   account quota note in the stack applies); own log group (30 days).
3. **Function URL** with `AWS_IAM` + OAC origin; CloudFront behaviors `/api/dashboard/*` (inserted
   before `/api/*`) and `/dashboard*`: `CACHING_DISABLED`, `ALLOW_ALL` methods on the API, origin
   request policy forwarding cookies `__Host-session` and `__Host-auth-tx`, all query strings, headers
   `CloudFront-Viewer-Address`, `CloudFront-Viewer-Country`, `CloudFront-Viewer-City`,
   `x-dashboard-request`, `x-dashboard-token` (future), `Origin`.
4. **IAM (least privilege)**:
   - DashboardFunction: `dynamodb:GetItem/PutItem/UpdateItem/Query` on the table with
     `dynamodb:LeadingKeys` limited to `SESSION#*`, `SESSIONS`, `USER#*`, `USERS`, `AUDIT#*`,
     `AUDITBY#*`, `RATE#*`; `dynamodb:DeleteItem` only on `SESSION#*`/`SESSIONS`; no Scan, no
     delete on audit. `cognito-idp:AdminCreateUser`, `AdminAddUserToGroup`, `AdminDisableUser`,
     `AdminEnableUser`, `AdminDeleteUser`, `AdminUserGlobalSignOut`, `AdminGetUser`, `ListUsers` on
     the **guest pool ARN only**; `cognito-idp:AdminUserGlobalSignOut` on the admin pool ARN;
     `ssm:GetParameter` on the two client-secret parameters, the session-key parameter and the
     visitor-hash parameter; `sns:Publish` on the alert topic.
   - ServerFunction (public): unchanged, plus an explicit **Deny** on the private key prefixes
     (`dynamodb:LeadingKeys` `SESSION#*`, `USER#*`, `AUDIT*`, …) as defence in depth.
   - JobsFunction: `cognito-idp:AdminDisableUser/AdminDeleteUser/AdminUserGlobalSignOut/ListUsers`
     on the guest pool; DynamoDB as the dashboard role but no session deletes.
5. **JobsFunction** (plain `index.handler`, no Next.js) + **EventBridge Scheduler** daily rule.
6. **SNS topic** `portfolio-alerts` with an email subscription to `budgetAlertEmail` (the owner confirms
   the subscription email).
7. **Response headers policy** (001 T105, done here if still open): HSTS, `nosniff`,
   `Referrer-Policy: strict-origin-when-cross-origin`, `frame-ancestors 'none'`, CSP `default-src 'self'`
   with what Next.js needs (*verify* inline-script needs: nonce-based CSP forces dynamic rendering of
   every page per the Next CSP guide, so public pages use a hash/`'self'` policy and the dashboard uses
   a nonce policy, which costs nothing there because it is already dynamic). Dashboard adds
   `X-Robots-Tag: noindex`, `Cache-Control: no-store`, `Permissions-Policy` minimal, and
   `form-action 'self' <cognito domains>`.
8. `next.config.ts`: catch-all page header source becomes `/:path((?!_next/|dashboard|api/).*)`; new
   entry for `/dashboard/:path*` with `no-store`, `noindex`; `robots.ts` disallows `/dashboard`.
9. Owner steps (quickstart in tasks.md): confirm the SNS subscription, create the admin user and add
   it to `admin`, enrol a passkey and TOTP, copy the two client secrets and generate the session key
   into SSM, `cdk diff`, deploy.

### New environment variables (all in `.env.example`, Principle V)

`DASHBOARD_ENABLED`, `COGNITO_ADMIN_POOL_ID`, `COGNITO_ADMIN_CLIENT_ID`,
`COGNITO_ADMIN_CLIENT_SECRET_PARAM`, `COGNITO_ADMIN_DOMAIN`, `COGNITO_GUEST_POOL_ID`,
`COGNITO_GUEST_CLIENT_ID`, `COGNITO_GUEST_CLIENT_SECRET_PARAM`, `COGNITO_GUEST_DOMAIN`,
`SESSION_KEY_PARAM`, `ALERT_TOPIC_ARN`, `GUEST_DEFAULT_DAYS` (7), `GUEST_MAX_DAYS` (30). None are
`NEXT_PUBLIC_`. In fake mode (`AWS_MODE=fake`, dev, CI, e2e) a **fake identity provider** issues tokens
signed by a key generated per process and stores users in memory; it is compiled in but refuses to
start unless `AWS_MODE=fake` and `NODE_ENV !== 'production'`, and a unit test plus a CDK assertion
prove the deployed functions run with `AWS_MODE=real`.

---

## Threat model (STRIDE)

| # | Threat | STRIDE | Asset | Mitigation | Test |
|---|---|---|---|---|---|
| T1 | Stolen admin password | Spoofing | admin account | MFA required by Cognito (admin pool), passkey preferred, lockout, sign-in alert | CDK assertion `MfaConfiguration: ON`; manual check in quickstart |
| T2 | Guest elevates to admin (forged group claim, guest-pool token with `admin` group) | Elevation | everything | role derived from (issuer, group); `admin` only from the admin pool; no API adds to `admin`; dashboard role can't call Cognito admin APIs on the admin pool except sign-out | authorization matrix: guest-pool token with `cognito:groups: [admin]` → 403 |
| T3 | Token forgery or confusion (`alg: none`, HS256, other pool, other client, ID token as access token) | Spoofing | sessions | `aws-jwt-verify` with fixed issuer, client, `token_use`, RS256 only; JWKS fetch failure fails closed | unit tests with a local JWKS and crafted tokens |
| T4 | Session cookie theft via XSS | Info disclosure | session | `HttpOnly`, no tokens in the browser at all (BFF), strict CSP with nonce on dashboard, sanitized rendering, no `dangerouslySetInnerHTML` (lint rule) | e2e: `document.cookie` has no session; CSP header present; lint test |
| T5 | CSRF on mutations | Tampering | users, sessions | `SameSite=Strict`, `Origin` check, required custom header, JSON-only bodies, OAC body hash | unit + e2e: cross-origin POST and missing header → 403 |
| T6 | Session fixation / replay after sign-out | Spoofing | session | new random session ID per sign-in, server-side end on sign-out, `validAfter` for sign-out-everywhere, refresh rotation, reuse detection | unit: ended session, reused refresh token → 401 |
| T7 | Expired or revoked guest keeps access with a valid token | Elevation | guest-readable and admin-only data | `USER#` status checked on every request; revoke disables user and signs out globally | matrix: expired and revoked guests → 401 on every route |
| T8 | Money or private data leaks to guests via a shared endpoint | Info disclosure | costs, private Kanban items, audit | money only behind `costs:read` and its own endpoints; classification in the data layer; explicit guest projections; Kanban filter in the query; admin-only by default | projection schema test; matrix checks response bodies for private keys |
| T9 | Admin pages or data cached by CloudFront or the browser | Info disclosure | private data | `no-store` on `/dashboard`, `CACHING_DISABLED` behaviors, catch-all header excludes `/dashboard` | e2e header test (extends `seo-and-caching.spec.ts`); CDK assertions |
| T10 | Session cookie sent to the public function or logged | Info disclosure | session | cookies forwarded only on dashboard behaviors; logger never logs cookies or tokens (redaction test) | CDK assertion on origin request policies; unit test on `log.ts` redaction |
| T11 | Dashboard code shipped to public pages | Info disclosure | attack surface | dashboard client code only under `src/app/dashboard`; `server-only` on `src/server/auth/**`; lint rule bans imports from public routes | e2e bundle-leak test with a marker string |
| T12 | Brute force / credential stuffing on sign-in endpoints | DoS, Spoofing | Cognito, Lambda cost | Cognito lockout; `auth` rate kind; managed login; optional Plus threat protection | unit: 21st request in an hour → 429 |
| T13 | Cost DoS (hammering dashboard or cost refresh) | DoS | budget | rate kinds per principal, Cost Explorer monthly cap (Phase 2), budget alerts exist | unit tests on caps |
| T14 | Admin denies an action; attacker erases traces | Repudiation | audit log | append-only items (condition writes), no delete permission on audit keys for any role, CloudWatch copy | CDK assertion (no DeleteItem on `AUDIT*`); unit: second write with same key fails |
| T15 | Compromised dashboard function | Elevation | AWS account | separate role with LeadingKeys-scoped DynamoDB, Cognito admin on guest pool only, no Anthropic key, no S3 write | CDK assertions on every statement |
| T16 | Open redirect via `returnTo` | Spoofing | users | `returnTo` must be a relative path under `/dashboard` | unit tests with `//evil`, `https://…`, encoded variants |
| T17 | Fake identity provider active in production | Elevation | everything | refuses to start unless `AWS_MODE=fake` and not production; CDK asserts `AWS_MODE=real` | unit + CDK assertion |
| T18 | Prompt injection through Kanban cards into agents (Phase 3) | Tampering | agents, data | card text returned as data, PAT scopes limited to Kanban, writes audited | Phase 3 tests |
| T19 | Stored XSS / code execution through content (Phase 4) | Elevation | visitors | Markdown + `rehype-sanitize` allow-list, no MDX evaluation | Phase 4 payload tests |
| T20 | Secrets in logs, errors or the repo | Info disclosure | client secrets, session key | SSM SecureStrings, config errors name keys not values (existing `parseConfig`), no `NEXT_PUBLIC_` | existing config tests extended |

---

## Test plan

- **Unit (Vitest)**, tests first per tasks.md: permission map, route registry completeness, principal
  derivation, token verification (local JWKS; good, expired, `nbf`, wrong `iss`/`client_id`/
  `token_use`, `alg: none`, HS256, wrong key), session lifecycle (create, idle, absolute, end,
  `validAfter`, refresh rotation and reuse), guest lifecycle (create bounds, extend bounds, revoke,
  expiry, cleanup), CSRF checks, `returnTo` validation, rate kinds, audit append-only, alert publishing,
  guest projections, cookie attributes, log redaction, fake IdP guard.
- **Authorization matrix (Vitest, route handlers called directly)**: every entry of the route
  registry × every principal fixture: anonymous, admin, active guest, guest expired, guest revoked,
  guest-pool token with forged `admin` group, other-pool token, tampered signature, expired access token
  with failed refresh, ended session, idle-expired session, session before `validAfter`, (Phase 3)
  PAT with `kanban:read`. Expected status is computed from the permission map (401 / 403 / 2xx); the
  test also asserts no private field in any non-admin body. Adding a route without a registry entry
  fails the build (SC-001).
- **E2E (Playwright, fake IdP)**: sign in as admin and guest; admin creates, extends and revokes a
  guest; guest sees the shell and is refused on admin pages; sign-out; sessions page ends a session;
  cache headers on `/dashboard` and API; `robots.txt` disallows `/dashboard`; **bundle leak**: visit
  every public page, collect its script URLs, fetch them and assert the marker string
  `__dashboard_bundle_marker__` (exported by a dashboard client component) appears in none; axe scans
  on dashboard pages (Principle VI).
- **CDK assertions**: pools (self-signup off, MFA modes, token lifetimes, callback URLs), behaviors
  and policies (no caching, cookie allow-list only on dashboard behaviors), IAM statements (no `*`
  except where justified, LeadingKeys conditions, Cognito ARNs), public role deny, SNS topic,
  scheduler, `AWS_MODE=real` on both functions.

---

## Constitution Check

| Principle | Phase 1 status |
|---|---|
| I. Tested features | Unit, matrix, e2e and CDK tests above; every new page gets a smoke test with axe. Pass. |
| II. Server-side validation & secrets | zod on every route input and on stored records read back; client secrets and session key in SSM SecureStrings; no `NEXT_PUBLIC_` additions. Pass. |
| III. Least privilege | Separate roles; LeadingKeys-scoped DynamoDB; Cognito admin APIs scoped to the guest pool ARN; no long-lived keys. Wildcards: none in Phase 1. Phase 2 needs `Resource: *` for `cloudwatch:GetMetricData` and `ce:GetCostAndUsage`/`GetCostForecast` because those actions don't support resource-level permissions (justified here, granted only to the jobs function). Pass with justification. |
| IV. Cost ceiling | Added cost about $0.20/month in Phase 1, about $1 to $2 after Phase 2 (research cost summary). Paid items named: Cost Explorer API ($0.01/request, capped), optional Cognito Plus ($0.02/MAU). Pass. |
| V. Human-approved infra | Agents write CDK and tests only; the owner creates SSM parameters, the admin user, confirms the SNS subscription and deploys. New env vars listed in `.env.example`. Pass. |
| VI. Accessibility | Dashboard pages use semantic landmarks, labelled forms, keyboard-operable tables and dialogs, axe scans in e2e. Pass. |
| VII. Observable, evaluated AI | Phase 1 adds no AI feature. The Phase 3 MCP server is not an AI call itself; a future personal agent needs its own logs and eval set. N/A now. |
| VIII. Simplicity & dependencies | New: `aws-jwt-verify` (security-critical JWT checks should not be hand-written), `@aws-sdk/client-cognito-identity-provider` and `@aws-sdk/client-sns` (same SDK family already used). Second function and second pool justified in Complexity Tracking. Pass with justification. |

---

## Project structure (Phase 1)

```text
specs/002-admin-dashboard/          spec.md, plan.md, research.md, tasks.md

src/server/auth/                    server-only
├── permissions.ts                  Permission union, ROLE_PERMISSIONS, visibility types
├── route-permissions.ts            route registry (every dashboard route → permission)
├── principal.ts                    Principal types, role derivation from (issuer, groups)
├── policy.ts                       requirePrincipal(permission), deny by default, 401/403/429, audit on deny
├── tokens.ts                       verifier (aws-jwt-verify) for both pools; fake verifier in fake mode
├── cognito.ts                      OAuth endpoints (authorize URL, token exchange, revoke), admin APIs (guest pool)
├── fake-idp.ts                     fake identity provider for dev/CI/e2e (guarded)
├── sessions.ts                     session store (dynamo/memory), cookie helpers, encryption, refresh
├── users.ts                        guest lifecycle, user records, guest projections
├── audit.ts                        append-only audit writer/reader, guest projection
├── alerts.ts                       SNS publisher (memory in fake mode)
├── csrf.ts                         Origin + custom header checks
└── return-to.ts                    safe returnTo
src/server/limits/rateLimit.ts      RateKind gains 'auth' | 'dash-read' | 'dash-write'
src/shared/request-hash.ts          sha256Hex moved from components/chat/sseClient.ts (shared by chat and dashboard)
src/app/dashboard/                  layout (principal + nav by permission), page, sign-in, me, users, sessions, audit
src/app/dashboard/_components/      client components (marker export for the bundle-leak test)
src/app/api/dashboard/auth/{login,callback}/route.ts
src/app/api/dashboard/v1/…          route handlers per the API contract
src/proxy.ts                        matcher ['/projects/:slug', '/dashboard/:path*']
src/app/robots.ts, next.config.ts, src/shared/cache.ts   dashboard exclusions
jobs/guest-cleanup.ts               JobsFunction handler (bundled by package:lambda or esbuild)
infra/lib/identity.ts               Cognito pools, clients, domains, groups (construct)
infra/lib/portfolio-stack.ts        DashboardFunction, JobsFunction, behaviors, policies, IAM, SNS, scheduler, headers
tests/unit/server/auth/…, tests/unit/auth-matrix.test.ts, tests/e2e/dashboard*.spec.ts, infra/test/…
```

---

## Later phases (outline; detailed when each starts)

**Phase 2, metrics and cost** (research R8): JobsFunction gains the CloudWatch and Cost Explorer read
statements; daily snapshots and capped manual refresh; `/dashboard/metrics` with the existing
`LineChart`/`DataTable` components; guests read the operational metrics (real data); `/dashboard/costs`
(admin only) shows Cost Explorer data, budgets, assistant spend from `SPEND#*` and caps; eval runs from
`src/server/evals/runs.ts`, with cost columns only in the admin projection.

**Phase 3, Kanban + MCP** (research R9): boards/cards in DynamoDB; boards carry `guestVisible`
(default per spec Q1: hidden) and `private`, cards carry `private`; guest reads filtered in the query; `/dashboard/kanban`; PAT management (`tokens:manage`); `mcp/kanban-server.ts` (stdio,
`@modelcontextprotocol/sdk`) calling `/api/dashboard/v1/kanban/*` with `x-dashboard-token`; the policy
layer accepts token principals; tools: `list_boards`, `list_cards`, `get_card`, `create_card`,
`update_card`, `move_card`, `comment_card`; card text returned as untrusted data.

**Phase 4, content editing** (research R2 to R4): store-backed content source behind
`createContent`'s interface; content-checks as a pure module; Markdown renderer with
`rehype-sanitize`; drafts, preview, publish with CloudFront invalidation from the dashboard role
(`cloudfront:CreateInvalidation` on the distribution ARN); content pages render at request time;
proxy and sitemap read the published index; import and export commands; PITR on.

---

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Cognito feature or tier details differ from research (passkeys, email OTP, rotation) | *verify* items listed in research R1 before the infra epic; fall back to TOTP and temporary passwords, which work on every tier |
| Account Lambda concurrency quota is 10 (stack comment) | no reserved concurrency on the new functions; the public function's reservation stays as configured |
| CloudFront behavior order puts `/api/*` before `/api/dashboard/*` | CDK assertion on behavior order |
| Passkeys bound to the prefix domain must be re-registered after a custom domain | spec Q3; TOTP backup enrolled too |
| Nonce CSP on public pages would force dynamic rendering | public pages keep a static-compatible CSP; nonce only on the dashboard |
| PR #22 not merged when infra lands | the same CDK changes deploy by hand; tasks note the dependency |
| Scope creep from Phases 2 to 4 into Phase 1 | Phase 1 tasks only; later phases get their own tasks.md section when started |

## Complexity Tracking

| Addition | Why needed | Simpler alternative rejected because |
|---|---|---|
| Second Lambda function (same code) | public function must not hold private-data permissions or receive the session cookie | one function: a bug in any public route could reach private data with the shared role |
| Second user pool | Cognito enforces MFA per pool; IAM can't scope `AdminAddUserToGroup` by group | one pool: admin MFA in app code, and the dashboard role could create admins |
| Server-side sessions with encrypted tokens | instant revocation, session list, no tokens in the browser | tokens in cookies: revocation and the session list need server state anyway |
| Jobs function + scheduler | expiry cleanup must happen without a visitor | lazy cleanup only: Cognito users would stay enabled after expiry |
