# Implementation Plan: Private API and Admin Area (stages 1 and 2)

**Branch**: `spec/002-admin-dashboard` | **Date**: 2026-12-16 | **Spec**: [spec.md](./spec.md)

**Scope**: this plan covers only stage 1 (server and delivery path) and stage 2 (Cognito and the
security layer, proven on placeholder endpoints). Stage 2 ends with a deliberate stop for review.
Everything after it is listed under [Not planned yet](#not-planned-yet) and has no tasks.

## Summary

Stage 1 builds a minimal NestJS server in `api/` with a health check and placeholder endpoints, runs
it on its own Lambda in its own CDK stack, routes four path patterns of the existing CloudFront
distribution to it, and gives it a separate deploy workflow and OIDC role. Its exit gate is a
deployed check that settles open question H: a POST with a body and a request with an
`Authorization` header both reach the API through CloudFront, and a direct request to the origin is
refused.

Stage 2 adds the Cognito user pool, the sign-in flow under `/api/auth/*`, server-side sessions in
Aurora DSQL with KMS-encrypted refresh tokens, the deny-by-default guard with per-route permissions,
CSRF, security headers and CSP, log redaction, sign-out, and a hidden `/admin` shell that shows only
the signed-in state. Every in-scope security requirement is then proven against the placeholder
endpoints, locally and on the deployed stack.

## Technical Context

**Language/Version**: TypeScript 5 (strict), Node.js 22 on Lambda (arm64), like the site.
**Primary Dependencies**: NestJS 11 (`@nestjs/core`, `@nestjs/common`, `@nestjs/platform-express`,
`reflect-metadata`, `rxjs`); zod for validation (constitution II); stage 2 adds `jose` (JWKS and JWT
checks), `drizzle-orm` and `pg`, `@aws-sdk/dsql-signer`, `@aws-sdk/client-kms`. Each is justified in
[research.md](./research.md) R9.
**Storage**: none in stage 1. Stage 2: Aurora DSQL (single-region cluster, us-east-2) for sessions,
sign-in requests and audit entries only.
**Testing**: Vitest for the API's unit and integration tests (same runner as the site); CDK
assertion tests in `infra/test/`; Playwright for the `/admin` shell; a deployed check script for the
behaviour only AWS can show (CloudFront routing, origin access, cookies through the CDN).
**Target Platform**: AWS Lambda behind the existing CloudFront distribution, Lambda Web Adapter
layer as the site uses (the Nest app is a normal HTTP server on a port).
**Project Type**: web service (`api/`) plus the existing Next.js site and CDK app (`infra/`).
**Performance Goals**: SC-004 is a stage 3 goal; stage 1 records the cold-start time of the empty
server as a baseline.
**Constraints**: AWS spend under $10 a month (constitution IV) and the spec's under $2 a month for
the new resources (SC-005); no VPC (DSQL is reached over its public endpoint with IAM auth, so no
NAT gateway cost); one Lambda concurrency pool shared with the site.
**Scale/Scope**: one admin user, personal traffic.

## Constitution Check

| Principle | Stages 1 and 2 |
|---|---|
| I. Tested features | Every task names its tests (unit, CDK assertion, e2e, deployed check). The `/admin` shell gets a Playwright smoke test. The API gets its own CI workflow; no test is skipped to merge. |
| II. Validation and secrets | Every API input goes through a zod schema in a Nest pipe; unknown fields rejected (FR-037). No secrets in the repo. Stage 2 needs no stored secret: the Cognito app client is a public client using PKCE (research R6), the database uses IAM tokens, and refresh tokens are KMS-encrypted in the database. If open question H falls back to option (b), its origin secret goes in Secrets Manager (constitution II names it; SSM is not used for secrets). New variables are listed in `.env.example` and `api/.env.example`. |
| III. Least privilege | API Lambda role: `dsql:DbConnect` on its cluster, `kms:Encrypt`/`kms:Decrypt` on its key, read of its own SSM parameters, its log group. Migration role: `dsql:DbConnectAdmin` on the cluster only. Deploy roles: the API's GitHub role may assume only the API's own bootstrap roles (qualifier `papi`), whose execution policy is limited to the API stack's services (research R4). No `*` actions; the one `*` resource the CDK bootstrap needs is named in research R4. |
| IV. Cost | New paid items: a customer-managed KMS key (about $1 a month); Secrets Manager only under H(b) (about $0.40 a month). DSQL, Lambda, Cognito (tier and free monthly active users checked in T040) and CloudWatch stay in free usage at this traffic (*verify* on the bill, SC-005). No always-on resource. |
| V. Human-approved infrastructure | Every AWS change is CDK code reviewed in a PR. The owner deploys the bootstrap policy, the role stack and the first API stack by hand, and starts every deploy workflow run. The manual steps are listed per stage below, in order. |
| VI. Accessibility | The `/admin` shell: semantic landmarks, a real sign-out button, keyboard focus, AA contrast, checked by axe in its smoke test. |
| VII. AI features | None in these stages. |
| VIII. Simplicity and dependencies | NestJS is a second framework next to Next.js; the spec decided it (API owns all private features, Next.js becomes a front end). The constitution's stack section names only Next.js, so an amendment adding "NestJS for the API in `api/`" is part of task T001's PR. Dependencies are justified in research R9. |

**Gate**: passes, with the constitution amendment above made in stage 1's first PR.

## Project Structure

### Documentation (this feature)

```text
specs/002-admin-dashboard/
├── spec.md          # what and why (requirements FR, SR, SC)
├── plan.md          # this file
├── research.md      # decisions R1 to R12
├── data-model.md    # stage 2 tables: sessions, sign-in requests, audit entries
├── quickstart.md    # how to run and verify each stage
├── contracts/
│   └── api-stages-1-2.md   # placeholder and auth endpoints, cookies, headers
└── tasks.md         # ordered tasks with PR boundaries
```

### Source code (repository root)

```text
api/                       # new npm workspace: the NestJS API
├── src/
│   ├── main.ts            # HTTP server for the Lambda Web Adapter and local runs
│   ├── app.module.ts
│   ├── health/            # GET /api/health
│   ├── placeholder/       # stage 1 placeholder endpoints (REST and MCP path)
│   ├── auth/              # stage 2: login, callback, session, logout, Cognito client
│   ├── sessions/          # stage 2: session store, refresh, idle and absolute expiry
│   ├── security/          # stage 2: guard, permissions, CSRF, credential-kind check, headers
│   ├── crypto/            # stage 2: KMS encrypt/decrypt
│   ├── db/                # stage 2: Drizzle schema, DSQL connection, migrations runner
│   ├── audit/             # stage 2: audit writer
│   └── logging/           # stage 2: structured logger with redaction
├── test/                  # Vitest unit and integration tests
├── scripts/package-lambda.ts
└── package.json
infra/
├── bin/api.ts             # new CDK app entry for ApiStack (separate from bin/portfolio.ts)
├── bin/api-bootstrap.ts   # new: the API deploy's execution policy, deployed once by hand
├── lib/api-stack.ts       # new: API Lambda, URL, logs, then DSQL, KMS, Cognito
├── lib/portfolio-stack.ts # changed: API behaviors, /admin behavior, CSP headers
├── lib/github-deploy-stack.ts  # changed: second role for the API deploy
└── test/                  # CDK assertion tests for both stacks and roles
.github/workflows/
├── api-ci.yml             # new: lint, types, tests for api/ changes only
└── deploy-api.yml         # new: separate API deploy
scripts/check-api-origin.ts     # new: deployed check for open question H and origin access
scripts/check-security.ts       # new (stage 2): deployed security checks
src/app/admin/             # stage 2: the static /admin shell
```

**Structure decision**: the API is its own workspace and its own CDK app, so the site's build,
tests and deploy never pick it up, and the API's deploy can't synthesise the site stack. The site
stack keeps ownership of CloudFront (FR-014) and learns the API's origin from a deploy-time value,
not a cross-stack reference (research R3).

## Stage 1: server and delivery path

**Goal**: an empty NestJS server answers through the real CloudFront distribution, deployed by its
own workflow and role, with open question H settled by a deployed check. No security features.

**In scope**: FR-001, FR-005, FR-010, FR-011, FR-012 (API behaviors), FR-013, FR-014, FR-067
(configurable, 0 until the quota is raised), FR-037 (zod on placeholder input). Security
requirements touched: SR-04 (caching), SR-11 (deploy path), SR-16 (direct origin refused).

**Public `/api/chat`**: unchanged. The site stack keeps its `/api/*` behavior to the Next.js
function; the four API patterns (`/api/v1/*`, `/api/auth/*`, `/api/mcp/*`, `/api/health`) are added
ahead of it, so CloudFront matches them first and everything else under `/api/` still reaches
Next.js exactly as today. A CDK assertion checks the order (research R2).

**Proposed PRs, in order** (tasks in [tasks.md](./tasks.md)):

| PR | Contents | Tasks |
|---|---|---|
| 1.1 | `api/` workspace, constitution amendment, Nest skeleton, health and placeholder endpoints, unit tests | T001–T006 |
| 1.2 | API CI workflow (`api/` paths only) | T007–T008 |
| 1.3 | Lambda packaging and local smoke test | T009–T010 |
| 1.4 | `ApiStack` (Lambda, function URL, origin access option (a), logs, concurrency) and its CDK tests | T011–T014 |
| 1.5 | Deploy separation: API bootstrap policy, API OIDC role, site execution guardrail | T015–T018 |
| 1.6 | Site stack: the four API behaviors ahead of `/api/*`, origin from a deploy-time value | T019–T021 |
| 1.7 | `deploy-api.yml` and `docs/deploy-api.md` | T022–T023 |
| 1.8 | Deployed origin check script (open question H) | T024–T025 |
| 1.9 | Only if the check fails: fallback H(b) | T026–T028 |

**Owner's manual steps, in order** (details in [quickstart.md](./quickstart.md)):

1. Request a Lambda concurrency quota increase for us-east-2 (takes days; needed by the end of
   stage 2, FR-067).
2. Deploy the API bootstrap policy stack by hand (`bin/api-bootstrap.ts`), then run
   `cdk bootstrap --qualifier papi` with that policy as the CloudFormation execution policy.
3. Deploy the updated `GithubDeployStack` by hand (adds the API role); note the new role ARN.
4. In GitHub, create the `AWS deploy API` environment: deployment branches `main` only, yourself as
   required reviewer, secret `AWS_API_DEPLOY_ROLE_ARN`, variable `AWS_REGION=us-east-2`.
5. Run the Deploy API workflow (or `cdk deploy ApiStack` by hand the first time); note the
   `ApiOriginDomain` output.
6. Set the repository variable `API_ORIGIN_DOMAIN` to that value and run the site's Deploy workflow,
   which adds the API behaviors.
7. Run `npm run check:api-origin -- https://<site>`; paste the result into the PR of task T025.
8. Re-bootstrap the default qualifier with the guardrail policy added (task T018), so the site's
   deploys can't touch API resources.

**Exit checklist**:

- [ ] API CI is green and runs only for `api/` changes; site CI unchanged.
- [ ] `cdk synth` of both apps passes; CDK assertions pass (behavior order, no caching on API paths,
      forwarded headers, function URL auth, roles and trust subjects, no `*` actions).
- [ ] The API deploys only through its own workflow, environment and role; the site deploy is
      unchanged.
- [ ] Deployed check: `GET /api/health` → 200 with status only; `POST /api/v1/placeholder/echo` with
      a JSON body → 200 and the body's byte count echoed; a request with `Authorization: Bearer x`
      → the API reports the header as present; direct request to the origin → refused;
      `/api/chat` still streams.
- [ ] Open question H recorded as decided in spec.md, with the check output in the PR.
- [ ] Cold-start time of the empty server recorded (baseline for SC-004).

## Stage 2: Cognito and the security layer

**Goal**: sign-in, sessions and the guard work end to end on the placeholder endpoints, and every
in-scope security requirement has a passing test, locally and on the deployed stack. Then stop.

**In scope**: FR-002 to FR-004, FR-006, FR-012 (`/admin*` behavior), FR-015, FR-020 to FR-031,
FR-033, FR-034, FR-036 to FR-039, FR-050 to FR-056 (for sessions, sign-in requests and audit
only), FR-067 (reserved concurrency set once the quota allows).

**Where sessions are stored, and why**: in Aurora DSQL, in the API stack. A session must be
revocable on the next request, track last-seen for the 30-minute idle rule, and be shared by every
Lambda instance, so it can't live in memory or only in a cookie. DSQL is the API's database from
stage 3 on, so using it now means one data store, one IAM auth path and one migration process
instead of two. DynamoDB was considered (research R5): it fits sessions well, but adds a second
store that stage 3 would not use. Only what sessions need enters in this stage: the cluster, the
API role's `DbConnect`, the migration role, and three tables (sessions, sign-in requests, audit
entries; [data-model.md](./data-model.md)).

**What is stored for a session** (assumes open question J's recommended answer: refresh token only):
the hash of the session ID, user ID, role, the KMS-encrypted refresh token, the CSRF value, created
time, last-seen time, absolute expiry, revoked flag, and the time the role was last confirmed with
Cognito. The ID token is discarded after the callback. The access token is verified at the callback
and at each refresh, then discarded; the role check every 15 minutes is the refresh itself.

**Personal access tokens and MCP**: not in these stages. Deferred security requirements, because
nothing they protect exists yet: SR-07 (leaked MCP token), SR-13 (prompt injection through stored
text), SR-20 (MCP origin and protocol version), SR-22 (salary). Covered partly now: SR-10 (MFA,
lockout, concurrency; the malformed-token fast path comes with tokens), SR-21 (the cookie on
`/api/mcp/*` → 400 and a bearer on `/api/v1/*` → 400 are tested now with the placeholder routes;
the token-only path comes with tokens).

**Proposed PRs, in order**:

| PR | Contents | Tasks |
|---|---|---|
| 2.1 | Spec decisions recorded (H, J), DSQL cluster, migration role, migration runner and deploy step | T030–T034 |
| 2.2 | Schema: sessions, sign-in requests, audit entries; DB roles and grants | T035–T037 |
| 2.3 | KMS key and the encryption module | T038–T039 |
| 2.4 | Cognito pool, groups, managed login, production and local app clients | T040–T042 |
| 2.5 | Sign-in flow: login, callback, session, refresh, logout | T043–T048 |
| 2.6 | Guard, permissions table, route-declaration test, credential kind per route group, CSRF | T049–T054 |
| 2.7 | Errors, validation, audit of sign-in and sign-out, rejected-request logging, log redaction | T055–T058 |
| 2.8 | Site: security headers and CSP, `/admin` shell, cache override, `/admin*` behavior | T059–T064 |
| 2.9 | Deployed security check script and the verification list run | T065–T067 |

**Owner's manual steps, in order**:

1. Confirm open question J (store only the refresh token) before PR 2.1 merges.
2. Deploy the API stack with the DSQL cluster, then approve the migration step in the Deploy API
   run (FR-015).
3. Deploy the API stack with Cognito; create your admin user in the Cognito console (or with the
   AWS CLI command in quickstart.md), add it to the `admin` group, sign in once and enrol TOTP or a
   passkey.
4. Deploy the site with the CSP and the `/admin` behavior.
5. When the quota increase is granted, set the API's reserved concurrency (CDK context) and deploy.
6. Run `npm run check:security -- https://<site>` and review the result with the PR of task T067.

**Exit checklist and security verification list**: see [tasks.md](./tasks.md#stage-2-exit), which
maps every in-scope SR to its test. Stage 2 ends there: **stop for review** before any feature work
is planned.

## Not planned yet

Kanban (US2), Kanban MCP and personal access tokens (US3), job search and its MCP (US4), FR-032,
FR-035, FR-040 to FR-042, FR-057 (backups and retention of feature data), FR-060 to FR-066, the
deferred SRs above, SC-004 and SC-005 measurements, and open questions A to G and I. They are
planned after the stage 2 review.

## Complexity Tracking

| Addition | Why needed | Simpler alternative rejected because |
|---|---|---|
| A second CDK bootstrap qualifier (`papi`) | FR-014: the API deploy must not be able to change the site, and the default bootstrap's execution role is administrator | One bootstrap with `StackName` conditions only on the GitHub roles: the roles call CloudFormation through the shared bootstrap roles, so a condition there doesn't limit what the execution role does |
| A guardrail deny policy on the default bootstrap's execution role | FR-014's other direction: the site deploy must not touch the API's database, key or roles | Narrowing the site's execution policy to an allow list: larger change to a working deploy; the deny is enough for the API's named resources |
| Server-side sessions in a database | Revocation on the next request and idle timeout (FR-025, FR-026) | Cognito tokens in cookies: can't be revoked or timed out when idle |
