# Implementation Plan: Private API and Admin Area (stages 1 and 2)

**Branch**: `spec/002-admin-dashboard` | **Date**: 2026-12-16 | **Spec**: [spec.md](./spec.md)

**Scope**: this plan covers only stage 1 (server and delivery path) and stage 2 (Cognito and the
security layer, proven on placeholder endpoints). Stage 2 ends with a deliberate stop for review.
Everything after it is listed under [Not planned yet](#not-planned-yet) and has no tasks.

## Summary

Stage 1 builds a minimal NestJS server in `apps/api/` with a health check and placeholder endpoints, runs
it on its own Lambda in its own CDK stack, routes four path patterns of the existing CloudFront
distribution to it, and gives it a separate deploy workflow, OIDC role and CDK bootstrap. Each
deploy chain can change only its own stack. Its exit gate is a deployed check that settles open
question H: a POST with a body and a request with a bearer `Authorization` header both reach the API
through CloudFront, and a direct request to the origin is refused.

Stage 2 adds:
- the Cognito user pool and the sign-in flow under `/api/auth/*`;
- server-side sessions in Aurora DSQL that store no Cognito token;
- the deny-by-default guard with per-route permissions, and CSRF;
- security headers and CSP, and log redaction;
- sign-out, and a hidden `/admin` shell that shows only the signed-in state.

Every in-scope security requirement is then proven against the placeholder endpoints, locally and on
the deployed stack.

## Technical Context

**Language/Version**: TypeScript 5 (strict), Node.js 22 on Lambda (arm64), like the site.
**Primary Dependencies**:
- NestJS 12 (`@nestjs/core`, `@nestjs/common`, `@nestjs/platform-express`, `reflect-metadata`,
  `rxjs`);
- zod for validation (constitution II);
- stage 2 adds `jose`, `drizzle-orm`, `pg`, and `@aws-sdk/dsql-signer`;
- `infra/` adds `cdk-nag` (dev).

Each is justified in [research.md](./research.md) R9.
**Storage**: none in stage 1. Stage 2: Aurora DSQL (single-region cluster, us-east-2) for sessions
and audit entries only.
**Testing**:
- Vitest for the API's unit tests, and the session store's tests against PGlite (PostgreSQL in
  WebAssembly, in the test process), so CI needs no database service;
- CDK assertion tests and cdk-nag in `infra/test/`;
- Playwright for the `/admin` shell;
- deployed check scripts for what only AWS can show: CloudFront routing, origin access, cookies
  through the CDN, DSQL conflicts and IAM role mapping.

**Target Platform**: AWS Lambda behind the existing CloudFront distribution, using the Lambda Web
Adapter layer as the site does.
**Project Type**: web service (`apps/api/`) plus the existing Next.js site and CDK app (`infra/`).
**Performance Goals**: SC-004 is a stage 3 goal; stage 1 records the empty server's cold start as a
baseline.
**Constraints**:
- AWS spend under $10 a month (constitution IV), and under $2 a month for the new resources
  (SC-005);
- no VPC: DSQL is reached over its public endpoint with IAM auth, so there is no NAT gateway cost;
- one Lambda concurrency pool shared with the site.

**Scale/Scope**: one admin user, personal traffic.

## Constitution Check

| Principle | Stages 1 and 2 |
|---|---|
| I. Tested features | Every task names its tests (unit, integration, CDK assertion, e2e or deployed check). The `/admin` shell gets a Playwright smoke test. The API has its own CI workflow, and no test is skipped to merge. |
| II. Validation and secrets | Every API input goes through a zod schema in a Nest pipe, and unknown fields are rejected (FR-037). Stage 2 stores no secret anywhere: the Cognito app client is a public PKCE client (research R6), the database uses IAM tokens, sessions hold no Cognito token (open question J), and the sign-in cookie holds only one-time values (R8). If open question H falls back to option (b), its origin secret goes in Secrets Manager (constitution II). New variables are listed in `apps/api/.env.example`. |
| III. Least privilege | **API Lambda role**: `dsql:DbConnect` on its cluster; its log group; its own SSM parameters. **Migration role**: `dsql:DbConnectAdmin` on the named cluster ARN only. **Deploy chains**: each bootstrap deploy role may run CloudFormation only on its own stack, and the API's execution role may only create resources named `portfolio-api-*`, under a permissions boundary (research R4). The `*` resources that AWS requires for some create actions are listed in R4. |
| IV. Cost | New paid items: none. The origin secret is an SSM String parameter (research R14). DSQL, Lambda, Cognito (tier and free monthly active users checked in T040) and CloudWatch stay within free usage at this traffic (*verify* on the bill, SC-005). No always-on resource. |
| V. Human-approved infrastructure | Every AWS change is CDK code or a bootstrap template reviewed in a PR. The owner runs the bootstraps, the role stack and the first API deploy by hand, and starts every deploy workflow run. The manual steps are listed per stage below, in order. |
| VI. Accessibility | The `/admin` shell has semantic landmarks, a real sign-out button, keyboard focus and AA contrast, checked by axe in its smoke test. |
| VII. AI features | None in these stages. |
| VIII. Simplicity and dependencies | NestJS is a second framework next to Next.js; the spec chose it (the API owns all private features, Next.js becomes a front end). The constitution's stack section names only Next.js, so T001's PR amends it. Dependencies are justified in research R9. |

**Gate**: passes, with the constitution amendment in stage 1's first PR.

## Project Structure

### Documentation (this feature)

```text
specs/002-admin-dashboard/
├── spec.md          # what and why (FR, SR, SC)
├── plan.md          # this file
├── research.md      # decisions R1 to R12
├── data-model.md    # stage 2 tables: sessions, audit entries
├── quickstart.md    # how to run and verify each stage
├── contracts/
│   └── api-stages-1-2.md
└── tasks.md         # ordered tasks with PR boundaries
```

### Source code (repository root)

```text
apps/api/                  # new npm workspace: the NestJS API (layout: research R13)
├── src/                   # stage 2 tree below; [D] domain, [A] application, [P] port,
│   │                      # [I] inbound adapter, [O] outbound adapter, [B] bootstrap or platform
│   ├── main.ts                        [B] starts the HTTP server (stage 1)
│   ├── create-app.ts                  [B] body limit, x-powered-by off, headers, error filter, global guard, no CORS
│   ├── app.module.ts                  [B] imports the modules
│   ├── config/config.ts               [B] reads and validates settings with zod at startup; fails fast; the AWS settings all or none (`AWS_REGION` alone counts as none)
│   ├── health/health.controller.ts    plain controller (stage 1)
│   ├── placeholder/placeholder.controller.ts   plain controller (stage 1)
│   ├── shared/
│   │   ├── domain/ids.ts, encoding.ts [D] branded ID types; base64url
│   │   ├── application/ports/clock.ts, random-source.ts   [P] time; random bytes and UUIDs
│   │   └── adapters/system-clock.ts, crypto-random-source.ts   [O] node time and node:crypto
│   ├── platform/
│   │   ├── http/api-response-headers.middleware.ts   [B] no-store, noindex, no-referrer on every response
│   │   ├── http/zod-body.pipe.ts      [B] strict body validation, 400 with no detail
│   │   ├── http/error.filter.ts       [B] generic error bodies; same answer for unknown and forbidden
│   │   ├── logging/logger.ts, redact.ts, request-logger.middleware.ts   [B] structured JSON logs; removes credentials, codes, bodies, IPs
│   │   └── db/dsql-connection.ts, migrate.ts, migrations/   [O] DsqlSigner, TLS, one connection; migration runner (the 40001 retry is in authenticate-request.ts)
│   └── auth/
│       ├── domain/session.ts          [D] idle 30 min, absolute 8 h, last-seen throttle
│       ├── domain/permissions.ts      [D] role → permissions table; can(role, permission)
│       ├── domain/credential-kind.ts  [D] which credential each route group accepts
│       ├── domain/return-to.ts        [D] returnTo must start with /admin, never //
│       ├── domain/audit-entry.ts      [D] the audited actions
│       ├── application/start-sign-in.ts, complete-sign-in.ts   [A] PKCE, state, nonce; code exchange, session creation
│       ├── application/authenticate-request.ts   [A] session rules, CSRF match, last-seen, permission
│       ├── application/sign-out.ts, clean-up-sessions.ts   [A]
│       ├── application/ports/identity-provider.ts, token-verifier.ts, session-store.ts   [P]
│       ├── adapters/inbound/http/auth.controller.ts   [I] /api/auth/login, callback, session, logout
│       ├── adapters/inbound/http/session.guard.ts     [I] global guard: deny by default, credential kind, CSRF and Origin on writes
│       ├── adapters/inbound/http/csrf.ts, auth-cookies.ts, permission.decorators.ts   [I]
│       ├── adapters/inbound/http/undeclared-routes.ts   [I] lists routes with no access marker (the route check, T051)
│       ├── adapters/outbound/cognito/cognito-identity-provider.ts, jose-token-verifier.ts   [O]
│       ├── adapters/outbound/db/drizzle-session-store.ts, schema.ts   [O] hashes the session ID; session and audit rows in one transaction
│       ├── adapters/outbound/aws-auth-ports.ts, not-configured.ts   [O] the AWS adapters when every AWS setting is set; otherwise fail-closed stand-ins
│       └── auth.module.ts             [B] binds each port to its adapter
├── test/                  # mirrors src/; fakes for every port in test/fakes/
├── scripts/package-lambda.ts
├── eslint.config.mjs      # import boundaries of research R13 (T071)
├── .env.example           # every setting config.ts reads (T072)
└── package.json
infra/
├── bootstrap/site.json    # new: the default bootstrap template with the site deploy limits
├── bootstrap/api.json     # new: the `papi` bootstrap template (toolkit stack CDKToolkitApi)
├── bootstrap/base.json    # new: the unpatched template of the pinned CLI
├── scripts/write-bootstrap-templates.ts  # new: writes the three files above
├── bin/api.ts             # new CDK app for ApiStack, synthesiser qualifier `papi`
├── lib/api-stack.ts       # new: API Lambda, URL, logs; then DSQL
├── bin/auth.ts, lib/auth-stack.ts  # new: Cognito pool and clients, a CDK app of its own (R6)
├── lib/portfolio-stack.ts # changed: API behaviors with the origin secret, /admin behavior, CSP headers
├── lib/github-api-deploy-stack.ts  # new: API deploy role, then migration role
└── test/
.github/workflows/
├── api-ci.yml             # new: every pull request; typecheck, lint, tests, build
└── deploy-api.yml         # new: separate API deploy (manual start, main or the integration branch)
tools/deploy-checks/        # deployed checks: check-api-origin.ts, check-security.ts
# secret scan: GitHub secret scanning with push protection, a repository setting (T029)
src/app/admin/             # stage 2: the static /admin shell
```

**Structure decision**: the API is its own workspace, CDK app and bootstrap. The site's build, tests
and deploy never pick it up, and neither deploy chain can update the other's stack. The site stack
keeps ownership of CloudFront (FR-014), and the two stacks exchange only deploy-time values, never
cross-stack references (research R3). Inside `apps/api/src/`, each feature module is a hexagon (ports and adapters) with a light
domain and application split; the rules and the reasons are in research R13.

## Stage 1: server and delivery path

**Goal**: an empty NestJS server answers through the real CloudFront distribution, deployed by its
own workflow, role and bootstrap, with open question H settled by a deployed check. No security
features.

**In scope**:
- FR-001, FR-004 (API response headers), FR-005, FR-010 to FR-014;
- FR-036 (no CORS headers only), FR-037 (placeholder input), FR-067 (required: the first API deploy
  waits for the quota increase).

Security requirements touched: SR-04, SR-08 (deploy chains), SR-11, SR-12 (secret scan), SR-16.

**Public `/api/chat`**: unchanged. The site stack keeps its `/api/*` behavior to the Next.js
function, and the four API patterns (`/api/v1/*`, `/api/auth/*`, `/api/mcp/*`, `/api/health`) are
added ahead of it. CloudFront matches them first, and everything else under `/api/` still reaches
Next.js exactly as today. A CDK assertion checks the order (research R2).

**Proposed PRs, in order** (tasks in [tasks.md](./tasks.md)). Every PR merges into the integration
branch `feat/api-placeholder-server` (PR #35), which merges into `main` after the whole feature is
tested:

| PR | Contents | Tasks |
|---|---|---|
| 1.1 | `api/` workspace, constitution amendment, Nest skeleton, health and fixed placeholder endpoints, unit tests | T001–T005 |
| 1.2 | API CI workflow (every PR); secret scanning with push protection, a repository setting | T007, T008, T029 |
| 1.3 | Lambda packaging and local smoke test | T009–T010 |
| 1.4 | `ApiStack` (Lambda, origin secret per H(b), logs) with CDK tests and cdk-nag | T011–T014, T026–T027 |
| 1.5 | Deploy separation: two bootstrap templates, API OIDC role, tests | T015–T018 |
| 1.6 | Site stack: the four API behaviors ahead of `/api/*`, with the origin secret header | T019–T021 |
| 1.7 | `deploy-api.yml` and `docs/deploy-api.md` | T022–T023 |
| 1.8 | Echo route and `bearerReceived`, deployed origin check (open question H); after that first deploy, the daily dependency vulnerability check | T068, T024–T025, T073 |
| 1.9 | Folded into 1.4: open question H was decided for (b) before the first deploy | T026–T028 |

**Owner's manual steps, in order** (commands in [quickstart.md](./quickstart.md)):

1. Request a Lambda concurrency quota increase for us-east-2. It takes days, and the API's first
   deploy needs it: the API must reserve its own concurrency, since its function URL is public
   (FR-067).
2. Re-bootstrap the default qualifier with `infra/bootstrap/site.json`. The site deploy role can
   then no longer act on the API's stacks. Run the site's Deploy once to confirm it still works.
3. Bootstrap the API with `infra/bootstrap/api.json`, qualifier `papi`, toolkit stack
   `CDKToolkitApi`. This creates new roles and leaves the default bootstrap's roles untouched.
4. Deploy `GithubApiDeployStack` by hand (the API deploy role), and note `ApiDeployRoleArn`.
5. In GitHub:
   - create the `AWS deploy API` environment: deployment branches `main` and `feat/api-placeholder-server`, yourself as required
     reviewer, secret `AWS_API_DEPLOY_ROLE_ARN`, variable `AWS_REGION=us-east-2`;
   - store the origin secret in SSM and set the repository variables `API_ORIGIN_SECRET_VERSION`
     and `API_RESERVED_CONCURRENCY` (quickstart.md).
6. Run the Deploy API workflow, and note the `ApiOriginDomain` output.
7. Set the repository variable `API_ORIGIN_DOMAIN`, then run the site's Deploy, which adds the API
   behaviors.
8. Run `npm run check:api-origin -- --site https://<site> --origin https://<ApiOriginDomain>`, and
   paste the result into the PR of task T025.
9. Run the negative checks of T018: each deploy chain is denied on the other's stack.

**Exit checklist**:

- [ ] API CI is green and runs only for `apps/api/` changes; secret scanning with push protection is on; site CI
      unchanged.
- [ ] Both CDK apps synthesise. CDK assertions and cdk-nag pass: behavior order, the API cache policy
      with `Authorization`, forwarded headers, origin access, roles, trust subjects, and no `*`
      actions.
- [ ] Both bootstrap templates pass their tests, and both negative checks are recorded (T018).
- [ ] Deployed check, all rows `ok` (T024 lists them), recorded in T025's PR, and open question H
      marked decided in spec.md.
- [ ] Cold-start baseline recorded.

## Stage 2: Cognito and the security layer

**Goal**: sign-in, sessions and the guard work end to end on the placeholder endpoints, and every
in-scope security requirement has a passing test, locally and on the deployed stack. Then stop.

**In scope**: FR-002 to FR-004, FR-006, FR-012 (`/admin*` behavior), FR-015, FR-020 to FR-031,
FR-033, FR-034, FR-036 to FR-039, FR-050 to FR-056 (for sessions and audit only), FR-067.

**Where sessions are stored, and why**: in Aurora DSQL, in the API stack.
- A session must be revocable on the next request, track last-seen for the 30-minute idle rule, and
  be shared by every Lambda instance, so it can't live in memory or only in a cookie.
- DSQL is the API's database from stage 3 on, so using it now means one data store, one IAM auth
  path and one migration process.
- DynamoDB was considered (research R5).

Only what sessions need enters in this stage: the cluster, the API role's `DbConnect`, the migration
role, and two tables, sessions and audit entries ([data-model.md](./data-model.md)). Sign-in
itself writes nothing until the callback succeeds. Its one-time values travel in a short-lived
HttpOnly cookie, so anonymous traffic can't cause database writes (research R8, SR-23).

**What is stored for a session** (open question J, decided: no Cognito token):
- the hash of the session ID, the user ID, the role and the display email;
- the CSRF value;
- created time, last-seen time, absolute expiry and the revoked flag.

The ID token is verified at the callback (with a `nonce`), its email is kept, and the token is
discarded. The access token is verified at the callback for the role, then discarded. The refresh
token in Cognito's response is never read. The role is fixed at sign-in.

**Personal access tokens and MCP**: not in these stages. These security requirements are deferred,
because nothing they protect exists yet:
- SR-07: leaked MCP token;
- SR-13: prompt injection through stored text;
- SR-20: MCP origin and protocol version;
- SR-22: salary.

Two are covered in part now:
- SR-10: MFA, lockout and concurrency now; the malformed-token fast path comes with tokens.
- SR-21: a cookie on `/api/mcp/*` → 400 and a bearer on `/api/v1/*` → 400 are tested now; the
  token-only path comes with tokens.

**Proposed PRs, in order**:

| PR | Contents | Tasks |
|---|---|---|
| 2.1 | Open question J recorded, DSQL cluster, migration role, connection module, migration runner and deploy step | T030–T034, T071–T072 |
| 2.2 | Schema: sessions and audit entries; database role and grants | T035–T037 |
| 2.3 | Dropped: sessions store no Cognito token, so no KMS key or encryption module (open question J) | T038–T039 (dropped) |
| 2.4 | Cognito pool, group, managed login, production and local app clients | T040–T042 |
| 2.5 | Sign-in flow: login, callback, session, logout | T043–T048 |
| 2.6 | Guard, permissions table, route-declaration test, credential kind per route group, CSRF | T049–T054 |
| 2.7 | Body validation and limit, API response headers, errors, audit of sign-in and sign-out, rejected-request logging, log redaction | T069–T070, T055–T058 |
| 2.8 | Site: security headers and CSP, `/admin` shell, cache override, `/admin*` behavior | T059–T064 |
| 2.9 | Deployed security check, reserved concurrency, verification run | T065–T067 |

The API code of 2.1 to 2.7 landed as five stacked PRs by layer (#36 to #40) instead; those rows still
hold their infrastructure, migration and deploy tasks. See "Branches and progress" in tasks.md.

**Owner's manual steps, in order**:

1. Confirm open question J before PR 2.1 merges.
2. Run Deploy API, which creates the DSQL cluster. Note `ClusterArn` and redeploy `GithubApiDeployStack` by hand, which adds the migration role. Note
   `ApiMigrateRoleArn`.
3. Create the GitHub environment `AWS migrate API`: `main` only, required reviewer, secret
   `AWS_API_MIGRATE_ROLE_ARN`.
4. Run Deploy API again and approve the migration job when it waits.
5. Deploy `PortfolioAuthStack`, create your admin user and add it to `admin` (CLI commands in
   quickstart.md), run Deploy API with the Cognito settings, then sign in at `/admin` and enrol TOTP.
6. Run the site's Deploy (CSP, `/admin` behavior and page).
7. To change the API's reserved concurrency, set `API_RESERVED_CONCURRENCY` and run Deploy API.
8. Run `npm run check:security -- --site https://<site> --origin https://<ApiOriginDomain>` and
   review the result with T067's PR.

**Exit checklist and security verification list**: see [tasks.md](./tasks.md#stage-2-exit), which
maps every in-scope SR to its test. Stage 2 ends there: **stop for review** before any feature work
is planned.

## Not planned yet

These are planned after the stage 2 review:
- Kanban (US2), Kanban MCP and personal access tokens (US3), job search and its MCP (US4);
- FR-032, FR-035, FR-040 to FR-042, FR-057 (backups and retention of feature data), FR-060 to
  FR-066;
- the deferred SRs above, and SC-004 and SC-005 measurements;
- open questions A to G and I.

## Complexity Tracking

| Addition | Why needed | Simpler alternative rejected because |
|---|---|---|
| Two customised CDK bootstrap templates in the repo | FR-014: each deploy chain may run CloudFormation only on its own stack, and the API's execution role must not reach site resources | GitHub-role conditions only: the GitHub roles call CloudFormation through the bootstrap deploy roles, so conditions on them limit nothing. A guardrail on the execution role alone: CloudFormation calls come from the deploy role. |
| A permissions boundary required on roles the API stack creates | Without it, the API's execution role could create an administrator role and hand it to a Lambda | Trusting review alone: a merged mistake would reach the site |
| Server-side sessions in a database | Revocation on the next request and idle timeout (FR-025, FR-026) | Cognito tokens in cookies: they can't be revoked or timed out when idle |
