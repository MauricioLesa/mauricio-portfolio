> **Superseded** (2026-12-15): describes the earlier Next.js-only design; [spec.md](./spec.md) now specifies a NestJS API, and this file is rewritten after that spec is approved.

---

description: "Task list for the private dashboard: Phase 1 (identity and access) in detail, later phases as outline epics"
---

# Tasks: Private Dashboard, Login, Roles and Security

**Input**: [spec.md](./spec.md), [plan.md](./plan.md), [research.md](./research.md)

**Status**: Draft. Phase 1 tasks assume the recommended answers to spec Q2 to Q7 (7-day guests, two
Cognito pools, email one-time codes for guests, passkey + TOTP for the admin, `/dashboard` on a second
Lambda function). Tasks that depend on an answer say so; if Mauricio answers differently, those tasks
change before any epic starts.

**Tests**: required by the constitution (Principle I). Within each milestone, write the tests first and
confirm they fail before implementing.

**Infrastructure rule (Principle V)**: tasks under `infra/` write CDK code and CDK assertion tests
only. Agents never run `cdk deploy`, never create Cognito users, SSM parameters, secrets or AWS
resources. The owner reviews the diff, runs `cdk diff` and deploys (by hand or through the PR #22
workflow).

**Fake mode**: every task must work with `AWS_MODE=fake` (dev, CI, e2e) through the fake identity
provider and in-memory stores; no test touches AWS or Cognito.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on unfinished tasks)
- **[Story]**: US1 (admin sign-in), US2 (guests) from spec.md

## Epics

Each epic is one branch, one worktree and, when finished, one PR into `main` (coordinator rules).

| Order | Epic | Phase | Tasks | Owns | Depends on |
|---|---|---|---|---|---|
| 1 | `epic/identity-core` | 1 | T001 to T046 | `src/server/auth/**`, `src/app/dashboard/**`, `src/app/api/dashboard/**`, `src/proxy.ts`, `next.config.ts` and `src/shared/cache.ts` (dashboard exclusions), `src/app/robots.ts`, `src/server/limits/rateLimit.ts` (new kinds), `src/server/config.ts`, `.env.example`, tests for all of these | spec Q2 to Q7 answered |
| 1 | `epic/identity-infra` | 1 | T050 to T066 | `infra/lib/identity.ts`, `infra/lib/portfolio-stack.ts`, `infra/test/**`, `jobs/**`, `scripts/package-lambda.ts` (jobs bundle) | T001 to T004 (env names); PR #22 merged preferred; may run alongside `identity-core` M2 onward (no shared files) |
| 2 | `epic/metrics-dashboard` | 2 | outline (M1 below) | `src/server/metrics/**`, `src/server/costs/**`, `src/app/dashboard/metrics/**`, `src/app/dashboard/costs/**`, jobs, infra IAM | Phase 1 merged |
| 3 | `epic/kanban-mcp` | 3 | outline | `src/server/kanban/**`, `src/server/auth/tokens-pat.ts`, `src/app/dashboard/kanban/**`, `mcp/**` | Phase 1 merged; spec Q1, Q8 |
| 4 | `epic/content-store` then `epic/content-editor` | 4 | outline | `src/server/content/**`, `src/components/Markdown.tsx`, `scripts/content-checks.ts`, `src/app/dashboard/content/**`, public pages' data reads | Phase 1 merged; spec Q10 |

001 overlap: T105 (security headers and CSP) of `specs/001-portfolio-site/tasks.md` is still open in
`epic/polish`. T062 below implements it; when it lands, tick T105 in 001's tasks.md in the same
commit, and `epic/polish` drops it.

---

## Phase 1: Identity and access

### Milestone M1: Setup and safety fixes (epic/identity-core)

**Purpose**: changes that must exist before any private page does, and the fake identity provider
every later test uses.

- [ ] T001 Add the Phase 1 variables to `.env.example` with descriptions and no values (plan.md "New
  environment variables"), and to the zod schema in `src/server/config.ts` as optional keys required by
  their modules via `requireConfig`. Unit tests in `tests/unit/server/config.test.ts`: unset values
  keep the public site working; `GUEST_DEFAULT_DAYS` ≤ `GUEST_MAX_DAYS`; errors name keys, never values.
- [ ] T002 Add dependencies with the reasons from plan.md Constitution Check: `aws-jwt-verify`,
  `@aws-sdk/client-cognito-identity-provider`, `@aws-sdk/client-sns` (same version line as the other
  `@aws-sdk/*` packages). Pin exact versions like the rest of `package.json`.
- [ ] T003 Test first, then fix: `tests/e2e/seo-and-caching.spec.ts` gains cases asserting
  `/dashboard`, `/dashboard/sign-in` and `/api/dashboard/v1/me` answer `Cache-Control: no-store` and
  `X-Robots-Tag: noindex`, and that public pages keep `PAGE_CACHE_CONTROL`. Then change the catch-all
  source in `next.config.ts` to exclude `dashboard` and `api/`, add the `/dashboard/:path*` header entry,
  and add the constants to `src/shared/cache.ts`. Read `node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/headers.md` first.
- [ ] T004 Test first: `robots.txt` disallows `/dashboard` and `/api/`; the sitemap never lists a
  dashboard URL. Update `src/app/robots.ts`.
- [ ] T005 [P] Move `sha256Hex` from `src/components/chat/sseClient.ts` to `src/shared/request-hash.ts`
  (shared by the chat client and the dashboard API helper); existing chat tests must stay green.
- [ ] T006 Write `tests/unit/server/auth/fake-idp.test.ts`, then `src/server/auth/fake-idp.ts`: an
  in-memory identity provider for both pools (users, groups, enabled flag, an RS256 key pair generated
  per process, a JWKS, authorize/token/revoke endpoints served by a dev-only route
  `src/app/api/dashboard/auth/fake/[...path]/route.ts`). It refuses to run unless `AWS_MODE=fake` and
  `NODE_ENV !== 'production'`; seeded users: one admin, one active guest, one expired guest.
- [ ] T007 Gates: `npm run typecheck`, `npm run lint`, `npm test`, `npx playwright test tests/e2e/seo-and-caching.spec.ts`. Commit `feat(identity-core): setup, cache and robots exclusions, fake IdP (T001-T006)`.

### Milestone M2: Policy layer (epic/identity-core)

- [ ] T010 [P] Write `tests/unit/server/auth/permissions.test.ts`, then `src/server/auth/permissions.ts`:
  the `Permission` union for Phase 1 (`dashboard:view`, `self:read`, `self:signout`, `users:read`,
  `users:write`, `sessions:read`, `sessions:end`, `audit:read`) and a frozen `ROLE_PERMISSIONS`. Tests:
  guest has only `dashboard:view`, `self:read`, `self:signout`; no guest permission other than
  `self:signout` changes state; unknown roles have nothing. Leave a comment that Phase 2 adds
  `metrics:read` (guest yes) and `costs:read`/`costs:refresh` (admin only), Phase 3 `kanban:read`
  (guest filtered) and `kanban:write`/`tokens:manage` (admin only).
- [ ] T011 [P] Write `tests/unit/server/auth/principal.test.ts`, then `src/server/auth/principal.ts`:
  `Principal` type (human now, token kind reserved for Phase 3) and `roleFromClaims({ issuer, groups })`.
  `admin` only for the admin pool's issuer with group `admin`; `guest` only for the guest pool's issuer
  with group `guest`; a guest-pool token claiming `admin`, an unknown issuer, or no group → no role.
  (Depends on spec Q4; with one pool, issuer checks collapse to one issuer and the MFA check of option
  (c) is added here.)
- [ ] T012 Write `tests/unit/server/auth/route-permissions.test.ts`, then
  `src/server/auth/route-permissions.ts`: the route registry (path pattern + method → permission or
  `public-auth`). The test walks `src/app/dashboard/**/page.tsx` and `src/app/api/dashboard/**/route.ts`
  (exported HTTP methods) and fails when a file or method is missing from the registry, or the registry
  names a route that doesn't exist (SC-001).
- [ ] T013 Write `tests/unit/server/auth/policy.test.ts`, then `src/server/auth/policy.ts`:
  `requirePrincipal(request, permission)` returning the principal or a 401/403/404/429 response; 404 when
  `DASHBOARD_ENABLED` is unset (public function); deny by default; every denial writes an audit record
  (through an injected audit writer) and counts toward the rate limit. Pure over injected session,
  user, token and rate dependencies so the matrix (T040) can drive it.
- [ ] T014 [P] Write tests, then `src/server/auth/csrf.ts` and `src/server/auth/return-to.ts`: CSRF
  check for non-GET methods (`Origin` equals `NEXT_PUBLIC_SITE_URL`, `x-dashboard-request: 1` present,
  `content-type: application/json`); `returnTo` accepts only relative paths under `/dashboard` (reject
  `//`, schemes, backslashes, encoded variants, control characters).
- [ ] T015 [P] Extend `RateKind` in `src/server/limits/rateLimit.ts` with `auth`, `dash-read`,
  `dash-write` and the limits from research R10 (configurable like the existing ones); tests in the
  existing rate-limit test file.
- [ ] T016 Gates and commit `feat(identity-core): policy layer, route registry, CSRF, returnTo, rate kinds (T010-T015)`.

### Milestone M3: Tokens and sessions (epic/identity-core)

- [ ] T020 Write `tests/unit/server/auth/tokens.test.ts` against the fake IdP's JWKS, then
  `src/server/auth/tokens.ts`: one verifier per pool (`aws-jwt-verify` in real mode, the same checks over
  the fake JWKS in fake mode). Cases: valid; expired; `nbf` in the future; 60 s skew allowed, 61 s not;
  wrong `iss`; wrong `client_id`/`aud`; ID token used as access token; `alg: none`; HS256 signed with the
  public key; unknown `kid`; JWKS fetch failure → reject.
- [ ] T021 Write `tests/unit/server/auth/session-crypto.test.ts`, then the AES-256-GCM helpers in
  `src/server/auth/sessions.ts` (key from `SESSION_KEY_PARAM` via the existing SSM helper in
  `src/server/secrets.ts`, a fixed test key in fake mode; key version stored with the ciphertext;
  tampered ciphertext → error).
- [ ] T022 Write `tests/unit/server/auth/sessions.test.ts`, then the session store (DynamoDB and memory,
  chosen like `src/server/limits/counters.ts` does): create (random 256-bit ID, stores only its SHA-256,
  `SESSIONS` index item), get, touch (`lastSeenAt` at most once a minute), end, list (all, by `sub`),
  idle and absolute expiry per role (admin 30 min / 8 h, guest 1 h / 8 h), `validAfter`, refresh when
  the access token is within 2 minutes of expiry, refresh failure or reuse of a rotated refresh token →
  session ended.
- [ ] T023 [P] Cookie helpers in `src/server/auth/sessions.ts`: `__Host-session` (`HttpOnly; Secure;
  SameSite=Strict; Path=/`, no `Domain`) and `__Host-auth-tx` (encrypted, 10 min, `SameSite=Lax`);
  tests assert every attribute and that cookie values never reach `src/server/log.ts` output
  (redaction test).
- [ ] T024 Wire sessions and tokens into `policy.ts` (T013 dependencies) and add tests for: ended
  session, idle-expired, absolute-expired, before `validAfter`, refresh success, refresh failure.
- [ ] T025 Gates and commit `feat(identity-core): token verification and server-side sessions (T020-T024)`.

### Milestone M4: Sign-in, sign-out, users, audit, alerts (epic/identity-core) [US1, US2]

- [ ] T030 [US1] Write tests, then `src/server/auth/cognito.ts`: authorize URL (code, S256, `state`,
  `nonce`, scopes `openid email`), token exchange with the client secret (from SSM in real mode), token
  revocation, and guest-pool admin calls (`AdminCreateUser` with the Q5 invitation method,
  `AdminAddUserToGroup` to `guest` only, `AdminDisableUser`, `AdminEnableUser`, `AdminDeleteUser`,
  `AdminUserGlobalSignOut`, `AdminGetUser`). There is no function that adds a user to `admin`. Fake
  mode routes everything to the fake IdP.
- [ ] T031 [US1] Write tests, then `src/server/auth/audit.ts`: append-only writer (`AUDIT#<yyyy-mm>` and
  `AUDITBY#<sub>`, `attribute_not_exists`, TTL 1 year), reader for admins, guest projection of own
  entries; actions listed in plan.md data model; `detail` is size-limited and never holds tokens,
  cookies or emails of other users.
- [ ] T032 [US1] [P] Write tests, then `src/server/auth/alerts.ts`: SNS publish (memory in fake mode)
  for admin sign-in and guest sign-in (time, role, coarse location, browser family; no IP, no token).
  A failed publish is logged and audited but never blocks the sign-in.
- [ ] T033 [US1] Write tests (fake IdP), then `src/app/api/dashboard/auth/login/route.ts` and
  `.../callback/route.ts` per plan.md "Sign-in flow": rate kind `auth`; `state`/`nonce`/PKCE checked;
  role derived; guests checked against `USER#<sub>` (status active or invited, not expired) and moved
  `invited → active` on first sign-in; session created; audit `auth.signin` or `auth.signin.denied`
  (with reason); alert; redirect to the validated `returnTo`. Read
  `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/route.md` and
  `.../04-functions/cookies.md` first.
- [ ] T034 [US1] Write tests, then `POST /api/dashboard/v1/auth/logout` and `.../logout-all`
  (`self:signout`, CSRF): revoke refresh token, end session(s), set `validAfter`, global sign-out at
  Cognito, clear cookies, audit.
- [ ] T035 [US2] Write tests, then `src/server/auth/users.ts`: user records (`USER#<sub>`, `USERS` index),
  create guest (expiry 1 to `GUEST_MAX_DAYS`, default `GUEST_DEFAULT_DAYS`, email validated and
  normalised, duplicates rejected), extend (new expiry ≤ max from now), revoke (status `revoked`,
  `validAfter = now`, Cognito disable + global sign-out, sessions ended), delete (Cognito delete, record
  removed, audit kept), status derivation (`expired` when `expiresAt` has passed), guest projection.
- [ ] T036 [US2] Write tests, then the user and session API routes from plan.md "API contract"
  (`/api/dashboard/v1/me`, `/me/sessions`, `/me/audit`, `/users`, `/users/guests…`, `/sessions…`,
  `/audit`), each starting with `requirePrincipal`, zod-validating params and bodies, and returning
  projections by role.
- [ ] T037 Gates and commit `feat(identity-core): sign-in, sign-out, guest lifecycle, audit, alerts (T030-T036)`.

### Milestone M5: Dashboard shell and pages (epic/identity-core) [US1, US2]

- [ ] T038 [US1] Add `/dashboard/:path*` to the `src/proxy.ts` matcher (array with the existing
  `/projects/:slug`; it must stay a literal): no `__Host-session` cookie → redirect to sign-in; otherwise
  pass through. Unit test; the existing not-found e2e stays green. Read
  `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md` first.
- [ ] T039 [US1] [US2] Pages, each with a Playwright smoke test and axe scan (`tests/e2e/dashboard.smoke.spec.ts`),
  following `node_modules/next/dist/docs/01-app/02-guides/authentication-with-cache-components.md`:
  `/dashboard/sign-in` (two choices: admin, guest invite), `/dashboard` layout (principal, nav showing
  only permitted sections, sign-out) and home, `/dashboard/me` (profile, own sessions with "end",
  own audit), `/dashboard/users` (admin: list, create guest with expiry, extend, revoke, delete with
  confirmation), `/dashboard/sessions` (admin: all sessions, end any), `/dashboard/audit` (admin,
  paginated). Client components live in `src/app/dashboard/_components/` and call one API helper
  (`src/app/dashboard/_components/api.ts`) that adds the body hash (T005) and `x-dashboard-request`.
  One of them exports the marker `__dashboard_bundle_marker__`.
- [ ] T039a Gates and commit `feat(identity-core): dashboard shell, users, sessions and audit pages (T038-T039a)`.

### Milestone M6: Proof (epic/identity-core)

- [ ] T040 Write `tests/unit/auth-matrix.test.ts`: every route-registry entry × every principal fixture
  (anonymous; admin; active guest; invited guest; expired guest; revoked guest; deleted guest;
  guest-pool token with forged `admin` group; token from an unknown pool; tampered signature; expired
  access token with failed refresh; ended session; idle-expired session; session before `validAfter`).
  Expected status computed from `ROLE_PERMISSIONS` (401 / 403 / 2xx; 404 with `DASHBOARD_ENABLED`
  unset). Also: every non-admin 2xx body is checked against the forbidden-key list (money, AWS
  identifiers, other users' emails, IPs, tokens) and every state-changing method without CSRF headers
  → 403. Phase 2 and 3 add their routes and the PAT fixture to the same table.
- [ ] T041 [P] Write `tests/unit/server/auth/guest-projections.test.ts`: walks every exported guest zod
  projection and fails on any forbidden key (SC-002).
- [ ] T042 [P] Write `tests/e2e/dashboard-bundle-leak.spec.ts`: for every public page in `NAV_ITEMS`
  plus a case study, collect the script URLs it loads, fetch them, assert none contains
  `__dashboard_bundle_marker__`; and `document.cookie` on the dashboard never shows the session (SC-003).
- [ ] T043 [P] Write `tests/e2e/dashboard-flows.spec.ts` (fake IdP): admin signs in, creates a guest
  (expiry 1 day), signs out; guest signs in, sees the shell, gets refused on `/dashboard/users` and on a
  direct API call; admin revokes the guest; the guest's next request is rejected (SC-004); sessions page
  ends a session; cross-origin POST is refused.
- [ ] T044 [P] Lint rule (in `eslint.config.mjs`, with a test in `tests/unit/lint/`): files outside
  `src/app/dashboard/**`, `src/app/api/dashboard/**` and `src/server/auth/**` may not import from
  `src/server/auth/**` or `src/app/dashboard/**`; `dangerouslySetInnerHTML` is banned under `src/app/dashboard/**`.
- [ ] T045 Update `README.md` (dashboard section: how to run with the fake IdP) and the Architecture
  page content only if Mauricio approves wording (content-suggester flow); otherwise leave a note.
- [ ] T046 Gates (all unit, all e2e), then code-reviewer and clean-code-reviewer on the epic diff,
  commit `test(identity-core): authorization matrix, projection, bundle-leak and flow tests (T040-T045)`,
  push and open the PR into `main`.

---

### Milestone I1: Identity infrastructure (epic/identity-infra)

CDK code and assertion tests only. Read `infra/lib/portfolio-stack.ts` and its tests first; follow
their patterns (scoped ARNs, comments that say why).

- [ ] T050 Write assertion tests, then `infra/lib/identity.ts`: an `Identity` construct with the admin
  pool (self-signup off, MFA required with passkey and TOTP, no SMS, Essentials tier, deletion
  protection, RETAIN, group `admin`) and the guest pool (self-signup off, MFA optional, email one-time
  code sign-in, Essentials, group `guest`), one confidential app client per pool (authorization code
  only, PKCE, `openid email`, callback and sign-out URLs from `siteUrl`, access and ID token 15 min,
  refresh 8 h with rotation, token revocation on, `preventUserExistenceErrors`), and a managed-login
  prefix domain per pool. *Verify* each Cognito property name against the installed `aws-cdk-lib`
  version; where CDK lacks a property (passkeys, choice-based sign-in, rotation), use the L1
  `CfnUserPool`/`CfnUserPoolClient` override and say why in a comment. Depends on spec Q3 to Q6.
- [ ] T051 Write assertion tests, then `DashboardFunction` in `portfolio-stack.ts`: same code asset and
  layer as `ServerFunction`; environment = public environment minus the assistant settings and the
  Anthropic key parameter, plus `DASHBOARD_ENABLED=1` and the Cognito/session/alert variables; own log
  group (30 days); no reserved concurrency; function URL with `AWS_IAM`.
- [ ] T052 Write assertion tests, then the dashboard role statements (plan.md "IAM"): DynamoDB with
  `dynamodb:LeadingKeys` conditions; `DeleteItem` only on session keys; no audit deletes; Cognito admin
  actions on the guest pool ARN only, `AdminUserGlobalSignOut` on the admin pool ARN; `ssm:GetParameter`
  on the named parameters only; `sns:Publish` on the topic only. Assert no `*` resource anywhere.
- [ ] T053 Write assertion tests, then an explicit Deny on `ServerFunction` for the private key prefixes
  (`dynamodb:LeadingKeys`), and assert `ServerFunction` has no Cognito, SNS or new SSM permissions.
- [ ] T054 Write assertion tests, then CloudFront: OAC origin for the dashboard function URL; behaviors
  `/api/dashboard/*` (before `/api/*`; assert the order) and `/dashboard*` with `CACHING_DISABLED`, the
  dashboard origin request policy (cookies allow-list `__Host-session`, `__Host-auth-tx`; all query
  strings; headers `CloudFront-Viewer-Address`, `CloudFront-Viewer-Country`, `CloudFront-Viewer-City`,
  `x-dashboard-request`, `x-dashboard-token`, `Origin`); assert the existing pages and `/api/*`
  policies still forward no cookies.
- [ ] T055 Write assertion tests, then the SNS topic `portfolio-alerts` with an email subscription to
  `budgetAlertEmail`.
- [ ] T056 Write unit tests, then `jobs/guest-cleanup.ts` (plain Lambda handler, no Next.js): list
  guests past expiry → disable in Cognito, global sign-out, mark `expired`, audit; past the grace
  period → delete user and record, audit. Idempotent. Reuses `src/server/auth/users.ts` and
  `audit.ts` (no copies). Bundle it in `scripts/package-lambda.ts` (or a sibling script) as its own zip.
- [ ] T057 Write assertion tests, then `JobsFunction` (Node 22, arm64, 128 MB, 60 s, own log group) with
  its own role (Cognito disable/delete/sign-out/list on the guest pool; DynamoDB as T052 minus session
  deletes) and an EventBridge Scheduler daily schedule invoking it.
- [ ] T058 Write assertion tests, then the CloudFront response headers policy (001 T105): HSTS,
  `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `frame-ancestors 'none'`, a
  static-compatible CSP for pages (*verify* what Next 16 inline scripts need; read
  `node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md`), attached to every
  behavior. The dashboard's nonce-based CSP is set by the app (T062).
- [ ] T059 Assert both functions run with `AWS_MODE=real` (the fake IdP can't start there) and that the
  public function has no `DASHBOARD_ENABLED`.
- [ ] T060 Owner quickstart in `specs/002-admin-dashboard/quickstart.md`: create the SSM parameters (the
  two client secrets copied from Cognito, a random 32-byte session key), confirm the SNS subscription,
  create the admin user and add it to `admin`, enrol a passkey and a TOTP backup, `cdk diff`, deploy,
  smoke-test sign-in, create and revoke a test guest. List every *verify* item from research R1.
- [ ] T061 Gates (`npm run typecheck` includes `tsc -p infra`, infra tests), reviewers, commit
  `feat(identity-infra): Cognito pools, dashboard and jobs functions, routing, IAM, alerts (T050-T060)`.
  Stop: Mauricio deploys.

### Milestone I2: Dashboard CSP (epic/identity-core, after T058)

- [ ] T062 Test first (e2e header assertions), then a nonce-based CSP for `/dashboard` responses in
  `src/proxy.ts` per the Next CSP guide (`default-src 'self'`, `script-src 'self' 'nonce-…'
  'strict-dynamic'`, `form-action 'self'` plus the two Cognito domains, `frame-ancestors 'none'`,
  no third-party origins), plus `Permissions-Policy` minimal. Tick 001 T105 together with T058.

---

## Phase 2: AWS metrics dashboard (outline, epic/metrics-dashboard)

Detailed when Phase 1 is merged. Planned milestones:

- M1 Permissions `metrics:read` (admin, **guest**) and `costs:read`/`costs:refresh` (admin only) in
  `permissions.ts`; registry entries; matrix rows: guest → 200 on `/api/dashboard/v1/metrics/*`, 403 on
  every `/api/dashboard/v1/costs/*`; forbidden-key scan proves no money field in any guest body.
- M2 `src/server/metrics/` (CloudWatch `GetMetricData` in us-east-2 and us-east-1 for CloudFront;
  snapshots `METRICS#…`; fake source) and `src/server/costs/` (Cost Explorer by service, daily trend,
  forecast; Budgets; `SPEND#*` counters; snapshots `COST#…`; monthly request cap 150 and 3 manual
  refreshes a day via the atomic counters; fake source). Money never leaves the `costs` module.
- M3 Jobs: hourly metrics and daily cost refresh; IAM on JobsFunction only (`cloudwatch:GetMetricData`
  and `ce:GetCostAndUsage`/`GetCostForecast` with `Resource: *`, justified in plan.md; `budgets:ViewBudget`
  on the budget ARN).
- M4 Pages `/dashboard/metrics` (admin and guest, real operational data) and `/dashboard/costs` (admin),
  reusing `LineChart` and `DataTable`; eval runs with cost columns in the admin projection only.

## Phase 3: Kanban + MCP server (outline, epic/kanban-mcp)

- M1 Data and permissions: boards (`guestVisible`, default per spec Q1: hidden; `private`), columns,
  cards (`private`), links; `kanban:read` (guest, filtered in the repository query: guest-visible boards,
  non-`private` cards, real content), `kanban:write`, `tokens:manage` (admin). Matrix rows prove hidden
  boards and `private` cards are never listed, counted or returned to guests (404 by ID).
- M2 Personal access tokens: `pf_pat_` prefix, 256-bit random, SHA-256 stored, scopes ⊆ {`kanban:read`,
  `kanban:write`}, expiry ≤ 90 days, label, last used, revoke; accepted only in `x-dashboard-token`
  (research R5); `Principal` token kind in the policy layer; PAT fixture in the matrix.
- M3 Board UI `/dashboard/kanban` (admin edit, guest read-only), keyboard-operable moves (Principle VI).
- M4 `mcp/kanban-server.ts` (stdio, `@modelcontextprotocol/sdk`): tools over the API, zod-validated,
  results marking card text as untrusted data; docs for registering it in Claude Code. Remote MCP over
  OAuth only if spec Q8 says so.

## Phase 4: Content editing without deploys (outline, epic/content-store, epic/content-editor)

- Store-backed content source behind `createContent`'s functions (`src/server/content/index.ts`), repo
  MDX as seed and fallback; zod on write and read; cross-file rules from `scripts/content-checks.ts`
  as a pure module shared with `npm run content:check`.
- Markdown renderer with `rehype-sanitize` and an element allow-list replacing MDX for stored bodies;
  XSS payload tests.
- Drafts, preview, publish, version history and restore; optimistic concurrency.
- Public reads at request time; proxy slug check and sitemap read the published index; publish
  invalidates the changed paths in CloudFront from the dashboard role
  (`cloudfront:CreateInvalidation` on the distribution ARN); PITR on the table.
- Import and export commands; the content-suggester agent's workflow updated.
- Later: guardrail examples, assistant settings within ceilings, CV PDF upload (and stop `DeployCv`
  from overwriting it), images.

---

## Dependencies and order

- M1 → M2 → M3 → M4 → M5 → M6 in `epic/identity-core`.
- `epic/identity-infra` can start after T001 (env names) and runs alongside M2 to M5; T062 needs T058.
- Nothing in Phase 2 to 4 starts before Phase 1 is merged and deployed by Mauricio.
