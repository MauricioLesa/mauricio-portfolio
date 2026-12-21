# Research: Private API and Admin Area (stages 1 and 2)

Decisions for [plan.md](./plan.md). Items marked *verify* are confirmed by a named task before the
code that depends on them merges.

## R1. Running NestJS on Lambda

- **Decision**: the Nest app is an ordinary HTTP server (Express platform) started by `main.ts`,
  run on Lambda through the AWS Lambda Web Adapter layer, as the site already does
  (`WEB_ADAPTER_LAYER_ARN` in `infra/lib/portfolio-stack.ts`). Node.js 22, arm64, 512 MB to start.
  The function is named `portfolio-api-server`.
- **Rationale**: one hosting pattern for both functions; the same server runs locally, in tests and
  on Lambda; no Lambda-specific adapter code.
- **Alternatives**:
  - `@codegenie/serverless-express`: an extra dependency and a Lambda-only entry point.
  - The Fastify platform: faster, but Express is Nest's default and better documented for guards and
    cookies.

## R2. CloudFront behaviors and the public `/api/chat`

- **Decision**:
  - Keep the site's `/api/*` behavior to the Next.js function unchanged.
  - Add `/api/v1/*`, `/api/auth/*`, `/api/mcp/*` and `/api/health` ahead of it, pointing to the API
    origin. CloudFront evaluates behaviors in order, so these four match first, and everything else
    under `/api/` (today only `/api/chat`) behaves exactly as now.
  - The four API behaviors use a custom cache policy with minimum and default TTL 0 and a 1-second
    maximum (CloudFront allows no header in the key of a policy whose TTLs are all 0), whose key includes
    `Authorization`, and the API sends `no-store`. That is the only way CloudFront passes the viewer's `Authorization` header on
    every method; the managed CachingDisabled policy drops it on GET and HEAD.
  - Stage 2 adds `/admin*` to the Next.js origin with caching disabled.
- **Rationale**: open question E's recommended answer, and the smallest change to a working route.
- **Verified by**: a CDK assertion on the behavior order, origins and TTLs (T020); the deployed
  check also calls `/api/chat` (T024).

## R3. Values the two stacks exchange

- **Decision**: deploy-time values, never cross-stack references.
  - The API needs nothing from the site stack: its function URL is public and checks the origin
    secret (R14). Both stacks read the secret's version from the repository variables
    `API_ORIGIN_SECRET_VERSION` and `API_ORIGIN_SECRET_PREVIOUS_VERSION`.
  - The API stack outputs `ApiOriginDomain`; the owner stores it as `API_ORIGIN_DOMAIN`, and the
    site's `deploy.yml` passes it as context `apiOriginDomain`. When it is unset, the site stack adds
    no API behaviors, so site deploys keep working before the API exists.
  - The API stack outputs `ClusterArn` (stage 2); the owner passes it as context `apiClusterArn`
    when deploying `GithubApiDeployStack` by hand, which adds the migration role.
- **Rationale**: neither stack depends on the other at deploy time, so there is no cycle (spec open
  question H note), and FR-014 ownership stays as specified.
- **Alternatives**:
  - SSM lookups at synth: they need AWS credentials in synth and cache values in
    `cdk.context.json`.
  - One CDK app for both stacks: the API deploy could then synthesise and touch the site stack.

## R4. Separating the two deploys (FR-013, FR-014)

The GitHub roles only assume CDK bootstrap roles. The bootstrap **deploy role** makes the
CloudFormation calls, and the bootstrap **execution role** creates the resources. When an existing
stack is updated, CloudFormation reuses that stack's execution role. So both kinds of role must be
limited, in both bootstraps.

- **Decision**:
  1. **Two bootstrap templates kept in the repository.** Both are generated from
     `cdk bootstrap --show-template --json` for the pinned CDK version (`infra/bootstrap/base.json`),
     then patched in code (`infra/lib/bootstrap-templates.ts`); a test checks each file is exactly
     its patch of the base. JSON needs no YAML package.
     - `infra/bootstrap/api.json`:
       - qualifier `papi`, toolkit stack `CDKToolkitApi`;
       - its deploy role may run CloudFormation actions only on the stack `ApiStack`;
       - its execution role gets the policy in point 2.
     - `infra/bootstrap/site.json`: the default qualifier and toolkit stack, with one change. The
       deploy role gets an explicit deny of CloudFormation actions on `ApiStack`,
       `CDKToolkitApi`, `GithubDeployStack`, `GithubApiDeployStack` and `PortfolioAuthStack`, and the execution role gets the guardrail in point 3.
       - A deny is used rather than an allow list, so the owner's manual deploys of the other stacks
         (the us-east-1 certificate stack) keep working.
  2. **The API execution policy** allows only what `ApiStack` creates, each scoped to names
     starting `portfolio-api-` or to path `/portfolio-api/`:
     - Lambda functions, permissions and URL configuration;
     - log groups;
     - SSM parameters;
     - IAM roles and policies (see below);
     - DSQL; no Cognito, whose pool is in its own stack (R6);
     - the bootstrap's own asset bucket.

     Rules for IAM:
     - `iam:CreateRole`, `iam:PutRolePolicy`, `iam:AttachRolePolicy` and
       `iam:PutRolePermissionsBoundary` require the condition `iam:PermissionsBoundary` equal to
       the policy `boundary-for-portfolio-api`, which the same template creates. Its name is outside
       the `portfolio-api-*` pattern, and the execution policy explicitly denies
       `iam:CreatePolicyVersion`, `iam:SetDefaultPolicyVersion`, `iam:DeletePolicyVersion` and
       `iam:DeletePolicy` on it, and `iam:DeleteRolePermissionsBoundary` on every role, so the
       boundary can be neither widened nor removed.
     - That boundary allows only the API runtime's actions (`dsql:DbConnect`, logs, SSM reads under `/portfolio-api/`). The origin secret needs no runtime permission: CloudFormation resolves it at deploy time (R14).
     - `iam:PassRole` is limited to roles under `/portfolio-api/` and `iam:PassedToService` to
       `lambda.amazonaws.com`.

     AWS allows some create actions only on `*`, such as `dsql:CreateCluster`. It is listed by
     name, with a request-tag condition `project=portfolio-api` if the service supports one.
     Stage 1 needs none: DSQL is not in the policy yet, and T031 adds it with the cluster. The runtime
     boundary already limits `dsql:DbConnect` to clusters tagged `project=portfolio-api`.
  3. **The site guardrail** denies, on the site's execution role:
     - Lambda actions on `portfolio-api-*` functions;
     - logs actions on `/aws/lambda/portfolio-api-*`;
     - SSM actions under `/portfolio-api/`;
     - all DSQL actions;
     - Cognito actions on pools tagged `project=portfolio-api`;
     - IAM changes and `iam:PassRole` under `/portfolio-api/`;
     - Secrets Manager actions on `portfolio-api/*`;
     - IAM and STS on the `cdk-papi-*` roles and the API deploy role: the bootstrap roles trust the
       whole account, so an administrator role could otherwise assume them;
     - S3 and ECR on the `papi` asset bucket and repository: a file put there would run as the API;
     - every action but reading on the origin secret parameter (R14) and the `papi` version parameter;
     - CloudFormation on the stacks the site deploy role is denied: CloudFormation runs a stack with
       the role stored on it, without `iam:PassRole`, so a site role could otherwise update `ApiStack`
       as the `papi` execution role;
     - any role created or changed without the site boundary `boundary-for-portfolio-site`;
     - every IAM action but reading and managing roles (users, keys, groups, policy versions,
       identity providers and boundary removal are all refused), and any IAM action on that
       boundary, the site bootstrap's own roles or the GitHub OIDC provider;
     - Identity Center, Organizations and account settings.

     Left open, on purpose: `iam:PassRole` on roles without a boundary that the site did not make,
     and the site's CloudFront, which fronts the API and reads the origin secret, so the site chain
     can always reroute or read API traffic. FR-014 is about changing the API's resources.

     The guardrail binds only the execution role itself; a role the site stack creates (a custom
     resource's, say) would otherwise act with its own permissions. So the same denies, with an allow
     of everything else, form the site boundary, which `PortfolioStack` and `GithubDeployStack` put
     on every role (`infra/lib/site-boundary.ts`).
  4. **GitHub roles.** A new stack, `GithubApiDeployStack`, holds:
     - the API deploy role, under path `/github-deploy-api/`, trusted only by `<OIDC subject prefix>:environment:AWS deploy API` and
       allowed only `sts:AssumeRole` on the `cdk-papi` deploy and file-publishing roles (the lookup
       role has `ReadOnlyAccess` to the whole account, and `ApiStack` makes no lookups);
     - in stage 2, a migration role trusted only by `environment:AWS migrate API` (R10).
- **Rationale**: this is what FR-014's per-stack execution role and stack-name limit mean once the
  CDK role chain is accounted for.
- **Verified by**:
  - YAML tests on both templates' patches (T015);
  - CDK assertions on the GitHub roles (T016);
  - deployed negative checks the owner runs once (T018): the site chain's `cdk deploy ApiStack`,
    `GithubDeployStack`, `GithubApiDeployStack` and `PortfolioAuthStack`
    are denied, and the API chain's `cdk deploy PortfolioStack` is denied.
- **`GithubApiDeployStack`**: it holds the API deploy role and, from stage 2, the migration role. It
  uses `CliCredentialsStackSynthesizer` from its first deploy, so CloudFormation runs it with the
  owner's credentials and never with a bootstrap execution role. A role added to `GithubDeployStack`
  would not get that: CloudFormation keeps using the execution role a stack was first deployed with,
  the site's, so the site guardrail could not deny changes to it without also blocking the owner's
  own updates. The site deploy role's deny covers both GitHub stacks, and the `papi` deploy role
  reaches neither.

## R5. Where sessions live

- **Decision**: Aurora DSQL, the API's database (FR-050), in the API stack.
- **Rationale**: sessions must be shared by every Lambda instance, revocable on the next request,
  and carry last-seen and absolute expiry (FR-025, FR-026). DSQL is needed from stage 3 anyway.
- **Alternatives**:
  - A DynamoDB table with TTL: a good fit for sessions, but a second data store.
  - The site's DynamoDB table: owned by the site stack.
  - In-memory: not shared between instances.
  - Signed cookies only: they can't be revoked.
- **DSQL constraints applied**:
  - UUID keys;
  - one DDL per migration step;
  - a custom migration tracking table;
  - retries on SQLSTATE `40001` (FR-054);
  - last-seen written at most once a minute (FR-026); a conflicting last-seen write is ignored.

## R6. Cognito configuration

- **Decision** (confirmed in T040, December 2026):
  - **Stack**: `PortfolioAuthStack` (`infra/bin/auth.ts`, `infra/lib/auth-stack.ts`), a CDK app of
    its own with `CliCredentialsStackSynthesizer`: it deploys only with the owner's credentials,
    never through bootstrap roles, and the API execution policy has no Cognito action (R4). The
    site's deploy chain is shut out by T015: its deploy role is denied this stack, and its
    guardrail denies Cognito on pools tagged `project=portfolio-api`, which this stack tags. The
    pool keeps deletion protection and a retain policy.
  - **Pool**: one user pool in us-east-2 on the **Essentials** plan. Self-signup off, sign-in by
    email, account recovery by email only, Cognito's built-in email sender.
  - **MFA**: required, authenticator app (TOTP) only; no SMS or email codes. A strong password
    policy, with temporary passwords valid for 3 days.
  - **Groups and login**: group `admin`. Managed login version 2 on a Cognito prefix domain
    (`<prefix>.auth.us-east-2.amazoncognito.com`); the prefix comes from CDK context
    `cognitoDomainPrefix`. Each client uses Cognito's default style.
  - **Two app clients**:
    - production: callback `https://<site>/api/auth/callback`, sign-out URL
      `https://<site>/admin/signed-out`, both built from the site's existing `siteUrl` setting;
    - local: the same paths on `http://localhost:3000` (context `localOrigin` changes it; only a
      loopback host is accepted, and `siteUrl` may not be one). Not usable yet: the API accepts
      only an https `COGNITO_REDIRECT_URI`, and nothing routes the local site's `/api/*` to the
      API (open decision in tasks.md).
  - **Client type**: public, no client secret, authorization code grant with PKCE (S256) only,
    scopes `openid email`, no other sign-in flow (only `ALLOW_REFRESH_TOKEN_AUTH`, which CDK always
    adds), prevent user existence errors on, token revocation on.
  - **Token lifetimes**: access 5 minutes, ID 5 minutes, refresh 60 minutes (Cognito's minimum).
    The API verifies the tokens once at the callback and never keeps the refresh token (R7), so a
    longer lifetime would only widen what a leak exposes. The managed login session for one sign-in
    (password, first-time TOTP enrolment) may take 10 minutes.
  - **Users**: none in code. The admin is created once with the AWS CLI (quickstart), so no email
    address is in the repository.
- **Findings** (T040):
  - **Tiers**: Lite and Essentials each have 10,000 free monthly active users, and that free tier
    does not end after the first 12 months. Plus has no free tier. One admin therefore costs $0.
    Sign-ins, token refreshes and the prefix domain are not billed separately.
  - **Features**: authenticator-app MFA and groups are in every tier. Managed login version 2,
    passkeys and email codes need Essentials or Plus. Threat protection needs Plus; it guards
    against credential stuffing at scale, which a pool with one user, no self-signup and required
    MFA hardly faces.
  - **Lifetimes**: access and ID tokens 5 minutes to 1 day; refresh tokens 60 minutes to 10 years.
  - **Email**: the built-in sender allows 50 emails a day per account, enough for one admin.
  - **Passkeys**: they work on the prefix domain as a first factor with user verification; they
    can't be a second factor after a password. Left for later.
- **Rationale**: PKCE protects the code exchange without a stored client secret.
- **Alternatives**: a confidential client with a secret in Secrets Manager. That is one more secret
  for little gain. Lite: the same price, without managed login version 2 or passkeys.
- **Sources**: Cognito pricing; "User pool feature plans", "Quotas in Amazon Cognito" and
  "Authentication flows" in the Cognito developer guide; the `CreateUserPoolClient` reference.

## R7. Token handling (FR-024, FR-031, open question J)

- **At the callback**:
  - The API exchanges the code with the PKCE verifier and receives ID, access and refresh tokens.
    It never reads the refresh token.
  - It verifies the **access token** with `jose`: RS256, JWKS cached by `kid`, issuer, `client_id`,
    `token_use=access`, `exp` with 60 s skew.
  - It verifies the **ID token**: same signature and issuer checks, `aud` equal to the client ID,
    `token_use=id`, and `nonce` equal to the one in the sign-in cookie.
  - It requires the same `sub` in both tokens, and `cognito:groups` to contain `admin`.
  - It stores the role and the email (from the ID token), then discards every Cognito token.
- **After the callback**: the session's role is fixed at sign-in. There is no refresh and no role
  re-check; the idle (30 minutes) and absolute (8 hours) limits end the session.
- **Sign-out**: the API revokes its own session, calls nothing at Cognito, and answers with Cognito's
  logout URL. The page then sends the browser there, which ends Cognito's managed-login session.
- **Rationale**: with a single admin user, a role re-check rarely has anything to catch. Storing no
  Cognito token means fewer secrets at rest, no KMS key and less code in the auth path. The
  trade-off: a Cognito user who is disabled or removed from `admin` keeps an open session until its
  idle (30 minutes) or absolute (8 hours) limit, or sign-out.
- **Alternatives** (for when more users or roles exist, since a role re-check is then needed again):
  - store the refresh token encrypted with a KMS key, and refresh every 15 minutes;
  - have the API call Cognito's `AdminGetUser` with its own IAM role every 15 minutes (no stored
    token, no KMS).

## R8. Cookies, CSRF, sign-in state and the credential kind per route group

- **Cookies**:
  - **Session cookie** `__Host-session`: HttpOnly, Secure, SameSite=Lax, Path=/, no Max-Age (the
    server enforces expiry). It holds 32 random bytes.
  - **CSRF cookie** `__Host-csrf`: not HttpOnly, same other attributes. Its random value is also
    stored on the session. The admin UI sends it back in an `X-CSRF-Token` header (double submit
    plus a server match).
  - **Sign-in cookie** `__Host-signin`: HttpOnly, Max-Age 600.
    - It holds the `state`, the PKCE verifier, the `nonce`, the validated `returnTo` and its
      issue time.
    - It is cleared by the callback, whatever the outcome, so it is single use. Cognito also
      accepts an authorization code only once.
    - Login therefore writes nothing to the database.
    - The cookie can only be set by our own origin over HTTPS (`__Host-`), and JavaScript can't read
      or write it (HttpOnly). The verifier in it is useless without the code, which only Cognito
      issues to our callback URL.
- **Credential kind**: the global guard (`session.guard.ts`, using `auth/domain/credential-kind.ts`) first classifies the request's credential as cookie,
  bearer or none.
  - `/api/v1/*`, `/api/auth/session` and `/api/auth/logout` accept only the cookie;
  - `/api/mcp/*` accepts only a bearer;
  - the wrong kind, or both, answers 400.
- **Order of checks on a cookie request**: access declaration, credential kind, then on writes the
  `Origin` and a present `X-CSRF-Token` (all before any database call). Then the session is read and
  its state checked, and on writes the token is compared with the session's. Only then the last-seen
  write and the route's permission. A write refused for its Origin or CSRF token therefore never
  writes to the database.
- **Verified by**: the tests listed under SR-02, SR-19, SR-21 and SR-23 in [tasks.md](./tasks.md).

## R9. New dependencies (constitution VIII)

| Package | Stage | Why the platform or existing code can't do it |
|---|---|---|
| `@nestjs/core`, `@nestjs/common`, `@nestjs/platform-express`, `reflect-metadata`, `rxjs` | 1 | The framework chosen by the spec; its required runtime pieces |
| `@electric-sql/pglite` (dev) | 2 | PostgreSQL in the test process for the session store's tests |
| `zod` | 1 | Already used by the site; constitution II requires it |
| `cdk-nag` (dev, `infra/`) | 1 | SR-08 asks for it or an equivalent rule pack; writing the same checks by hand is larger |
| `jose` | 2 | Maintained JWKS fetching and JWT verification with algorithm pinning |
| `drizzle-orm`, `pg` | 2 | The spec's ORM (FR-050) and its PostgreSQL driver |
| `@aws-sdk/dsql-signer` | 2 | Generates DSQL IAM auth tokens |

No HTTP client library: Cognito's token endpoint is called with `fetch`. No cookie
library: a small parser in `auth/adapters/inbound/http/auth-cookies.ts` handles the three cookies.

## R10. Database access and migrations (FR-015, FR-051, FR-052)

- **Connection**:
  - The API connects with `pg` over TLS with certificate verification. The password is an IAM token
    from `DsqlSigner` for the database role `api`, which is mapped to the Lambda's IAM role
    (`dsql:DbConnect` only).
  - There is one connection per Lambda instance, replaced before 55 minutes (built: after 50).
- **Migrations**:
  - The steps are `apps/api/src/platform/db/migrations/steps.ts`, one statement each, compiled with the API.
    `apps/api/src/platform/db/migrate.ts` applies each step's statement in its own transaction, written
    with `IF NOT EXISTS` (or `OR REPLACE`, or a `GRANT`) so a rerun is safe; `CREATE ROLE`, which has no
    `IF NOT EXISTS`, counts "already exists" as done. It then records the step in `schema_migrations` in a
    separate transaction, because DSQL doesn't allow DDL and DML in one transaction.
  - The unique index is `CREATE UNIQUE INDEX ASYNC IF NOT EXISTS`; the runner waits for its job with
    `sys.wait_for_job` before the next step. The session-key hash is hex `text`: DSQL can't index `bytea`.
  - The build job's `api.zip` contains the compiled runner (`dist/platform/db/migrate-cli.js`) and its
    dependencies; the migrate job unzips it and runs it, with no checkout and no `npm install` in a
    job that holds an AWS token. The runner connects as `admin` with `getDbConnectAdminAuthToken`.
  - A separate job of the Deploy API workflow runs that bundle, in the GitHub environment
    `AWS migrate API` (required reviewer), assuming the migration role. That role is allowed
    `dsql:DbConnectAdmin` on the cluster ARN given as context (R3), and nothing else.
  - The migrations create the database role `api` (`CREATE ROLE api WITH LOGIN`), map it to the API's
    IAM role (`AWS IAM GRANT api TO '<role ARN>'`, run as `admin`), and grant it:
    - `USAGE` on schema `public`;
    - `SELECT`, `INSERT`, `UPDATE` and `DELETE` on `sessions`;
    - `INSERT` and `SELECT` only on `audit_entries`;
    - `EXECUTE` on `delete_expired_audit_entries`, a `SECURITY DEFINER` PL/pgSQL function that deletes at
      most 1,000 audit entries older than both its cutoff and `now()` minus 30 days (FR-056's retention
      without giving the API `DELETE` on the audit log). `EXECUTE` is revoked from `PUBLIC`.
- **Retention cleanup**: `CleanUpSessions` runs after a response (not before it), at most once an hour
  per instance, and never twice at once on one instance. It deletes ended sessions and audit entries
  older than 30 days, one batch of at most 1,000 rows per table and run (under DSQL's 3,000-row
  transaction limit), so it holds the instance's one connection only briefly; the next run takes the
  rest. Two instances may run at once: the deletes are idempotent, and a run that gets `40001` stops
  and waits an hour. A failed run is tried again after 5 minutes. No scheduler and no extra AWS resource.
- **Index builds**: after an index step the runner checks `pg_index.indisvalid` and stops without
  recording the step if the index is missing or invalid (a failed unique build leaves an invalid index
  that `IF NOT EXISTS` would skip); the index must then be dropped by hand.
- **Lint rule**: raw SQL helpers (`sql.raw`, string-built queries) are banned outside
  `apps/api/src/platform/db/migrations/` (SR-09).
- *verified* 2026-12-19 in the Aurora DSQL user guide ("Using database roles with IAM roles"): the
  mapping syntax above, and that the role needs `WITH LOGIN`. Not yet confirmed and proven only by the
  first deployed run (T065): whether `AWS IAM GRANT` may be repeated, whether the ARN may include the
  role's path (`role/portfolio-api/portfolio-api-server`), whether `SECURITY DEFINER` and `SET
  search_path` are accepted on a function, and whether `DELETE ... WHERE id IN (SELECT ... LIMIT n)`
  is. Local tests run the same steps on PGlite, without the IAM mapping.
- **Viewer location** (FR-056's exception): the API reads `CloudFront-Viewer-Address`, `-Country`,
  `-Country-Region` and `-City`, which the site stack's API origin request policy forwards. CloudFront
  documents the IPv4 address form (`198.51.100.10:46532`) and percent-encodes non-ASCII city names; the
  IPv6 form and whether CloudFront replaces a viewer-sent header of the same name are not stated, so the
  parser accepts both `ip:port` and `[ip]:port` and anything else is unknown. The values are stored
  for review only and never used for an access decision.

## R11. Content-Security-Policy on a statically cached site (FR-006)

- **Decision**: try a hash-based policy first. In T059:
  1. Read the Next.js CSP guide in `node_modules/next/dist/docs/` (AGENTS.md).
  2. Build the site and list every inline script Next.js emits on each public page and on
     `/admin`.
- **If the inline scripts are the same on every page**, or can be moved to files: the CSP is one
  static header with script hashes plus `'strict-dynamic'` and no `'unsafe-inline'`.
- **If they differ per page** (likely with the App Router's streamed payloads), one cacheable header
  can't list them. T059 then stops and the choice goes back for review with the measured facts:
  - (a) per-request nonces, which make public pages dynamic and uncached;
  - (b) `'unsafe-inline'` scripts on public pages only, every other directive strict, and open
    question I's subdomain as the real separation;
  - (c) per-page hashes added at build time to a per-path header map.
- *verify*: T059.

## R12. The deployed checks

- **Usage**:
  - `tools/deploy-checks/check-api-origin.ts` (stage 1) and `tools/deploy-checks/check-security.ts` (stage 2) take
    `--site` and `--origin`, print a table of check, expected and actual, and exit non-zero on any
    failure.
  - They need no AWS credentials, and they never print response headers or bodies, only pass or
    fail and status codes.
- **The one secret they handle**: the stage 2 script's signed-in rows use a session cookie the owner
  copies from the browser.
  - The script reads it from a hidden terminal prompt (not an argument, an environment variable or
    shell history).
  - It sends the cookie only over HTTPS and only to the `--site` host, never to `--origin`.
  - It keeps the cookie only in memory.
  - The script ends by signing that session out.
- **Origin check for H**: the placeholder echo endpoint reports:
  - the byte count of the body;
  - `bearerReceived`, true only if an `Authorization` header with the `Bearer` scheme arrived. It
    never reports the value, and it is not fooled by a signature header CloudFront adds itself.

  A control row sends no header and must get `false`. The field stays until the placeholder routes
  are removed.

## R13. Code layout: hexagonal modules (ports and adapters)

- **Decision**: each feature module in `apps/api/src/` is a hexagon with a light split inside:
  - `domain/`: pure TypeScript rules, no I/O;
  - `application/`: use cases, and in `application/ports/` the interfaces they need;
  - `adapters/inbound/`: what calls the use cases (HTTP now, MCP later);
  - `adapters/outbound/`: what the ports are bound to (DSQL, Cognito);
  - `<module>.module.ts`: the Nest module that binds each port to its adapter.

  Technical pieces with no domain (database connection, logging, error filter, response headers,
  body validation) live in `platform/`. Settings are read once in `config/`. The health and
  placeholder routes stay plain controllers.
- **Rationale**:
  - REST and MCP will call the same use cases, so validation and permissions are written once.
  - The security rules (session expiry, permissions, `returnTo`) are tested as plain
    functions with fakes, without AWS.
  - Each outbound adapter has one narrow integration test.
- **Alternatives considered**:
  - Onion: the same dependency rule, but with more rings; Kanban and jobs have too little domain
    logic to fill them.
  - Plain Nest layers (controller → service → repository): services end up importing Drizzle and
    the AWS SDK, so the rules can't be tested without them.
- **Rules**:
  1. `domain/` imports only `domain/` and `shared/domain/`.
  2. `application/` imports only its own `domain/`, its own `ports/`, `shared/domain/` and
     `shared/application/ports/`.
  3. So neither imports Nest, Drizzle, `pg`, `jose`, the AWS SDK, `node:` modules, Express,
     `platform/` or any adapter. ESLint enforces rules 1 to 3 as allow-lists, with a failing fixture
     per rule (T071).
  4. HTTP details live in inbound adapters or `create-app.ts`: cookies, headers, CSRF, the
     `Origin` check, and the absence of CORS.
  5. Another module uses auth only through `@Public()`, `@RequirePermission()` and the global guard,
     never its internals.
  6. Ports are bound with explicit `@Inject(TOKEN)` tokens, so dependency injection doesn't depend
     on emitted decorator metadata, which Vitest's transformer doesn't produce.
  7. Not used: generic base repositories, domain events, CQRS, a mediator or command bus.
  8. Use cases return a result (success or a failure reason) and never log. The inbound adapter
     logs the outcome through `platform/logging`, so failed sign-ins are logged without a logger
     port.
  9. Ports take the session ID from the cookie; `drizzle-session-store.ts` hashes it with SHA-256
     before any query or write, so the ID itself is never stored (FR-027).
- **Audit and transactions**: every audited action changes a session (sign-in creates one;
  sign-out and a new sign-in in the same browser revoke one). So `SessionStore.create` and
  `SessionStore.revoke` take the audit entry, and the DSQL adapter writes both rows in one
  transaction (FR-053). At the callback, `create` also takes the old session to revoke, so revoking
  it and creating the new one are one transaction too. This needs no separate unit-of-work port.

## R14. API origin protection (open question H, decided 2026-12-19)

- **Decision**: option (b). The API runs on an ordinary Lambda function, like the site, behind a
  function URL with auth `NONE`. CloudFront adds the header `x-origin-secret` to every request to
  that origin, and the API answers 403 to any request without a matching value
  (`apps/api/src/platform/http/origin-secret.middleware.ts`):
  - The check runs before the body is parsed or any route runs. The comparison is in constant time
    (SHA-256 of both values).
  - On Lambda (`AWS_LAMBDA_FUNCTION_NAME` set), the API refuses to start without `ORIGIN_SECRET`.
    Off Lambda, with no secret set, there is no check, so local runs and tests need none.
  - The header name contains `secret`, so the log redaction already drops it (FR-056).
  - CloudFront passes the caller's body and `Authorization` header through unchanged.
- **Why not (a)**:
  - Origin access control on an ordinary function URL signs requests itself. It needs the caller's
    `x-amz-content-sha256` on every POST and replaces the caller's `Authorization` header.
  - The origin that avoids both is a Lambda Web Function (OAC signing `always-amz-auth`,
    `lambda:InvokeWebFunctionEndpoint`). It has fixed 2 GB instances, Node.js 24 or later, and no
    reserved concurrency. Its memory is billed while an instance stays up between requests, and AWS
    lists no free tier for it.
  - It stays possible later: only the infrastructure would change, not the API code.
- **Storage**: the SSM **String** parameter `/portfolio/api-origin-secret`, created by hand by the
  owner (quickstart). No standing cost.
  - Both stacks read it as a CloudFormation dynamic reference pinned to a version:
    `{{resolve:ssm:/portfolio/api-origin-secret:<n>}}`. The templates hold only the reference.
  - It is not a SecureString because CloudFormation can't put a SecureString into a Lambda
    environment variable or a CloudFront origin header.
  - No package and no runtime permission: the function reads it from its environment.
  - It is under `/portfolio/`, not `/portfolio-api/`, because both stacks' deploys read it.
- **Who can read it**: principals allowed `ssm:GetParameter` on the parameter,
  `lambda:GetFunctionConfiguration` on the API function, or `cloudfront:GetDistributionConfig` on
  the distribution. That is the owner's admin credentials and the CloudFormation execution roles
  during a deploy. It is never in a template, a GitHub variable, a log or a workflow output.
- **Generation**: 48 random bytes in base64 (64 characters), made and stored in one command so the
  value is never shown. The API accepts 32 to 256 characters of base64 or base64url.
- **Rotation**, with no failed request:
  1. Store a new value: `put-parameter --overwrite` prints the new version, n+1.
  2. Set the repository variables `API_ORIGIN_SECRET_VERSION=n+1` and
     `API_ORIGIN_SECRET_PREVIOUS_VERSION=n`, then deploy the API. It accepts both values.
  3. Once the API deploy has succeeded, deploy the site. CloudFront now sends version n+1. Both
     deploys read the same variable, so a site deploy between steps 2 and 3 while the API deploy
     failed would send a value the API refuses: until step 3, deploy the site only after the API.
  4. Clear `API_ORIGIN_SECRET_PREVIOUS_VERSION` and deploy the API again. Only n+1 is accepted.

  A pinned version makes each step a template change, so CloudFormation resolves it again; an
  unpinned reference would keep the old value until something else changed.
- **Deployed check** (T024): through CloudFront, health answers 200, and a POST body and a bearer
  `Authorization` header reach the API. A request straight to the function URL, with no header or a
  wrong one, gets 403.
- **Verified by**: unit tests of the middleware (missing, wrong, prefix and repeated values; no
  route or body parser runs); config tests (required on Lambda); CDK assertions on the dynamic
  references, the URL's auth type and the origin's header; the package smoke test in `api-ci.yml`.
