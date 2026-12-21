# Tasks: Private API and Admin Area (stages 1 and 2)

**Input**: [plan.md](./plan.md), [research.md](./research.md), [data-model.md](./data-model.md),
[contracts/api-stages-1-2.md](./contracts/api-stages-1-2.md), [quickstart.md](./quickstart.md).

**Format**: `- [ ] T### [P?] Description (covers) → verified by`.
- `[P]` means the task can be done in parallel with the other `[P]` tasks of the same PR.
- Each `### PR` heading is one pull request, except the stage 2 API code (see "Order of the API code").
- **Owner** marks a step only the repository owner can do.
- `[x]` marks a task whose code is in a pull request (see Progress); a task stays open until all of it is built.

## Branches and progress

All stage 1 and 2 API work goes into the integration branch `feat/api-placeholder-server` (PR #35).
Each piece is a pull request into that branch, or stacked on one that is. PR #35 merges into `main`
last, after the whole feature is tested. The API's deploy also runs from the integration branch
(FR-013, SR-11), so its deployed checks run before the branch reaches `main`.

| PR | Contents | Tasks | State |
|---|---|---|---|
| #35 | API workspace, bare server, health and placeholder routes | T001 to T005 | open (the integration branch) |
| #36 | Platform and bootstrap: config, logger and redaction, error filter, headers, body pipe, `shared/`, import rules | T055, T057, T069 to T072 | merged into #35 |
| #37 | `auth/domain/` | domain parts of T044, T046, T049, T050 | open, base #35 |
| #38 | `auth/application/`, ports, `test/fakes/` | T043 (ports and fakes), T045 to T048 | open, stacked on #37 |
| #39 | Guard, cookies, CSRF and `Origin`, auth controller, route check, not-configured wiring | T044, T045, T047, T050 to T054 | open, stacked on #38 |
| #40 | Cognito, `jose`, Drizzle session store, schema, KMS, DSQL connection, AWS settings | T032 (partly), T035, T039, T043, T046, T056 | open, stacked on #39 |
| #41 | `api-ci.yml` | T007 | merged into #35 |
| #23 | This specification | | merged into #35 |
| #42 | Strict zod schemas for the auth routes' query parameters (FR-037) | T044, T045 (query part) | open, stacked on #40 |

Merge order: #37, #38, #39, #40 and #42 (each is retargeted to the integration branch when the one
before it merges), then #35 into `main` last.

Built differently from the text below, and kept:
- T007: `api-ci.yml` runs on every pull request and on manual start (no path filter, no `workflow_call`
  yet; T022 adds `workflow_call` when `deploy-api.yml` needs it). The store's tests use PGlite
  (PostgreSQL compiled to WebAssembly, in the test process) instead of a PostgreSQL service container.
- T051: the route check is the test `apps/api/test/auth/adapters/inbound/undeclared-routes.test.ts` over
  `auth/adapters/inbound/http/undeclared-routes.ts`, not a script. It runs in every `npm test`, so in
  `api-ci.yml` once #41 is in the branch below a PR; `npm run --workspace apps/api test:routes` runs it alone.
- T032: the bounded `40001` retry is in `auth/application/conflict-retry.ts` (3 attempts), used by sign-in and
  sign-out, rather than the connection; a conflicting last-seen write is ignored.
  The connection is one per instance, replaced after 50 minutes, and logs only the error code of a
  dropped idle connection.
- Without the six AWS settings (`COGNITO_DOMAIN`, `COGNITO_ISSUER`, `COGNITO_CLIENT_ID`,
  `COGNITO_REDIRECT_URI`, `DSQL_ENDPOINT`, `AWS_REGION`; all or none, and `AWS_REGION`
  alone counts as none), the app binds
  fail-closed stand-ins: public routes answer, no credential gets 401, sign-in and sessions get 500,
  and a callback ends on the failure redirect. `SITE_ORIGIN` (required) is the origin the `Origin`
  check compares with.
- T054: the matrix covers anonymous, idle, expired and revoked sessions and the wrong credential kind
  on every route; the permission no role holds is tested on a fixture route in `session.guard.test.ts`.
  The 100-request test counts session store calls; with no credential no port is called.
- FR-054: sign-in's session write and sign-out's revoke retry a conflict
  (`auth/application/conflict-retry.ts`, 3 attempts, conflicts only), added to #38.
- FR-037: `GET /api/auth/login` validates its query with `ZodQueryPipe` (400 `invalid_query`); the
  callback parses `code` and `state` with a strict schema and sends any mismatch, Cognito's `?error=`
  answer included, to the failure redirect (#42).
- The API's stage 2 code landed before the stage 1 delivery PRs (1.2 to 1.9). It runs against AWS only
  after PRs 2.1 to 2.4 exist.

Still open from the PRs above: T057's CI log search. T032's fake-driver test,
T033, T034, T036, T037 and calling T048's cleanup came with the database PR (PR 2.1 and 2.2 below).

---

## Stage 1: server and delivery path

Goal: an empty NestJS server answers through the real CloudFront distribution, deployed by its own
workflow, role and bootstrap; open question H is settled by a deployed check. No security features
yet.

### PR 1.1: API workspace and bare placeholder server

A bare server only: no input handling, header checks or security behaviour, which come in PR 1.8 and stage 2.

- [x] T001 Amend the constitution's technology section to add "NestJS for the private API in `api/`" (version bump, sync report); add `api` to the root `workspaces` (constitution VIII) → review
- [x] T002 Create `api/` with `package.json`, strict `tsconfig.json`, ESLint config, Vitest config and `apps/api/.env.example` (`PORT`, `COMMIT`) (FR-001) → `npm run --workspace apps/api lint` and `typecheck` pass
- [x] T003 `apps/api/src/main.ts` and `app.module.ts`: Express platform, `/api` prefix, port from `PORT`, graceful shutdown (FR-001) → a unit test boots the app
- [x] T004 [P] `GET /api/health` returning only the status and a 7-character commit (FR-005) → a unit test asserts the exact body keys
- [x] T005 [P] `GET /api/v1/placeholder` and `POST /api/mcp/placeholder` answering `{ "message": "placeholder" }` → unit tests: each route's status and body; an unknown route → 404
- T006 moved: the response headers are T070 (PR 2.7).

### PR 1.2: CI and secret scan

- [x] T007 `.github/workflows/api-ci.yml`:
  - triggers: pull requests and pushes that change `api/**`, `package-lock.json` or the workflow, plus `workflow_call`;
  - `contents: read` only; Actions pinned to SHAs;
  - a PostgreSQL service container for the integration tests;
  - steps: `npm ci`, lint, type check, test.

  (FR-013 checks, SR-11) → the workflow runs on this PR; a docs-only PR doesn't trigger it
- [x] T008 Keep the site's lint, type check, Vitest, `package:lambda` and Playwright from picking up `api/` (ignore paths, `tsconfig` excludes) → site CI green and unchanged; the site's `package:lambda` guard test fails if `api/` appears in the site zip → superseded: the site and the API are sibling workspaces (`apps/web`, `apps/api`), so no site tool reaches the API; the site package guard and the CI smoke check still refuse `apps/api/` (PR 50 closed)
- [ ] T029 `.github/workflows/secret-scan.yml`: gitleaks (SHA-pinned) on every pull request and on pushes to `main`, `contents: read` (SR-12) → the workflow runs on this PR; a test commit with a fake key pattern in a scratch branch fails it
  → built differently: no workflow and no new action. GitHub's own secret scanning with push protection covers it, a repository setting the owner turns on (`docs/deploy-api.md`, setup step 2). Done once the owner confirms it is on.

### PR 1.3: Lambda packaging

- [x] T009 `apps/api/scripts/package-lambda.ts`, `npm run package:api-lambda` (FR-001):
  - runs the workspace build (`tsc -p tsconfig.build.json`);
  - stages `dist/` with production dependencies only, resolved from the root `package-lock.json`;
  - adds `run.sh` for the Lambda Web Adapter (`AWS_LWA_PORT`), executable inside the zip;
  - writes `infra/.build/api.zip`;
  - allows only `dist/`, `node_modules/`, `run.sh` and `package.json`, and no `.env*`.

  The site's `package:lambda` refuses `apps/api/` and the workspace links `node_modules/mauricio-portfolio-api` and `node_modules/mauricio-portfolio-web`.

  → unit tests of both guards and of the dependency walk; the zip lists no forbidden paths
- [x] T010 Smoke-test the package in `api-ci.yml`: run the staged server, then `curl` health and the placeholder routes → CI step passes

### PR 1.4: API stack

- [x] T011 `infra/bin/api.ts` with `DefaultStackSynthesizer({ qualifier: 'papi' })`, and `infra/lib/api-stack.ts` (FR-010, FR-056 retention):
  - stack name `ApiStack`;
  - function `portfolio-api-server`: Node 22, arm64, 512 MB, Web Adapter layer, `COMMIT` env;
  - role under IAM path `/portfolio-api/` with the permissions boundary `boundary-for-portfolio-api`;
  - log group with 30-day retention;
  - tag `project=portfolio-api` on every resource.

  → CDK assertions, including the synthesiser's qualifier in the template's bootstrap version check
- [x] T012 Origin access per open question H, decided for (b) (research R14; FR-011, SR-16):
  - function URL with auth `NONE`;
  - `ORIGIN_SECRET` (and `ORIGIN_SECRET_PREVIOUS` during a rotation) from the SSM parameter `/portfolio/api-origin-secret`, by version, from context `originSecretVersion` (and `originSecretPreviousVersion`).

  → CDK assertions on the auth type and the dynamic references
- [x] T013 [P] `apiReservedConcurrency` context or `API_RESERVED_CONCURRENCY` (its own key; `reservedConcurrency` is the site's), required and from 1: the function URL is public, so the API must not share the site's executions; output `ApiOriginDomain` (FR-067) → CDK assertions: the set value; 0, fractions and none refused
- [x] T014 [P] CDK assertions: no `*` action, named resources, role path and boundary, retention, tags, outputs. Add `cdk-nag` (AwsSolutions pack) to the API and Cognito stacks' tests, with each acknowledgement justified inline (SR-08) → `infra/test/cdk-nag.test.ts`

### PR 1.5: Deploy separation

- [x] T015 `infra/bootstrap/api.json` and `infra/bootstrap/site.json`, patched from `infra/bootstrap/base.json` (`cdk bootstrap --show-template --json` of the pinned CLI) by `infra/lib/bootstrap-templates.ts` and written by `infra/scripts/write-bootstrap-templates.ts`, as in research R4 (FR-014, SR-08):
  - the API deploy role may run CloudFormation only on `ApiStack`;
  - the API execution policy is an allow list scoped to `portfolio-api-*` and `/portfolio-api/`;
  - creating or changing roles requires the permissions boundary;
  - `iam:PassRole` is limited to Lambda;
  - the site deploy role is denied CloudFormation actions on `ApiStack`, `CDKToolkitApi`, `GithubDeployStack`, `GithubApiDeployStack` and `PortfolioAuthStack`;
  - the boundary policy is named outside `portfolio-api-*`, and changing or removing it is explicitly denied;
  - the site guardrail denies Lambda, logs, SSM, DSQL, Cognito, IAM, Secrets Manager, the API's asset bucket and repository on API resources, assuming the `papi` and API deploy roles, and any change to the origin secret;
  - CloudFormation on those stacks is denied to the site execution role and every role it creates;
  - every role the site creates must carry the site boundary (`boundary-for-portfolio-site`: everything but those denies), which `PortfolioStack` and `GithubDeployStack` put on all their roles; IAM outside role management (users, keys, policy versions, identity providers), Identity Center and Organizations, and changes to that boundary, the site bootstrap roles and the GitHub OIDC provider, are denied.

  → `infra/test/bootstrap.test.ts` checks the files are exactly the patches of a base made by the pinned CLI, and asserts each patch, including the boundary denies
- [x] T016 `GithubApiDeployStack` (`infra/bin/github-api-deploy.ts`), a stack of its own with `CliCredentialsStackSynthesizer` (deployed only with the owner's credentials), holds the API deploy role under path `/github-deploy-api/` (FR-013, FR-014, SR-11). Not in `GithubDeployStack`: CloudFormation keeps that stack's site execution role, so the site guardrail could not deny changes to a role in it (research R4):
  - trusted only by `<OIDC subject prefix>:environment:AWS deploy API`;
  - allowed only `sts:AssumeRole` on the `cdk-papi` deploy and file-publishing roles (not the lookup role, which can read the whole account);
  - 1-hour sessions;
  - output `ApiDeployRoleArn`.

  → CDK assertions on the trust condition and the policy
- [x] T017 Extend the existing environment-name test so each workflow's `environment:` matches its role's trust subject (SR-11) → infra test
- [x] T018 `docs/deploy-api.md`: the two bootstrap commands, and the one-time negative checks:
  - with the site deploy role's credentials, CloudFormation on `ApiStack`, `CDKToolkitApi`, `GithubDeployStack`, `GithubApiDeployStack` and `PortfolioAuthStack` is denied;
  - with the API deploy role's credentials, `cdk deploy PortfolioStack` is denied.
  - the owner's own redeploy of `GithubDeployStack` still succeeds with the guardrail in place (it now uses `CliCredentialsStackSynthesizer`, so the site deploy role's deny does not apply; CloudFormation keeps using the site execution role the stack was first deployed with, and its role gets the site boundary on that redeploy).

  → **Owner** runs all of them and records the results in the PR

### PR 1.6: Site routes to the API

- [x] T019 `bin/portfolio.ts` reads the `apiOriginDomain` and `originSecretVersion` settings (the domain turns the routes on and needs the version; the version alone changes nothing, since the API needs it first). `portfolio-stack.ts` adds the API origin, with the origin secret as a custom header, and the four behaviors `/api/v1/*`, `/api/auth/*`, `/api/mcp/*`, `/api/health` ahead of `/api/*`, only when they are set (FR-010, FR-014). No `DistributionId` output: under H(b) the API stack needs no distribution ID → CDK assertions with and without the value
- [x] T020 API behaviors' policies (FR-012, SR-04):
  - a custom cache policy with minimum and default TTL 0 and maximum 1 s (CloudFront allows no header in the key with all TTLs at 0), with the API's `no-store`, that includes `Authorization` in the key, so the viewer's header passes on every method (research R2);
  - an origin request policy that forwards all cookies, all query strings (the sign-in callback reads them), `Origin`, `Content-Type`, `Accept`, `X-CSRF-Token` and `Mcp-Protocol-Version`, never `Host`;
  - HTTPS only for the viewer (a redirected POST would lose its body);
  - `/api/*` and its policies unchanged.

  → CDK assertions on order, origins, header lists, and TTLs (minimum and default 0, maximum at most 1 s); the existing `/api/chat` assertions still pass
- [x] T021 `deploy.yml` passes the repository variables `API_ORIGIN_DOMAIN` and `API_ORIGIN_SECRET_VERSION` to `bin/portfolio.ts`; `docs/deploy.md` lists them as optional → workflow lint; a site deploy without the variable is unchanged

### PR 1.7: API deploy workflow

- [x] T022 `.github/workflows/deploy-api.yml` (FR-013, SR-11):
  - manual start only, `main` or `feat/api-placeholder-server` only;
  - calls `api-ci.yml` (which gains `workflow_call`);
  - a build job with no `id-token` that uploads `api.zip`;
  - a deploy job in environment `AWS deploy API` with `id-token: write`, running `npm ci --prefix infra --ignore-scripts` and `cdk deploy ApiStack --app "npx tsx bin/api.ts"`, with `SITE_URL`, `API_ORIGIN_SECRET_VERSION`, `API_ORIGIN_SECRET_PREVIOUS_VERSION` and `API_RESERVED_CONCURRENCY` from repository variables;
  - concurrency group `deploy-api`; SHA pins.

  → workflow lint; the SHA-pin check covers it
- [x] T023 `docs/deploy-api.md`: setup, the GitHub environment with its secret and variables, rollback, and the rule that no long-lived keys are ever created → review

### PR 1.8: The deployed origin check (open question H)

- [ ] T068 `POST /api/v1/placeholder/echo` (body `{ "text": string }`, answers the request body length) and `bearerReceived` on the placeholder routes, as in the contract (FR-011) → unit tests: `Authorization: Bearer x` → true; `Authorization: AWS4-HMAC-SHA256 …` → false; no header → false; the byte count matches
- [x] T024 `tools/deploy-checks/check-api-origin.ts` and `npm run check:api-origin -- --site … --origin …` (research R12; FR-011, FR-012, SR-04, SR-16). Checks through CloudFront:
  - health → 200, status and commit only;
  - `POST /api/v1/placeholder/echo` with a JSON body → the byte count is echoed;
  - the same POST with `Authorization: Bearer check` → `bearerReceived: true`;
  - `GET /api/v1/placeholder` with the header → true, and without it → false;
  - `/api/chat` answers as before;
  - no API response has an `X-Cache` value of `Hit`.

  A direct request to the origin must be refused. The script prints only pass or fail and status codes. → a unit test of the script against a local fake server
  → built differently: the stage 2 guard is already in the branch, so the placeholder routes need a session and a bearer on `/api/v1/*` gets 400. The script checks health, no caching, `/api/chat` on the site, the placeholder route reaching the API (401 signed out) and the function URL refusing a missing or wrong secret (403); the signed-in echo row is in T065. Open question H is decided (b), so the `bearerReceived` rows have nothing left to settle.
- [ ] T025 **Owner** deploys (`docs/deploy-api.md`, setup steps 1 to 12) and runs the check. Record the output and the cold-start time in the PR → all rows `ok`
- [ ] T073 After the API's first deploy, add a daily dependency vulnerability check over the root `package-lock.json` (site and API) and `infra/package-lock.json`: a scheduled morning run, plus `workflow_dispatch`, that fails when a known vulnerability affects a pinned version. It adds a daily run to the Dependabot alerts (SR-11) → the run passes on the current lockfiles; started by hand on a scratch branch with a known-vulnerable pinned version, it fails

### PR 1.9: H(b), folded into PR 1.4

Open question H was decided for (b) before the first deploy (research R14), so these moved into PR 1.4.

- [x] T026 The origin secret: the SSM String parameter `/portfolio/api-origin-secret`, made by the owner (quickstart), read by both stacks as a versioned dynamic reference; the site stack adds it as a CloudFront custom origin header on the API origin; function URL auth `NONE` (FR-011) → CDK assertions; the template holds only the reference
- [x] T027 A middleware that checks the origin header first, in constant time, before the body parser or any route; the API reads the secret from its environment and refuses to start on Lambda without it; the header is redacted from logs (FR-011, SR-16, SR-23) → unit tests: a missing or wrong header → 403, with no other code run
- [x] T028 T024 covers the direct request without the header (403); rotation is documented in research R14 and, with the deploy steps, in `docs/deploy-api.md` (T023)

### Stage 1 exit

- [ ] API CI is green and runs only for `apps/api/` changes; secret scanning with push protection is on; site CI is unchanged
- [ ] Both CDK apps synthesise; all CDK assertions, cdk-nag and the bootstrap tests pass
- [ ] Both negative checks recorded (T018)
- [ ] T025 check output all `ok`, recorded in its PR (open question H was decided for (b) in spec.md)
- [ ] Cold-start baseline recorded

---

## Stage 2: Cognito and the security layer

File paths follow the layout in research R13 and plan.md; paths without a folder prefix are under `apps/api/src/`.

### Order of the API code: five stacked PRs

The `apps/api/` code of stage 2 lands as five stacked PRs, one per layer, instead of the per-feature PRs below.
The task IDs, tests and verification list stay as written; each task's files go to the PR of their layer.

1. **Platform and bootstrap**: T069, T070, T055, T057 (the logger and redaction), T071, T072, and
   `shared/` (clock, random source, ids).
2. **Domain**: `auth/domain/`: `session.ts`, `permissions.ts`, `credential-kind.ts`, `return-to.ts`,
   `audit-entry.ts` (the domain parts of T044, T046, T049, T050).
3. **Application and ports**: `auth/application/`, its `ports/` and the fakes in `test/fakes/` (the
   use-case parts of T043 to T048).
4. **Inbound adapters**: `auth/adapters/inbound/http/`, `auth.module.ts`, the route check
   (the HTTP parts of T044, T045, T047, and T050 to T054).
5. **Outbound adapters**: Cognito, `jose`, the DSQL session store and schema, and
   `platform/db/` (T032, T033, T035, T043, T046's store, T056).

The infrastructure and site PRs (2.1 to 2.4 for CDK, the migration job and Cognito; 2.8 for the site;
2.9 for the deployed check) keep their tasks. The API code needs them only to run against AWS:
until then, the adapters are tested against local PostgreSQL, a local JWKS and fakes.

Goal: sign-in, sessions and the guard work end to end on the placeholder endpoints, and every
in-scope security requirement passes locally and on the deployed stack. Then stop for review.

### PR 2.1: Database and migrations

- [ ] T030 Record open question J's decision in spec.md. Confirm DSQL's syntax for mapping a database role to an IAM role; note it in research R10 → review
- [x] T031 (FR-015, FR-050, FR-051, SR-08):
  - `ApiStack`: a DSQL cluster (us-east-2, deletion protection, retained, tagged `project=portfolio-api`); the API role gets `dsql:DbConnect` on it; outputs `ClusterArn`, `ClusterEndpoint` and `ServerRoleArn`. The API bootstrap's execution policy may create and update only clusters with that tag (never delete one) and DSQL's service-linked role.
  - `GithubApiDeployStack`: when context `apiClusterArn` is set, add a migration role trusted only by environment `AWS migrate API` and allowed `dsql:DbConnectAdmin` on that ARN only; output `ApiMigrateRoleArn`.

  → CDK assertions: the API role has no `DbConnectAdmin`; the migration role has nothing else
- [x] T071 ESLint import boundaries for the layout in research R13 (`apps/api/eslint.config.mjs`): rules 1 to 3 of R13 as allow-lists for `domain/` and `application/`, and no module importing another module's internals → a fixture file breaking each rule makes lint fail
- [x] T072 `apps/api/src/config/config.ts`: read every setting once at startup with a zod schema and stop with the setting's name (never its value) if one is missing or invalid; list each in `apps/api/.env.example` → unit tests: a missing value stops startup; the message has no value
- [x] T032 `apps/api/src/platform/db/dsql-connection.ts`: a connection with `DsqlSigner`, TLS with certificate verification, one connection per instance replaced before 55 minutes, and a bounded retry on `40001` (FR-051, FR-054) → unit tests with a fake driver: the token is renewed; the retry stops after the bound
- [x] T033 Migration runner (FR-015, SR-09):
  - each step's single DDL statement written with `IF NOT EXISTS`, in its own transaction;
  - the `schema_migrations` record in a separate transaction;
  - bundled by the build job.

  Runner in `apps/api/src/platform/db/migrate.ts` (entry `migrate-cli.ts`), steps in `apps/api/src/platform/db/migrations/steps.ts`, packaged in `api.zip`. Add an ESLint rule that bans raw SQL helpers outside that folder. → integration test on PostgreSQL: a rerun applies nothing; a lint fixture with `sql.raw` in a service fails
- [x] T034 `deploy-api.yml`: a migration job after the stack deploy, in environment `AWS migrate API`, assuming the migration role and running only the bundled runner, with no `npm install` (FR-015) → workflow lint; **Owner** redeploys `GithubApiDeployStack` with `-c apiClusterArn` and creates the environment, its secret and variables (docs/deploy-api.md)

### PR 2.2: Schema and grants

- [x] T035 Migrations in `platform/db/migrations/steps.ts` and the Drizzle table definitions in `auth/adapters/outbound/db/schema.ts` for `sessions` and `audit_entries`, as in data-model.md (FR-026, FR-027, FR-053) → integration test of the schema
- [x] T036 Migration that creates the database role `api`, maps it to the API's IAM role, and grants it what research R10 lists (FR-052) → integration test of the grants on PostgreSQL (without the IAM mapping); the deployed check proves the mapping (T065)
- [x] T037 Integration test: as `api`, `UPDATE` and `DELETE` on `audit_entries` fail (SR-14) → test

### PR 2.3: Encryption (dropped)

Dropped by open question J: sessions store no Cognito token, so the API needs no KMS key. T039's
code was removed. The tasks keep their IDs.

- [ ] T038 (dropped) `ApiStack`: a KMS key with rotation on and alias `alias/portfolio-api` (FR-024, SR-08). Key policy:
  - one statement gives the account key administration actions only, with no `Encrypt`, `Decrypt`, `ReEncrypt*` or `GenerateDataKey*`;
  - one gives the API role `kms:Encrypt` and `kms:Decrypt`, with the encryption context key `purpose` required.

  → CDK assertions: no principal other than the API role holds a cryptographic action; no `kms:*`
- [x] T039 (dropped, code removed) `auth/application/ports/secret-box.ts` and `auth/adapters/outbound/kms/kms-secret-box.ts`: encrypt and decrypt with the encryption context `{ purpose: "refresh-token", sessionId }` (FR-024) → unit tests with a fake KMS: a ciphertext from one session doesn't decrypt for another

### PR 2.4: Cognito

- [x] T040 In current AWS documentation and pricing, confirm the pool tier needed for managed login and passkeys, its free monthly active users, and the minimum refresh token lifetime; record them in research R6 (SC-005) → review
- [x] T041 `PortfolioAuthStack`, a CDK app of its own (`infra/bin/auth.ts`): a user pool on Essentials (self-signup off, email sign-in, MFA required with TOTP only, deletion protection and retain), the group `admin`, and a managed login version 2 prefix domain (FR-020, FR-021, SR-10) → CDK assertions on MFA, self-signup and the group
- [x] T042 Two app clients, production and local: public with PKCE, no secret, exact callback and sign-out URLs from context, scopes `openid email`, prevent user existence errors, lifetimes per research R6 (5-minute access and ID tokens, refresh at Cognito's minimum of 60 minutes) (FR-022) → CDK assertions: each client has only its own exact URLs; no client secret; code grant and scopes exact

### PR 2.5: Sign-in flow and sessions

- [x] T043 `shared/domain/ids.ts`; an in-memory fake for each auth port in `test/fakes/`; ports `identity-provider.ts` and `token-verifier.ts`; adapters `auth/adapters/outbound/cognito/cognito-identity-provider.ts` (authorize URL and token exchange with `fetch`) and `jose-token-verifier.ts` (access and ID token verification with `jose` as in research R7 (FR-031) → unit tests with a local JWKS (SR-06):
  - a wrong issuer, a wrong client and a wrong `aud` are rejected;
  - an access token presented as an ID token, and the reverse (`token_use`), are rejected;
  - `alg: none` and a token expired beyond 60 s are rejected;
  - a wrong `nonce` is rejected;
  - an unknown `kid` is refetched at most once a minute.
- [x] T044 `auth/auth.module.ts` (binds each port to its adapter with explicit tokens; imported by `app.module.ts`), `auth/domain/return-to.ts`, `auth/application/start-sign-in.ts`, `shared/` clock and random source, and `GET /api/auth/login` in `auth/adapters/inbound/http/auth.controller.ts` with `auth-cookies.ts`: the sign-in cookie only, no database call (FR-023) → tests (SR-19, SR-23):
  - an absolute `returnTo`, one starting `//`, and one outside `/admin` all become `/admin`;
  - the cookie's attributes are correct;
  - 100 login requests make no database call.
- [x] T045 `auth/application/complete-sign-in.ts` and `GET /api/auth/callback` per the contract (FR-023 to FR-025, FR-027) → tests (SR-19, SR-03):
  - a missing, expired or foreign sign-in cookie is rejected, with no database write;
  - reuse is prevented by two things, both tested: the callback clears the cookie on every outcome, and a replayed code is rejected by Cognito (the fake token endpoint answers `invalid_grant`); the API keeps no sign-in state;
  - `returnTo` is validated again at the callback;
  - a non-admin user is rejected;
  - the session ID differs from any earlier one;
  - the session stores no Cognito token;
  - an old session cookie presented at the callback is revoked, in the same transaction as the new session;
  - a failure is logged once by the controller, from the result the use case returns;
  - no token appears in the response or the redirect URL.
- [x] T046 `auth/domain/session.ts`, `auth/domain/audit-entry.ts`, `auth/application/authenticate-request.ts`, `auth/application/ports/session-store.ts` and `auth/adapters/outbound/db/drizzle-session-store.ts` (FR-025, FR-026, FR-027, FR-053):
  - lookup by hash;
  - idle and absolute checks;
  - last-seen written at most once a minute; a `40001` on that write is ignored;
  - the role is the one read at sign-in, with no call to Cognito;
  - the store writes the session change and its audit row in one transaction.

  → fake-clock tests (SR-17): 31 minutes idle → 401; 8 hours → 401; requests within a minute of the last save → no write, one after it; a conflict on that write → request still accepted
- [x] T047 `auth/application/sign-out.ts`, and `GET /api/auth/session` and `POST /api/auth/logout` in the auth controller (FR-025) → tests (US1 scenario 5, SR-17): after logout the old cookie → 401; sign-out calls nothing at Cognito, it only asks the identity provider for the logout URL it answers with; the cookies are cleared
- [x] T048 `auth/application/clean-up-sessions.ts`: cleanup of sessions and audit entries 30 days after they end (FR-056), at most once an hour, started after a response by `clean-up-trigger.middleware.ts` → unit test

### PR 2.6: Guard, permissions and CSRF

- [x] T049 `auth/domain/credential-kind.ts`: the credential classifier (cookie, bearer or none) and the per-route-group rules (FR-036) → tests (SR-21, partial): a cookie on `/api/mcp/*` → 400; a bearer on `/api/v1/*` → 400; both → 400
- [x] T050 `auth/adapters/inbound/http/session.guard.ts` (global, denies by default, registered as the app guard in `auth/auth.module.ts`), `permission.decorators.ts` (`@Public()`, `@RequirePermission()`) and `auth/domain/permissions.ts` (the role-to-permission table) (FR-030, FR-033, FR-034) → unit tests
- [x] T051 The route check (built as a test, see Progress), also run alone as `npm run --workspace apps/api test:routes`: enumerate every registered route and fail if one has neither a permission nor the public marker; run it in `api-ci.yml` (FR-033, SC-001) → a fixture route without a marker makes it fail
- [x] T052 `auth/adapters/inbound/http/csrf.ts`, called by the guard: the CSRF and `Origin` check on cookie-authenticated writes (FR-036) → tests (SR-02): no header → 403 with no session lookup; a wrong value → 403 with no Cognito call and no session write; a wrong `Origin` → 403; valid → 200
- [x] T053 Placeholder routes declare `placeholder:read` and `placeholder:write`; `/api/mcp/placeholder` answers 401 to any bearer until tokens exist → tests
- [x] T054 The access-control matrix over every route (FR-030, SR-05, SR-23) → test:
  - each route is called anonymous, with an expired, idle and revoked session, with the wrong credential kind, and with a test-only permission that no role holds;
  - 100 requests with no credential make no database call.

### PR 2.7: Errors, audit and logs

- [x] T069 `platform/http/zod-body.pipe.ts` for request bodies (strict schemas, unknown fields → 400), and in `create-app.ts` a 100 KB JSON body limit (→ 413) and `x-powered-by` off (FR-037, SR-09) → unit tests: a valid body → 200; an unknown field → 400; a body over 100 KB → 413
- [x] T070 `platform/http/api-response-headers.middleware.ts`, registered first in `create-app.ts`, adds `Cache-Control: private, no-store`, `X-Robots-Tag` and `Referrer-Policy` to every API response, errors included, and no CORS (FR-004, FR-036 no-CORS part) → a unit test over every route, a 404 and a 413 checks the headers and that no `Access-Control-*` header is present
- [x] T055 `platform/http/error.filter.ts`: generic error bodies, giving the same status and body for unknown and forbidden resources (FR-038, FR-039) → tests (SR-15): a forced database error returns `{"error":"internal"}` with no detail
- [x] T056 Integration test of the audit rows written by `drizzle-session-store.ts` (T046) for sign-in, sign-out and revocation by a new sign-in (FR-053) → test (SR-14): when the audit insert fails, the session change rolls back
- [ ] T057 `platform/logging/logger.ts` and `redact.ts`: a structured JSON logger (FR-053, FR-056):
  - it redacts the credential header, cookies, `Set-Cookie`, `/api/auth/*` query strings, tokens and bodies;
  - it logs no client IP or any value derived from one;
  - rejected requests and failed sign-ins are logged here.

  Add a CI step that searches the test run's log output for cookie values, `code=` and the test tokens, and fails if any appears. → tests (SR-03): a request with a cookie, a bearer, an auth `code` and a body goes through the logger and none of them appears
- [ ] T058 CDK assertion: API log retention is 30 days, and no CloudFront access logging is enabled without query-string and cookie exclusion (FR-056) → test

### PR 2.8: Site security headers and the `/admin` shell

- [ ] T059 CSP measurement (research R11): read the Next.js CSP guide in `node_modules/next/dist/docs/`, build, and list the inline scripts per page. **Stop and report** if no single cacheable strict policy fits; otherwise record the policy (FR-006) → the measurement in the PR
- [ ] T060 Site-wide security headers: the CSP from T059, `frame-ancestors 'none'`, `base-uri 'none'`, and `form-action 'self'` plus the Cognito domain, through a CloudFront response headers policy or `next.config.ts` (FR-006) → e2e (SR-01): the headers are present on a public page, `/admin` and an API path
- [x] T061 `src/app/admin/page.tsx` and `src/app/admin/signed-out/page.tsx` (FR-002):
  - a static shell that calls `GET /api/auth/session`;
  - on 401 it redirects to `/api/auth/login`;
  - otherwise it shows the email and a sign-out button, which calls logout with the CSRF header and then opens Cognito's logout URL.

  → a Playwright smoke test with the API mocked, plus an axe check; e2e (SR-01): `document.cookie` holds no session ID
- [x] T062 `next.config.ts`: `/admin/:path*` headers placed after the catch-all (`private, no-store`, `noindex, nofollow`, `no-referrer`); `/admin` absent from the sitemap, navigation and `robots.txt` (FR-003, FR-004) → e2e (SR-04, SR-18)
- [x] T063 Site stack: an `/admin*` behavior to the Next.js origin with caching disabled and the policy of FR-012 (FR-012) → CDK assertions (SR-04)
  - Note: the origin request policy forwards no cookie and none of the API headers, only the Next.js router headers and `_rsc`: the shell is static and its data comes from the API paths, which have their own policy.
- [ ] T064 CDK assertions: public behaviors and `/api/chat` forward no cookies, and the response headers policy is attached to every behavior (FR-012, FR-006) → test
  - Note: the cookie half is done (every behavior but the API origin's forwards and keys no cookies, with and without the API routes). The response headers half waits on T060: no behavior has a response headers policy yet, so the test only asserts that all behaviors share the same one or none. If T060 picks CloudFront, replace that guard with a positive assertion; if it picks `next.config.ts`, the API origin needs its own way to send the CSP.

### PR 2.9: Deployed security check

- [x] T065 `tools/deploy-checks/check-security.ts` and `npm run check:security` (research R12). It covers every deployed row of the list below, plus:
  - the database role mapping: a signed-in request succeeds;
  - concurrent last-seen writes on DSQL: 10 parallel requests just after the one-minute mark lead to no error.

  → a unit test against a local fake
  → its rows: site and `/admin` headers (the CSP row passes once T060 lands), `/admin` not cached or listed, API headers and no caching, signed-out and wrong-credential answers, the sign-in redirect and cookie attributes, the callback failure redirect, the function URL refusal, and with the session: reads, the echo write, three CSRF and `Origin` refusals, the parallel requests, sign-out and the old cookie refused. Until T060 is in, the two CSP rows fail; until T068 is in, the four rows that write to the echo route get 404.
- [ ] T066 Set the API's reserved concurrency once the quota is granted (FR-067) → CDK assertion; **Owner** deploys
- [ ] T067 **Owner** runs quickstart stage 2 and the check, and records the results in the PR → all rows `ok`

### Stage 2 exit

#### Security verification list

| SR | In stage 2 | Implemented in | Verified by |
|---|---|---|---|
| SR-01 | yes | site: `next.config.ts` or the CloudFront headers policy (CSP); `auth/adapters/inbound/http/auth-cookies.ts` (HttpOnly) | T060 header e2e, T061 cookie e2e, T065 deployed headers |
| SR-02 | yes | `auth/adapters/inbound/http/csrf.ts`, called by `session.guard.ts` | T052 tests; T065 deployed: a write without CSRF → 403 |
| SR-03 | yes | `platform/logging/redact.ts`; `complete-sign-in.ts` (no token in the redirect) | T045 and T057 tests; T057's CI log search |
| SR-04 | yes | `platform/http/api-response-headers.middleware.ts`; CDK behaviors; `next.config.ts` for `/admin` | T070 test; T020 and T063 CDK; T062 e2e; T024 and T065 deployed: `X-Cache` never `Hit` |
| SR-05 | yes | `session.guard.ts`, `permission.decorators.ts`, `auth/domain/permissions.ts`; `undeclared-routes.ts` | T054 matrix; T051 route check |
| SR-06 | yes | `auth/adapters/outbound/cognito/jose-token-verifier.ts` | T043 tests |
| SR-07 | deferred | personal access tokens are not planned yet |  |
| SR-08 | yes | `infra/` stacks and bootstrap templates | T014 (with cdk-nag), T015, T016 and T031 assertions; T018 negative checks |
| SR-09 | yes | `platform/http/zod-body.pipe.ts`; Drizzle queries in `drizzle-session-store.ts`; `apps/api/eslint.config.mjs` | T069 strict schemas; T032–T036 parameterised queries; T033 lint rule |
| SR-10 | partly | `infra/lib/auth-stack.ts` (MFA), `infra/lib/api-stack.ts` (concurrency) | T041 MFA, T066 concurrency; the malformed-token fast path comes with tokens |
| SR-11 | yes | `.github/workflows/`; `infra/lib/github-deploy-stack.ts` | T007, T022 and T029 SHA pins; T016, T017 and T031 trust subjects; T073 daily vulnerability check |
| SR-12 | yes | GitHub secret scanning with push protection (a repository setting); `config/config.ts` (never prints values) | T029 the setting, turned on by the owner; T072 test; **Owner** confirms secret scanning and push protection are on |
| SR-13 | deferred | no stored user text and no MCP tools yet |  |
| SR-14 | yes | `drizzle-session-store.ts` (audit row in the same transaction); grants in `platform/db/migrations/` | T037 and T056 tests |
| SR-15 | yes | `platform/http/error.filter.ts` | T055 tests |
| SR-16 | yes | The origin secret (H(b)): CloudFront's custom header (`infra/`) and the middleware in `platform/http/` | T024 deployed direct-origin check |
| SR-17 | yes | `auth/domain/session.ts`, `authenticate-request.ts`, `sign-out.ts` | T046 and T047 fake-clock tests; T065 deployed: the old cookie after sign-out → 401 |
| SR-18 | yes | `next.config.ts`, sitemap and `robots.txt` | T062 e2e |
| SR-19 | yes | `auth/domain/return-to.ts`, `start-sign-in.ts`, `complete-sign-in.ts`, `auth-cookies.ts` | T044 and T045 tests |
| SR-20 | deferred | no MCP tools yet |  |
| SR-21 | partly | `auth/domain/credential-kind.ts`, applied by `session.guard.ts` | T049 tests (a cookie on MCP, a bearer on v1, both); the token-only path comes with tokens |
| SR-22 | deferred | no salary data yet |  |
| SR-23 | yes | `session.guard.ts` (no credential → reject before any port); `start-sign-in.ts` (no store) | T044 and T054 no-database tests; T027 |

#### Checklist

- [ ] Every "yes" row passes locally and in the deployed check
- [ ] SC-001 holds for the placeholder routes; SC-002 and SC-003 hold
- [ ] Sign-in, the `/admin` shell, sign-out and idle expiry tried by hand on the deployed site
- [ ] **Stop for review.** No feature work is planned before this review.

---

## Open decisions

Found while comparing these documents with PRs #35 to #41; none is decided yet.
- **Local sign-in.** The local Cognito client calls back to `http://localhost:3000/api/auth/callback`,
  but the API accepts only an https `COGNITO_REDIRECT_URI`, and `next dev` has no route from
  `/api/*` to the API on port 4000. Allowing `http:` for loopback hosts and adding that route would
  make local sign-in work.

## Not planned yet

These are planned after the stage 2 review:
- Kanban (US2), Kanban MCP and personal access tokens (US3), job search and its MCP (US4);
- their requirements: FR-032, FR-035, FR-040 to FR-042, FR-057, FR-060 to FR-066;
- SR-07, SR-13, SR-20, SR-22, and the rest of SR-10 and SR-21;
- SC-004 and SC-005.

## Dependencies

Every PR merges into the integration branch (see "Branches and progress"), never straight into `main`.

- **Stage 1**:
  - PRs merge in order 1.1 → 1.8; 1.2 and 1.3 can swap.
  - 1.9 only if 1.8 fails.
- **Stage 2**: its API code is already in five stacked PRs (#36 to #40); its infrastructure PRs and
  deployed checks need stage 1's exit.
  - 2.1 → 2.2 → 2.5, in order.
  - 2.3 is dropped; 2.4 can run alongside 2.2.
  - 2.6 and 2.7 come after 2.5.
  - 2.8 can start after 2.4, because it needs the Cognito domain for `form-action`.
  - 2.9 comes last.
