# Research: Private API and Admin Area (stages 1 and 2)

Decisions for [plan.md](./plan.md). Items marked *verify* are confirmed by a named task before the
code that depends on them merges.

## R1. Running NestJS on Lambda

- **Decision**: the Nest app is an ordinary HTTP server (Express platform) started by `main.ts`,
  run on Lambda through the AWS Lambda Web Adapter layer, as the site already does
  (`WEB_ADAPTER_LAYER_ARN` in `infra/lib/portfolio-stack.ts`). Node.js 22, arm64, 512 MB to start.
- **Rationale**: one hosting pattern for both functions; the same server runs locally, in tests and
  on Lambda; no Lambda-specific adapter code.
- **Alternatives**: `@codegenie/serverless-express` (an extra dependency and a Lambda-only entry
  point); the Fastify platform (faster, but Express is Nest's default and better documented for
  guards and cookies).

## R2. CloudFront behaviors and the public `/api/chat`

- **Decision**: keep the site's `/api/*` behavior to the Next.js function unchanged, and add
  `/api/v1/*`, `/api/auth/*`, `/api/mcp/*` and `/api/health` ahead of it, pointing to the API
  origin. CloudFront evaluates behaviors in order, so these four match first; everything else under
  `/api/` (today only `/api/chat`) behaves exactly as now. Stage 2 adds `/admin*` to the Next.js
  origin with caching disabled.
- **Rationale**: open question E's recommended answer, and the smallest change to a working route.
- **Verified by**: a CDK assertion on the behavior order and origins (T020); the deployed check
  calls `/api/chat` as well (T024).

## R3. How the site stack learns the API origin

- **Decision**: the API stack outputs `ApiOriginDomain`. The owner stores it as the repository
  variable `API_ORIGIN_DOMAIN`, and the site's deploy passes it to CDK as context
  `apiOriginDomain`. When it is unset, the site stack adds no API behaviors, so site deploys work
  before the API exists. Under option H(a), the API stack needs the distribution's ID for its invoke
  permission; it receives it the same way (`SITE_DISTRIBUTION_ID`, context `distributionId`).
- **Rationale**: no cross-stack reference, so neither stack depends on the other at deploy time and
  there is no cycle (spec open question H note); FR-014 ownership stays as specified.
- **Alternatives**: SSM parameter lookup at synth (needs AWS credentials in synth and caches the
  value in `cdk.context.json`); one CDK app with both stacks (the API deploy could then synthesise
  and touch the site stack).

## R4. Separating the two deploys (FR-013, FR-014)

- **Decision**:
  1. A second CDK bootstrap with qualifier `papi`. Its CloudFormation execution policy is a managed
     policy from a small stack the owner deploys once (`bin/api-bootstrap.ts`). It allows only the
     services the API stack uses: Lambda, IAM roles and policies under path `/portfolio-api/`, logs,
     DSQL, KMS, Cognito, SSM parameters under `/portfolio-api/`, Secrets Manager under
     `portfolio-api/` (only if H(b)), and the bootstrap's own asset bucket. Creation actions that
     AWS only allows on `*` (for example `dsql:CreateCluster`, `kms:CreateKey`,
     `cognito-idp:CreateUserPool`) are listed by name, with a condition on the request tag
     `project=portfolio-api` where the service supports it.
  2. `GithubDeployStack` gains a second role, trusted only by the subject
     `<repository OIDC subject prefix>:environment:AWS deploy API`, allowed only `sts:AssumeRole` on
     the four `cdk-papi-*` bootstrap roles. A third role for migrations is trusted only by
     `environment:AWS migrate API` (R10).
  3. The site's default bootstrap execution role gets an extra deny-only managed policy (a
     guardrail): no DSQL, KMS key administration, Cognito, or IAM changes under `/portfolio-api/`,
     and no CloudFormation actions on the stack `ApiStack`. The owner re-runs `cdk bootstrap` once
     to attach it.
- **Rationale**: the GitHub roles only assume bootstrap roles, so the real limit is each bootstrap's
  execution role. Two qualifiers give each deploy its own execution role; the guardrail closes the
  site-to-API direction without rewriting the site's working administrator bootstrap.
- **Verified by**: CDK assertions on every policy statement and trust subject (T016, T017); a
  deployed negative check run by the owner once: from the site's deploy role chain, a `cdk deploy`
  of `ApiStack` is denied (T018).
- *verify*: which DSQL and Cognito create actions accept resource-level conditions (T015).

## R5. Where sessions live

- **Decision**: Aurora DSQL, the API's database (FR-050), in the API stack.
- **Rationale**: sessions must be shared by every Lambda instance, revocable on the next request,
  and carry last-seen and absolute expiry (FR-025, FR-026). DSQL is needed from stage 3 anyway, so
  one store, one IAM auth path and one migration process.
- **Alternatives**: a DynamoDB table with TTL (a good fit for sessions, but a second data store
  that stage 3 would not use); the site's existing DynamoDB table (owned by the site stack, which
  FR-014 forbids the API to depend on); in-memory (not shared, lost on cold start); signed cookies
  only (can't be revoked).
- **DSQL constraints applied**: UUID keys; one DDL per migration step; a custom migration tracking
  table (no `SERIAL`); retries on SQLSTATE `40001` (FR-054); last-seen written at most once a minute
  to avoid write conflicts (FR-026); one-refresher election by a conditional update (FR-025).

## R6. Cognito configuration

- **Decision**:
  - One user pool in us-east-2, self-signup off, sign-in by email.
  - MFA required, TOTP; passkeys if the pool's tier offers them without extra cost (*verify*).
  - Group `admin`.
  - Managed login on a Cognito domain prefix.
  - Two app clients: production (callback `https://<site>/api/auth/callback`, sign-out URL
    `https://<site>/admin/signed-out`) and local (`http://localhost:<port>` only).
  - Both are public clients with no client secret, using the code flow with PKCE (S256), scopes
    `openid email`.
  - Token lifetimes: access 15 minutes, ID 15 minutes, refresh 8 hours (matches the absolute
    session limit).
  - Refresh token rotation on if available (*verify*).
  - Prevent user existence errors on.
- **Rationale**: PKCE protects the code exchange without a stored client secret, so nothing secret
  exists for the API to keep. The 8-hour refresh token can't outlive the session.
- **Alternatives**: a confidential client with a secret in Secrets Manager (one more secret to
  rotate, little gain for a server-side exchange that already uses PKCE).
- *verify* in T040: the pool tier needed for managed login and passkeys, and its free monthly
  active users (SC-005); the minimum refresh token lifetime.

## R7. Token handling (FR-024, FR-031, open question J)

- **Decision**:
  - At the callback, the API exchanges the code (with the PKCE verifier) and receives ID, access and
    refresh tokens.
  - It verifies the access token with `jose`: RS256, JWKS cached by `kid`, issuer, `client_id`,
    `token_use=access`, `exp` with 60 s skew.
  - It reads the role from `cognito:groups` and stores on the session only the KMS-encrypted refresh
    token. ID and access tokens are discarded.
  - When the session's role confirmation is older than 15 minutes, one request per session
    refreshes: it decrypts the refresh token, gets a new access token, verifies it the same way, and
    updates the role and the time. A failure ends the session.
- **Rationale**: the API never calls Cognito-protected resources with the access token; it only
  needs a periodic proof that the user is still enabled and still `admin`. Storing less is safer.
- **Alternative**: store both tokens encrypted (spec wording before this plan); open question J
  decides.

## R8. Cookies, CSRF and the credential kind per route group

- **Decision**:
  - Session cookie `__Host-session`: HttpOnly, Secure, SameSite=Lax, Path=/, no Max-Age, so it is
    a browser-session cookie; the server enforces expiry.
  - CSRF cookie `__Host-csrf`: not HttpOnly, same other attributes; its value is random and stored
    on the session. The admin UI sends it back in an `X-CSRF-Token` header (double submit plus
    server match).
  - Sign-in cookie `__Host-signin`: HttpOnly, at most 10 minutes; it binds the `state`.
  - A middleware before the guard classifies the request's credential: cookie, bearer or none.
    `/api/v1/*` and `/api/auth/*` (except login and callback, which are public) accept only the
    cookie, `/api/mcp/*` only a bearer, and both or the wrong kind answer 400.
- **Verified by**: tests listed under SR-02, SR-19 and SR-21 in [tasks.md](./tasks.md).

## R9. New dependencies (constitution VIII)

| Package | Stage | Why the platform or existing code can't do it |
|---|---|---|
| `@nestjs/core`, `@nestjs/common`, `@nestjs/platform-express`, `reflect-metadata`, `rxjs` | 1 | The framework chosen by the spec; these are its required runtime pieces |
| `@nestjs/testing`, `@nestjs/cli` (dev) | 1 | Test module and build |
| `zod` | 1 | Already used by the site; constitution II requires it |
| `jose` | 2 | Maintained JWKS fetching and JWT verification with algorithm pinning; hand-written JWT checks are a known source of bugs |
| `drizzle-orm`, `pg` | 2 | The spec's ORM (FR-050) and its PostgreSQL driver |
| `@aws-sdk/dsql-signer` | 2 | Generates DSQL IAM auth tokens |
| `@aws-sdk/client-kms` | 2 | Encrypt and decrypt the refresh token |

No HTTP client library: Cognito's token and revoke endpoints are called with `fetch`. No cookie
library: Nest's request object and a small parser in `security/` handle the three cookies.

## R10. Database access and migrations (FR-015, FR-051, FR-052)

- **Decision**:
  - The API connects with `pg` over TLS with certificate verification to the cluster endpoint. The
    password is an IAM token from `DsqlSigner` for the database role `api`, mapped to the Lambda's
    IAM role with `dsql:DbConnect` only.
  - One connection per Lambda instance, replaced before 55 minutes.
  - Migrations: a runner in `api/src/db/migrate.ts` applies one DDL statement per transaction,
    tracked in a `schema_migrations` table with a UUID key.
  - It runs in a separate job of the Deploy API workflow, in the GitHub environment
    `AWS migrate API` (required reviewer), assuming the migration role (`dsql:DbConnectAdmin` on the
    cluster only).
  - Migrations also create the `api` database role and its grants: `SELECT`, `INSERT`, `UPDATE`,
    `DELETE` on sessions and sign-in requests; `INSERT` and `SELECT` only on audit entries.
- **Rationale**: FR-015's separate approved step, and the API role never holds `DbConnectAdmin`.
- *verify* in T030: DSQL's current syntax for mapping a database role to an IAM role.

## R11. Content-Security-Policy on a statically cached site (FR-006)

- **Decision**: try a hash-based policy first. In T059, build the site and list every inline script
  Next.js emits on each public page and on `/admin`.
  - If they are the same on every page, or can be moved to files, the CSP is one static header set
    by a CloudFront response headers policy: script hashes plus `'strict-dynamic'`, no
    `'unsafe-inline'`.
  - If the inline scripts differ per page (likely with the App Router's streamed payloads), a
    single cacheable header can't list them. Then T059 stops and the choice goes back for review
    with the measured facts:
    - (a) per-request nonces, which make public pages dynamic and uncached (cost and latency);
    - (b) a CSP with `'unsafe-inline'` scripts on public pages only, every other directive strict,
      plus the subdomain of open question I as the real separation;
    - (c) per-page hashes added at build time to a per-path header map.
- **Rationale**: the spec requires cacheable public pages and a strict CSP; whether Next.js 16's
  output allows both is not known until measured. Read `node_modules/next/dist/docs/` (the CSP
  guide) before T059, per AGENTS.md.
- *verify*: T059.

## R12. The deployed checks

- **Decision**:
  - `scripts/check-api-origin.ts` (stage 1) and `scripts/check-security.ts` (stage 2) take the site
    URL and the origin URL, print a table of check, expected and actual, and exit non-zero on any
    failure.
  - The owner runs them after a deploy; they need no AWS credentials and send no secrets. The
    stage 2 script signs nothing in: checks that need a session take a session cookie value from an
    environment variable that the owner pastes from their browser. It is never printed and never
    stored.
- **Rationale**: CloudFront routing, origin access and cookie forwarding can only be proven on the
  real distribution.
- **Origin check for H**: the placeholder echo endpoint reports only the byte count of the body and
  whether an `Authorization` header arrived (a boolean), never its value.
