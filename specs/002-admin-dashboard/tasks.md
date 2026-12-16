# Tasks: Private API and Admin Area (stages 1 and 2)

**Input**: [plan.md](./plan.md), [research.md](./research.md), [data-model.md](./data-model.md),
[contracts/api-stages-1-2.md](./contracts/api-stages-1-2.md), [quickstart.md](./quickstart.md).

**Format**: `- [ ] T### [P?] Description (covers) → verified by`. `[P]` means it can be done in
parallel with the other `[P]` tasks of the same PR. Each `### PR` heading is one pull request.
**Owner** marks a step only the repository owner can do.

---

## Stage 1: server and delivery path

Goal: an empty NestJS server answers through the real CloudFront distribution, deployed by its own
workflow and role; open question H settled by a deployed check. No security features yet.

### PR 1.1: API workspace and placeholder server

- [ ] T001 Amend the constitution's technology section to add "NestJS for the private API in `api/`" (version bump, sync report); add `api` to the root `workspaces` (constitution VIII) → review
- [ ] T002 Create `api/` with `package.json`, strict `tsconfig.json`, ESLint config, Vitest config and `api/.env.example` (`PORT`, `COMMIT`) (FR-001) → `npm run --workspace api lint` and `typecheck` pass
- [ ] T003 `api/src/main.ts` and `app.module.ts`: Express platform, port from `PORT`, `x-powered-by` off, JSON body limit 100 KB, graceful shutdown (FR-001) → unit test boots the app with `@nestjs/testing`
- [ ] T004 [P] `GET /api/health` returning only status and a 7-character commit (FR-005) → unit test asserts the exact body keys
- [ ] T005 [P] Placeholder endpoints of the contract with a zod validation pipe (unknown fields and oversize bodies rejected) (FR-037) → unit tests: valid → 200; unknown field → 400; 101 KB → 413
- [ ] T006 [P] A response interceptor adding `Cache-Control: private, no-store`, `X-Robots-Tag` and `Referrer-Policy` to every API response, and no CORS (FR-004, FR-036 no CORS part) → unit test over every route checks the headers and the absence of `Access-Control-*`

### PR 1.2: API CI

- [ ] T007 `.github/workflows/api-ci.yml`: on pull requests and pushes that change `api/**`, `package-lock.json` or the workflow; also `workflow_call`; `contents: read` only; Actions pinned to SHAs; `npm ci`, lint, type check, test (FR-013 checks, SR-11) → the workflow runs on this PR; a docs-only PR doesn't trigger it
- [ ] T008 Keep the site's lint, type check, Vitest, `package:lambda` and Playwright from picking up `api/` (ignore paths, `tsconfig` excludes) → site CI green and unchanged in duration; the site's `package:lambda` guard test fails if `api/` appears in the site zip

### PR 1.3: Lambda packaging

- [ ] T009 `api/scripts/package-lambda.ts`: `nest build`, stage `dist/` with production dependencies only, a start script for the Lambda Web Adapter (`AWS_LWA_PORT`), write `infra/.build/api.zip`; refuse to package `test/`, `src/`, `.env*` (FR-001) → unit test of the guard; the zip lists no forbidden paths
- [ ] T010 Smoke test the package in `api-ci.yml`: run the staged server, `curl` health and the placeholder routes → CI step passes

### PR 1.4: API stack

- [ ] T011 `infra/bin/api.ts` and `infra/lib/api-stack.ts`: the API function (Node 22, arm64, 512 MB, Web Adapter layer, `COMMIT` env), role under IAM path `/portfolio-api/`, log group with 30-day retention, tag `project=portfolio-api` on every resource (FR-010, FR-056 retention) → CDK assertions
- [ ] T012 Origin access per open question H option (a). Read the current CloudFront documentation for the Lambda origin with OAC signing mode `always-amz-auth`, and record in research.md exactly which resource it needs (function URL or function) and which permission. Grant invoke only to the distribution ID from context `distributionId` (FR-011, SR-16) → CDK assertions on the auth type and the permission's source ARN
- [ ] T013 [P] `reservedConcurrency` context, default 0 until the quota is raised; output `ApiOriginDomain` (FR-067) → CDK assertions for 0 and for a set value
- [ ] T014 [P] CDK assertion tests: no `*` action, resources named, role path, retention, tags, outputs (SR-08 for this stack) → `npm test --prefix infra`

### PR 1.5: Deploy separation

- [ ] T015 `infra/bin/api-bootstrap.ts` and `lib/api-bootstrap-stack.ts`: the `papi` execution policy (allow list of research R4) and the guardrail deny policy for the default bootstrap; check which create actions allow tag conditions and record it in research R4 (FR-014) → CDK assertions: allow list has only the named services; the deny covers DSQL, KMS key administration, Cognito, IAM under `/portfolio-api/` and the `ApiStack` stack
- [ ] T016 `GithubDeployStack`: add the API deploy role, trusted only by `<OIDC subject prefix>:environment:AWS deploy API`, allowed only `sts:AssumeRole` on the four `cdk-papi-*` roles; 1-hour sessions; output `ApiDeployRoleArn` (FR-013, FR-014, SR-11) → CDK assertions on the trust condition and the policy
- [ ] T017 Extend the existing environment-name test so each workflow's `environment:` matches its role's trust subject (SR-11) → infra test
- [ ] T018 `docs/deploy-api.md`: the bootstrap commands, the guardrail re-bootstrap command, and the one-time negative check (from the site's deploy chain, `cdk deploy ApiStack` is denied) → **Owner** runs the check and records the result in the PR

### PR 1.6: Site routes to the API

- [ ] T019 `bin/portfolio.ts` reads `apiOriginDomain` context; `portfolio-stack.ts` adds the API origin and the four behaviors `/api/v1/*`, `/api/auth/*`, `/api/mcp/*`, `/api/health` ahead of `/api/*`, only when the value is set (FR-010, FR-014) → CDK assertions with and without the value
- [ ] T020 API behaviors' policies: caching disabled (or a zero-TTL cache policy that includes `Authorization`, if T012's documentation requires it for option (a)); origin request policy forwarding all cookies, `Origin`, `Content-Type`, `Accept`, `X-CSRF-Token`, `Mcp-Protocol-Version`, never `Host`; `/api/*` and its policy unchanged (FR-012, SR-04) → CDK assertions on order, origins, TTLs, header lists; the existing `/api/chat` assertions still pass
- [ ] T021 `deploy.yml` passes `-c "apiOriginDomain=$API_ORIGIN_DOMAIN"` from a repository variable; `docs/deploy.md` lists it as optional → workflow lint; site deploy without the variable is unchanged

### PR 1.7: API deploy workflow

- [ ] T022 `.github/workflows/deploy-api.yml`: manual start only, `main` only, calls `api-ci.yml`, a build job with no `id-token` that uploads `api.zip`, a deploy job in environment `AWS deploy API` with `id-token: write` running `cdk deploy ApiStack --app "npx tsx bin/api.ts"`; concurrency group `deploy-api`; SHA pins (FR-013, SR-11) → workflow lint; the SHA-pin check covers it
- [ ] T023 `docs/deploy-api.md`: setup, the GitHub environment and its secret and variables, rollback, and what never to do (no long-lived keys) → review

### PR 1.8: The deployed origin check (open question H)

- [ ] T024 `scripts/check-api-origin.ts` and `npm run check:api-origin` (research R12). Checks via CloudFront:
  - health → 200 with only status and commit;
  - `POST /api/v1/placeholder/echo` with a JSON body → byte count echoed;
  - the same with `Authorization: Bearer check` → `authorizationHeaderPresent: true`;
  - the same for `GET /api/v1/placeholder` with the header;
  - `/api/chat` answers as before;
  - response headers carry no-store and `X-Cache` is never `Hit`.
  Directly to the origin: refused (FR-011, FR-012, SR-04, SR-16) → unit test of the script against a local fake server.
- [ ] T025 **Owner** deploys (quickstart stage 1 steps 1 to 7) and runs the check; record the output and the cold-start time in the PR; mark open question H decided in spec.md; remove the `authorizationHeaderPresent` field → all rows `ok`

### PR 1.9: Fallback H(b), only if T025 fails for option (a)

- [ ] T026 Secrets Manager secret `portfolio-api/origin-secret` (generated) in `ApiStack`; the site stack adds it as a CloudFront custom origin header on the API origin; function URL auth `NONE` (FR-011) → CDK assertions; the value never appears in a template output
- [ ] T027 A Nest middleware that checks the origin header first, in constant time, before any other work or database call; the header is redacted from logs (FR-011, SR-16, SR-23) → unit tests: missing or wrong → 403 with no other code run
- [ ] T028 Re-run T024; document rotation in `docs/deploy-api.md` → all rows `ok`, direct request without the header → 403

### Stage 1 exit

- [ ] API CI green, only for `api/` changes; site CI unchanged
- [ ] Both CDK apps synthesise; all CDK assertions pass
- [ ] API deployed only through `deploy-api.yml`, its environment and role; site deploy unchanged
- [ ] T025 (or T028) check output all `ok`, recorded in its PR
- [ ] Open question H decided in spec.md
- [ ] Cold-start baseline recorded
- [ ] Guardrail attached and the negative check recorded (T018)

---

## Stage 2: Cognito and the security layer

Goal: sign-in, sessions and the guard work end to end on the placeholder endpoints; every in-scope
security requirement passes locally and on the deployed stack. Then stop for review.

### PR 2.1: Database and migrations

- [ ] T030 Record the decisions for open questions H and J in spec.md; confirm DSQL's syntax for mapping a database role to an IAM role and note it in research R10 → review
- [ ] T031 `ApiStack`: DSQL cluster (us-east-2, deletion protection), API role gets `dsql:DbConnect` on it; `GithubDeployStack`: migration role trusted only by environment `AWS migrate API`, allowed `dsql:DbConnectAdmin` on clusters tagged `project=portfolio-api` (FR-015, FR-050, FR-051, SR-08) → CDK assertions: API role has no `DbConnectAdmin`; migration role has nothing else
- [ ] T032 `api/src/db/`: connection with `DsqlSigner`, TLS with certificate verification, one connection per instance replaced before 55 minutes, bounded retry on `40001` (FR-051, FR-054) → unit tests with a fake driver: token renewed, retry stops after the bound
- [ ] T033 Migration runner: one DDL per transaction, `schema_migrations` with UUID keys, idempotent (FR-015) → integration test on local PostgreSQL: rerun applies nothing
- [ ] T034 `deploy-api.yml`: a migration job after the stack deploy, in environment `AWS migrate API`, assuming the migration role (FR-015) → workflow lint; **Owner** creates the environment and secret

### PR 2.2: Schema and grants

- [ ] T035 Migrations for `sessions`, `sign_in_requests`, `audit_entries` as in data-model.md (FR-026, FR-027, FR-053) → integration test of the schema
- [ ] T036 Migration creating the database role `api` mapped to the API's IAM role, with the grants of research R10 (FR-052) → integration test: grants as listed
- [ ] T037 Integration test: as `api`, `UPDATE` and `DELETE` on `audit_entries` fail (SR-14) → test

### PR 2.3: Encryption

- [ ] T038 `ApiStack`: KMS key with rotation on, alias `alias/portfolio-api`; key policy: account administration, and `kms:Encrypt`/`kms:Decrypt` only for the API role with a required encryption context (FR-024, SR-08) → CDK assertions on the key policy
- [ ] T039 `api/src/crypto/`: encrypt and decrypt with the encryption context `{ purpose, sessionId }` (FR-024) → unit tests with a fake KMS: a ciphertext from one session doesn't decrypt for another

### PR 2.4: Cognito

- [ ] T040 Confirm in current AWS documentation and pricing: the pool tier needed for managed login and passkeys, its free monthly active users, the minimum refresh token lifetime, refresh token rotation; record in research R6 (SC-005) → review
- [ ] T041 `ApiStack`: user pool (self-signup off, email sign-in, MFA required TOTP, prevent user existence errors, deletion protection), group `admin`, managed login domain (FR-020, FR-021, SR-10) → CDK assertions on MFA, self-signup and the group
- [ ] T042 App clients: production and local, public with PKCE, no secret, exact callback and sign-out URLs from context, scopes `openid email`, lifetimes per research R6 (FR-022) → CDK assertions: no localhost URL on the production client; no client secret

### PR 2.5: Sign-in flow and sessions

- [ ] T043 `api/src/auth/cognito.ts`: authorize URL, token exchange and revoke with `fetch`; access token verification with `jose` (FR-031) → unit tests with a local JWKS: wrong issuer, wrong client, `token_use=id`, `alg: none`, expired beyond 60 s, unknown `kid` refetched at most once a minute (SR-06)
- [ ] T044 `GET /api/auth/login` (FR-023) → tests: absolute, `//` and non-`/admin` `returnTo` become `/admin`; the sign-in cookie is set with the right attributes (SR-19)
- [ ] T045 `GET /api/auth/callback`: state checks, exchange, verification, `admin` required, new session (an old session cookie presented is revoked), ID and access tokens discarded after reading role and email, cookies, redirect (FR-023 to FR-025, FR-027) → tests: reused, expired, foreign or unbound state rejected; non-admin rejected; session ID differs from any earlier one; no token in the response or the redirect URL (SR-19, SR-03)
- [ ] T046 `api/src/sessions/`: lookup by hash, idle and absolute checks, last-seen at most once a minute, one refresher elected by a conditional update, refresh verifies the new access token and updates the role, failure revokes (FR-025, FR-026, FR-027) → fake-clock tests: 31 minutes idle → 401; 8 hours → 401; two concurrent requests → one Cognito refresh call (SR-17)
- [ ] T047 `GET /api/auth/session` and `POST /api/auth/logout` (FR-025) → tests: after logout the old cookie → 401; Cognito revoke called once; cookies cleared (US1 scenario 5, SR-17)
- [ ] T048 Cleanup of expired sessions and sign-in requests, at most once an hour → unit test

### PR 2.6: Guard, permissions and CSRF

- [ ] T049 Credential classifier: cookie, bearer or none; per route group rules (FR-036) → tests: cookie on `/api/mcp/*` → 400; bearer on `/api/v1/*` → 400; both → 400 (SR-21, partial)
- [ ] T050 Global guard, deny by default, `@Public()` and `@RequirePermission()`, the role-to-permission table (FR-030, FR-033, FR-034) → unit tests
- [ ] T051 `npm run --workspace api test:routes`: enumerate every registered route; fail if one has neither a permission nor the public marker; run in `api-ci.yml` (FR-033, SC-001) → a fixture route without a marker makes it fail
- [ ] T052 CSRF and `Origin` check on cookie-authenticated writes (FR-036) → tests: no header → 403; wrong value → 403; wrong `Origin` → 403; valid → 200 (SR-02)
- [ ] T053 Placeholder routes declare `placeholder:read` and `placeholder:write`; `/api/mcp/placeholder` answers 401 to any bearer until tokens exist → tests
- [ ] T054 Access-control matrix over every route: anonymous, expired, idle, revoked, wrong credential kind, and a test-only permission no role holds; plus: 100 requests with no credentials make no database call (FR-030, SR-05, SR-23) → test

### PR 2.7: Errors, audit and logs

- [ ] T055 Exception filter: generic error bodies; same status and body for unknown and forbidden resources (FR-038, FR-039) → tests: a forced database error returns `{"error":"internal"}` with no detail (SR-15)
- [ ] T056 Audit writer used inside the same transaction as sign-in, sign-out, revocation and refresh failure (FR-053) → test: when the audit insert fails, the session change rolls back (SR-14)
- [ ] T057 Structured JSON logger with redaction of the credential header, cookies, `Set-Cookie`, `/api/auth/*` query strings, tokens and bodies; client IP stored only as a keyed hash; rejected requests logged here (FR-053, FR-056) → test: a request with a cookie, a bearer, an auth `code` and a body goes through the logger and none appears (SR-03)
- [ ] T058 CDK assertion: API log retention 30 days; no CloudFront access logging enabled without query-string and cookie exclusion (FR-056) → test

### PR 2.8: Site security headers and the `/admin` shell

- [ ] T059 CSP measurement (research R11): read the Next.js CSP guide in `node_modules/next/dist/docs/`, build, list inline scripts per page. **Stop and report** if no single cacheable strict policy fits; otherwise record the policy (FR-006) → measurement in the PR
- [ ] T060 Site-wide security headers: CSP of T059, `frame-ancestors 'none'`, `base-uri 'none'`, `form-action 'self'` plus the Cognito domain, through a CloudFront response headers policy or `next.config.ts` (FR-006) → e2e: headers on a public page, `/admin` and an API path (SR-01)
- [ ] T061 `src/app/admin/page.tsx` and `src/app/admin/signed-out/page.tsx`: a static shell that calls `GET /api/auth/session`, redirects to `/api/auth/login` on 401, shows the email and a sign-out button (logout with the CSRF header, then Cognito's logout URL) (FR-002) → Playwright smoke with the API mocked, axe check; e2e: `document.cookie` holds no session ID (SR-01)
- [ ] T062 `next.config.ts`: `/admin/:path*` headers after the catch-all: `private, no-store`, `noindex, nofollow`, `no-referrer`; `/admin` absent from sitemap, navigation and `robots.txt` (FR-003, FR-004) → e2e (SR-04, SR-18)
- [ ] T063 Site stack: `/admin*` behavior to the Next.js origin with caching disabled and the policy of FR-012 (FR-012) → CDK assertions (SR-04)
- [ ] T064 CDK assertions: public behaviors and `/api/chat` forward no cookies; response headers policy attached to every behavior (FR-012, FR-006) → test

### PR 2.9: Deployed security check

- [ ] T065 `scripts/check-security.ts` and `npm run check:security` (research R12): every deployed row of the list below → unit test against a local fake
- [ ] T066 Set the API's reserved concurrency once the quota is granted (FR-067) → CDK assertion; **Owner** deploys
- [ ] T067 **Owner** runs quickstart stage 2 and the check; record results in the PR → all rows `ok`

### Stage 2 exit

#### Security verification list

| SR | In stage 2 | Verified by |
|---|---|---|
| SR-01 | yes | T060 header e2e, T061 cookie e2e, T065 deployed headers |
| SR-02 | yes | T052 tests; T065 deployed: write without CSRF → 403 |
| SR-03 | yes | T045, T057 tests; CI grep of test logs for `code=` and cookie values |
| SR-04 | yes | T020, T063 CDK; T062 e2e; T065 deployed `X-Cache` never `Hit` |
| SR-05 | yes | T054 matrix; T051 route check |
| SR-06 | yes | T043 tests |
| SR-07 | deferred | personal access tokens are not planned yet |
| SR-08 | yes | T014, T015, T016, T031, T038 CDK; T018 negative check |
| SR-09 | yes | T005 strict schemas; parameterised queries in T032–T036; a lint rule bans raw SQL outside `api/src/db/migrations` (added in T033) |
| SR-10 | partly | T041 MFA, T066 concurrency; the malformed-token fast path comes with tokens |
| SR-11 | yes | T007, T022 SHA pins; T016, T017, T031 trust subjects |
| SR-12 | yes | secret scanning and push protection on (**Owner** confirms in settings); gitleaks job in `api-ci.yml` (T007) |
| SR-13 | deferred | no stored user text or MCP tools yet |
| SR-14 | yes | T037, T056 tests |
| SR-15 | yes | T055 tests |
| SR-16 | yes | T024/T028 deployed direct-origin check |
| SR-17 | yes | T046, T047 fake-clock tests; T065 deployed: old cookie after sign-out → 401 |
| SR-18 | yes | T062 e2e |
| SR-19 | yes | T044, T045 tests |
| SR-20 | deferred | no MCP tools yet |
| SR-21 | partly | T049 tests (cookie on MCP, bearer on v1, both); the token-only path comes with tokens |
| SR-22 | deferred | no salary data yet |
| SR-23 | yes | T054 no-DB-call test; T027 if H(b) |

#### Checklist

- [ ] Every "yes" row passes locally and in the deployed check
- [ ] SC-001 holds for the placeholder routes; SC-002 and SC-003 hold
- [ ] Sign-in, the `/admin` shell, sign-out and idle expiry tried by hand on the deployed site
- [ ] **Stop for review.** No feature work is planned before this review.

---

## Not planned yet

Kanban (US2), Kanban MCP and personal access tokens (US3), job search and its MCP (US4), and their
requirements: FR-032, FR-035, FR-040 to FR-042, FR-057, FR-060 to FR-066; SR-07, SR-13, SR-20,
SR-22 and the rest of SR-10 and SR-21; SC-004 and SC-005. Planned after the stage 2 review.

## Dependencies

- Stage 1 PRs merge in order 1.1 → 1.8; 1.2 and 1.3 can swap; 1.9 only if 1.8 fails.
- Stage 2 needs stage 1's exit. PRs 2.1 → 2.2 → 2.5 in order; 2.3 and 2.4 can run alongside 2.2;
  2.6 and 2.7 after 2.5; 2.8 can start after 2.4 (it needs the Cognito domain for `form-action`);
  2.9 last.
