# Feature Specification: Private API and Admin Area

**Feature Branch**: `spec/002-admin-dashboard`

**Created**: 2026-12-10 | **Rewritten**: 2026-12-15 for the NestJS API architecture

**Status**: Stages 1 and 2 are being built in the integration branch `feat/api-placeholder-server`
(PR #35), which merges into `main` after the whole feature is tested. `plan.md`, `research.md` and
`tasks.md` in this folder describe that work; `tasks.md` tracks progress and open decisions.

**Summary**: A NestJS API in this repository owns every private feature and all private data. The
public Next.js site stays as it is and gains a hidden `/admin` area, signed in through Amazon Cognito.
The first features are a Kanban board and a job-search applications tracker, each with an admin UI,
a REST API and an MCP endpoint so coding agents can read and update them.

---

## Decided architecture

| Topic | Decision |
|---|---|
| API | A NestJS application in `apps/api/`, an npm workspace of this repository. It owns all private data and features. |
| Site | The Next.js site keeps its public pages unchanged and gains `/admin`: not in the navigation, the sitemap or any search index. Direction: over time Next.js becomes a front end only. |
| Hosting | The API runs on AWS Lambda in us-east-2, behind the existing CloudFront distribution, on the same domain. It serves only `/api/v1/*`, `/api/auth/*`, `/api/mcp/*` and `/api/health`; the public `/api/chat` stays on Next.js. CloudFront never caches `/admin` or any API path. |
| Deploys | Two separate workflows: one deploys the site, one deploys the API. Each has its own trigger paths, approval and AWS role. |
| Identity | One Amazon Cognito user pool, managed login, self-signup off, an admin account with MFA required. |
| Sign-in flow | Authorization code flow with PKCE, handled by the API under `/api/auth/*` on the site's domain. Cognito tokens stay server-side; the browser holds only an opaque session ID in an `HttpOnly`, `Secure`, `SameSite` cookie, never readable by browser JavaScript. |
| Authorization | A global, deny-by-default Nest guard checks every request: a valid, unexpired, unrevoked server-side session (browser) or personal access token (MCP), then the route's permission. Cognito tokens are fully verified (signature, issuer, client ID, token use, expiry) when they are received at the callback. State-changing browser requests also need CSRF protection. |
| Database | Amazon Aurora DSQL in us-east-2, accessed with Drizzle ORM, authenticated by the Lambda's IAM role with short-lived tokens. No database password is stored anywhere. |
| Feature order | (1) sign-in and an empty `/admin`; (2) Kanban with REST API and admin UI; (3) Kanban MCP endpoint; (4) job-search applications tracker with admin UI and MCP endpoint. |
| MCP | MCP endpoints live in the API under `/api/mcp/...`, use Streamable HTTP in stateless mode, and call the same services and permission checks as the REST API. Fallback if Lambda proves unsuitable for MCP: host only the MCP endpoints on a small always-on VM. |
| Money | Any cost, spend, budget or price data is admin-only. |
| Later phases | Metrics dashboard and content editing without deploys stay later phases, not specified here. |

### Aurora DSQL constraints (inputs for planning)

DSQL is PostgreSQL-compatible but not full PostgreSQL. As of 2026-12-15 the AWS documentation states
(rechecked 2026-12-19 in the Aurora DSQL user guide, "Supported SQL features" and "Sequences and
identity columns": triggers, sequences and PL/pgSQL are now documented as supported; this design uses
only a PL/pgSQL function, for audit retention, and no trigger or sequence):

- **No triggers.** The append-only audit rule moves to application code plus database role
  permissions: the API's database role gets `INSERT` and `SELECT` on audit tables, never `UPDATE` or
  `DELETE` (FR-052).
- **No sequences and no `SERIAL`.** Primary keys are UUIDs. Drizzle's migration tracking relies on a
  serial ID, so migrations need a custom tracking table.
- **Indexes are built asynchronously** (`CREATE [UNIQUE] INDEX ASYNC`), and `bytea` columns can't be
  indexed. A transaction may change at most 3,000 rows.
- **One DDL statement per transaction**, and DDL can't be mixed with DML in one transaction.
  Migrations are written one schema change per step.
- **Connections last at most one hour.** The Lambda must open a new connection (with a fresh
  authentication token) when one expires.
- **Optimistic concurrency.** Conflicting transactions fail with SQLSTATE `40001` and must be retried
  by the application, with a bound on attempts.
- **Foreign keys are supported since August 2026**, enforced with optimistic concurrency (violations
  and conflicts surface as retryable errors). Planning decides per relationship whether to use a
  database foreign key or a check in application code. Cascading deletes are avoided where the number
  of child rows is unbounded, because of DSQL's per-transaction row limit.

Sources: [unsupported features](https://docs.aws.amazon.com/aurora-dsql/latest/userguide/working-with-postgresql-compatibility-unsupported-features.html),
[foreign keys announcement](https://aws.amazon.com/about-aws/whats-new/2026/08/aurora-dsql-foreign-key-constraints/),
[pricing](https://aws.amazon.com/rds/aurora/dsql/pricing/) (first 100,000 DPUs and 1 GB of storage
each month free; scales to zero when idle).

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Admin signs in and reaches an empty /admin (Priority: P1)

The admin opens `/admin`, signs in through Cognito with password and second factor, and sees an empty
admin shell showing who is signed in and a sign-out button. Nobody else can reach anything private.

**Why this priority**: every other story sits behind this gate.

**Independent Test**: with only this story built, sign-in, sign-out and the shell work, and the
authorization test suite (FR-030 to FR-039) proves every route served by the API rejects anonymous,
expired, revoked and wrong-credential callers.

**Acceptance Scenarios**:

1. **Given** no session, **When** anyone opens `/admin` or any page under it, **Then** they are sent
   to the Cognito sign-in page and no admin content is returned.
2. **Given** no session, **When** any request reaches a route served by the API (other than the
   health check and the sign-in entry points), **Then** it gets 401 with no data.
3. **Given** a correct password but a missing or wrong second factor, **Then** no session is created.
4. **Given** a successful sign-in, **Then** the browser holds only the `HttpOnly` session cookie and
   a CSRF cookie (the short-lived sign-in `state` cookie is cleared), a new session ID is issued, and
   the admin shell shows the signed-in user.
5. **Given** a signed-in admin, **When** they sign out, **Then** the server-side session is revoked,
   the cookies are cleared, the browser is sent to Cognito's logout endpoint, and the next API call
   with the old session cookie gets 401.
6. **Given** a signed-in admin, **When** a public page is requested, **Then** CloudFront forwards no
   cookie to the public origin, and the response is identical to an anonymous visitor's and is
   cacheable as today.

### User Story 2 - Admin manages a private Kanban board (Priority: P2)

The admin creates boards, columns and cards in `/admin/kanban`, moves cards between columns, edits
and archives them.

**Why this priority**: the first real private feature; it exercises the data layer, the REST API and
the audit log.

**Independent Test**: through the admin UI and through the REST API with an admin session, create a
board, add columns and cards, move a card, and check every write appears in the audit log; every
endpoint rejects callers without the permission.

**Acceptance Scenarios**:

1. **Given** a signed-in admin, **When** they create a card, **Then** it is stored, shown, and an audit
   entry records who, what and when.
2. **Given** two updates to the same card at the same time, **Then** neither is lost silently: one
   succeeds and the other is retried or gets 409 with the current version.
3. **Given** any request without a valid session or token, **Then** no board, column or card data is
   returned, not even counts.

### User Story 3 - A coding agent reads and updates the Kanban through MCP (Priority: P3)

The admin creates a personal access token in `/admin`, configures it in an MCP client such as Claude
Code, and the agent lists, creates and moves cards through `/api/mcp/kanban`.

**Why this priority**: the reason the Kanban exists is to organise work with coding agents.

**Independent Test**: with a token scoped to Kanban read and write, the MCP client lists boards and
creates and moves a card; the same token gets 403 on every non-Kanban endpoint; after revocation, the
next call gets 401.

**Acceptance Scenarios**:

1. **Given** a valid token with `kanban:write`, **When** the agent calls `create_card`, **Then** the
   card is created through the same service and checks as the REST API, and the audit entry names the
   token.
2. **Given** a token with `kanban:read` only, **When** the agent calls a write tool, **Then** it gets
   a permission error and nothing changes.
3. **Given** a revoked or expired token, **Then** every MCP call gets 401.
4. **Given** a card whose text contains instructions, **When** a tool returns it, **Then** the text is
   returned as data, marked as untrusted content.

### User Story 4 - Admin tracks job applications, also through MCP (Priority: P4)

The admin records job applications (company, role, link, source, status, dates, notes) in
`/admin/jobs`, sees them by status, and an agent can list and update them through `/api/mcp/jobs`.

**Why this priority**: it consolidates the job search in one place agents can update.

**Independent Test**: create applications, move one from applied to interviewing, list by status
through the UI, the REST API and MCP; a token scoped only to Kanban gets 403 on every jobs endpoint.

**Acceptance Scenarios**:

1. **Given** a signed-in admin, **When** they add an application, **Then** it is listed under its
   status and audited.
2. **Given** a token with `jobs:write`, **When** an agent updates an application's status, **Then** the
   change is stored and audited with the token's identity.
3. **Given** an application with a salary range, **Then** that field is returned only to the admin
   session (permission `jobs:salary:read`, which no personal access token can hold), never through
   MCP and never in any public response.

### Edge Cases

- A Cognito access token that expires mid-session: nothing happens, because the API keeps no Cognito
  token after the callback. The session's role is fixed at sign-in, and the session ends at its idle or
  absolute limit; the user is then sent to sign-in with no partial data shown.
- A DSQL connection older than one hour or an expired authentication token: the API reconnects
  transparently once; a second failure returns 503 without details.
- Repeated optimistic-concurrency conflicts (`40001`): retried up to a fixed number of times, then
  409 to REST callers and a tool error to MCP callers.
- A cold start on the first request after idle: the request still completes within the API timeout.
- An MCP client that sends a session ID or expects server-sent events across requests: the stateless
  endpoint answers each request on its own and never keeps per-client state in memory.
- The public site's `/api/chat` route stays on Next.js with its own CloudFront behavior that forwards
  no cookies, so the admin session cookie never reaches the public function.

---

## Requirements *(mandatory)*

### Functional requirements

**API and site**

- **FR-001**: The API MUST be a NestJS application in `apps/api/`, an npm workspace of this repository,
  with its own build, lint, type check and tests.
- **FR-002**: The API MUST own all private data and private features. The Next.js app MUST NOT read
  or write the private database directly. `/admin` pages are a static shell that holds no private
  data: the browser loads it, calls the API (`GET /api/auth/session`), and redirects to sign-in on 401.
  The Next.js server never calls the API on the admin's behalf.
- **FR-003**: The site MUST serve an admin area at `/admin` that is not linked from any navigation,
  is not in the sitemap, and is not listed in `robots.txt` (listing it would advertise it).
- **FR-004**: `/admin` and API responses MUST carry `Cache-Control: private, no-store`,
  `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer`. The site's catch-all cache
  header rule (`next.config.ts`) MUST be overridden for `/admin/:path*` by a rule placed after it.
- **FR-005**: The API MUST expose an unauthenticated health check (`GET /api/health`) that returns
  only a status and at most a short commit hash, no data.
- **FR-006**: The whole site, public pages included, MUST send a strict Content-Security-Policy with
  no `unsafe-inline` scripts, `base-uri 'none'`, `frame-ancestors 'none'` and `form-action 'self'`
  plus the Cognito domain, because public pages share an origin with `/admin` and the API. Public
  pages stay statically cacheable by using hash-based script allowances (`'strict-dynamic'` with
  script hashes or subresource integrity); the static `/admin` shell (FR-002) uses the same approach.

**Hosting and delivery**

- **FR-010**: The API MUST run on AWS Lambda in us-east-2, reached through the existing CloudFront
  distribution on the same domain, on the paths `/api/v1/*`, `/api/auth/*`, `/api/mcp/*` and
  `/api/health` only. `/api/chat` keeps its own behavior to the site's origin.
- **FR-011**: The API origin MUST accept only requests that came through CloudFront, and MUST pass
  the viewer's request body and credential headers through unchanged. The mechanism is chosen in the
  plan (open question H), because CloudFront Origin Access Control on a Lambda function URL, as used
  by the site today, needs a client-computed `x-amz-content-sha256` header on every POST and signs the
  `Authorization` header itself; MCP clients can't add the first and would lose the second. Decided:
  a secret header that CloudFront adds and the API checks first (open question H (b), research R14).
- **FR-012**: CloudFront behaviors for `/admin*` and the API paths MUST use a caching-disabled policy or a custom policy with minimum
  and default TTL 0 and maximum TTL at most 1 second, with the origin sending `no-store`. Their origin request policy MUST forward the cookies, `Origin`, `Content-Type`, `Accept`,
  the CSRF header and `Mcp-Protocol-Version`, and MUST NOT forward `Host`. The
  personal access token travels in `Authorization` only if the chosen origin (open question H) and a
  custom cache policy of that kind that includes it pass it on every method; otherwise it travels in a custom
  header named in the plan. Public page behaviors and `/api/chat` MUST forward no cookies.
- **FR-013**: There MUST be two deploy workflows, one for the site and one for the API, each started
  by hand on `main` (no deploy on merge). The API's may also run on its integration branch
  `feat/api-placeholder-server`, so the API is checked deployed before that branch reaches `main`.
  Each MUST run its own checks first; the API's checks also run on every pull request that changes
  `apps/api/`. Each MUST run in its own GitHub environment that allows only those branches and needs
  approval, and assume its own AWS role through GitHub OIDC.
- **FR-014**: The API and its data resources MUST be a separate CDK stack from the site. The site's
  deploy chain MUST NOT be able to modify the API stack or its resources, and the API's deploy chain
  MUST NOT be able to modify the site stack. This is enforced in each CDK bootstrap: neither deploy
  chain may run CloudFormation actions on the other's stack, each stack has its own
  CloudFormation execution role, the API's execution role creates only API-named resources under
  a permissions boundary, and the site's execution role is denied the API's resources. The site stack owns the
  distribution and its behaviors, including the routes to the API; the API stack owns the API
  function, its origin permission, its database and its roles.
- **FR-015**: Database migrations MUST run as a separate, approved step of the API deploy, with a
  migration role allowed `dsql:DbConnectAdmin`. The API function's role MUST NOT be allowed
  `dsql:DbConnectAdmin`.

**Identity and sessions**

- **FR-020**: Identity MUST use one Amazon Cognito user pool in us-east-2 with self-signup disabled.
  Accounts are created only by the admin.
- **FR-021**: The admin account MUST have MFA required (TOTP or passkey; never SMS).
- **FR-022**: Sign-in MUST use the authorization code flow with PKCE (S256) through Cognito managed
  login, with exact-match callback and sign-out URLs registered for the site's domain only. Local
  development MUST use a separate app client; the production client never lists a localhost URL.
- **FR-023**: The API MUST handle sign-in, the callback and sign-out under `/api/auth/*`.
  The callback MUST check that `state` is single-use, at most 10 minutes old and bound to the
  browser by a short-lived cookie, and MUST send the PKCE verifier when exchanging the code. After
  sign-in it MUST redirect only to a relative path under `/admin`, never to a URL taken from input.
- **FR-024**: The browser MUST hold only an opaque session ID (at least 256 random bits) and a CSRF
  value, in cookies with `HttpOnly` (session), `Secure`, `SameSite=Lax`, the `__Host-` prefix and
  `Path=/`; the CSRF cookie is not `HttpOnly` (double-submit: the admin UI copies it into the CSRF
  header). Cognito tokens MUST stay server-side. Every Cognito token (ID, access and refresh) MUST be
  discarded after the callback; only the ID token's email may be kept for display (open question J). No
  Cognito token MUST ever be written to
  browser storage, rendered into HTML, or put in a URL. The authorization `code` MUST be removed from
  the address bar by an immediate redirect after the callback.
- **FR-025**: A new session ID MUST be issued at every sign-in. Access tokens MUST live at most 15
  minutes; the API verifies the access token once, at the callback, and the session's role is fixed
  at sign-in. Sign-out MUST revoke the server-side session; the UI then sends the browser to
  Cognito's logout endpoint, which ends Cognito's own managed-login session.
- **FR-026**: Sessions are rows in the database with last-seen time, absolute expiry and a revoked
  flag. A session MUST end after 30 minutes idle and 8 hours absolute; the guard checks the row on
  every request, so revocation takes effect on the next request. Last-seen is written at most once a
  minute per session, to avoid write conflicts between parallel requests.
- **FR-027**: The session ID MUST be stored only as its SHA-256 hash, and sessions MUST be looked up
  by that hash, so a copy of the database can't be used to take over a session.

**Authorization**

- **FR-030**: A global Nest guard MUST run on every route and deny by default. A route is reachable
  without credentials only if it is explicitly marked public; the only public routes in this spec are
  the health check and the sign-in entry points (`/api/auth/login`, `/api/auth/callback`).
- **FR-031**: When the API receives Cognito tokens (at the callback), it MUST accept only an
  access token with `token_use=access` and verify its signature (RS256) against the pool's JWKS, the
  issuer (this pool only), `client_id` (this app client only) and `exp`, with at most 60 seconds of
  clock skew. The JWKS is cached by key ID and refetched at most once a minute for an unknown key.
  The role comes from the `cognito:groups` claim and is stored on the session.
- **FR-032**: For a personal access token, the guard MUST first reject a value with the wrong prefix
  or length without a database call, then look up its hash and reject it if it is unknown, revoked
  or expired.
- **FR-033**: Every route MUST declare the permission it needs (for example `kanban:read`,
  `kanban:write`, `jobs:read`, `jobs:write`, `jobs:salary:read`, `tokens:manage`). A test MUST fail if
  any route has no declared permission or public marker.
- **FR-034**: Roles map to permissions in one table in code. In this spec only the `admin` role
  exists; the model MUST allow adding a read-only `guest` role later without changing route code.
- **FR-035**: A personal access token's scopes MUST be a subset of `kanban:read`, `kanban:write`,
  `jobs:read`, `jobs:write`, and MUST never include `jobs:salary:read`, `tokens:manage` or any future
  user, session or cost permission.
- **FR-036**: Each route group accepts exactly one kind of credential: the session cookie on
  `/api/v1/*` and `/api/auth/*`, a personal access token on `/api/mcp/*`. A request that presents the
  other kind, or both, MUST be rejected with 400. State-changing requests (`POST`, `PUT`, `PATCH`,
  `DELETE`) with the session cookie MUST carry a CSRF header that matches a value bound to the session,
  and MUST have an `Origin` header equal to the site's origin. The API MUST send no CORS headers.
- **FR-037**: Every request body, query and path parameter MUST be validated with a schema, and
  unknown fields MUST be rejected.
- **FR-038**: Error responses MUST NOT include stack traces, SQL, tokens or internal identifiers.
- **FR-039**: Responses to callers without access MUST be the same for existing and non-existing
  resources, and MUST never include data or counts.

**Personal access tokens (MCP)**

- **FR-040**: The admin MUST be able to create, list and revoke personal access tokens in `/admin`.
  A token has a name, scopes, and an expiry of at most 90 days.
- **FR-041**: A token MUST be at least 256 bits of randomness, shown once at creation, stored only as
  a SHA-256 hash, and have a recognisable prefix so secret scanners can detect leaks.
- **FR-042**: Revocation MUST take effect on the next request. `last used` is recorded at most once
  a minute per token.

**Data and audit**

- **FR-050**: Data MUST be stored in Amazon Aurora DSQL in us-east-2, accessed through Drizzle ORM.
- **FR-051**: The API MUST connect over TLS with certificate verification, using an IAM
  authentication token generated from the Lambda's role (`dsql:DbConnect` only) at connection time,
  with a token lifetime no longer than the connection's. No database password MUST exist in code,
  configuration, SSM or GitHub.
- **FR-052**: The API's database role MUST have only the privileges it needs. On audit tables it MUST
  have `INSERT` and `SELECT` only; audit entries past retention (FR-056) are removed only through a
  database function that checks the age against the database's own clock. Schema changes MUST use the
  migration role of FR-015.
- **FR-053**: Every write (create, update, move, archive, delete, token creation and revocation, sign-in
  and sign-out) MUST write an audit entry in the same transaction as the change: time, actor (user or
  token ID, never the token itself), action, resource ID and outcome. Rejected requests (401, 403)
  go to the structured CloudWatch log, never the audit table, so unauthenticated traffic causes no
  database writes.
- **FR-054**: The data access layer MUST retry transactions that fail with SQLSTATE `40001` a bounded
  number of times, and MUST use UUID primary keys.
- **FR-055**: Queries MUST use parameterised statements through the ORM. No SQL MUST be built by
  concatenating input.
- **FR-056**: Logs MUST redact the credential header (`Authorization` or the custom header of FR-012), the `Cookie` and `Set-Cookie` headers, query strings
  of `/api/auth/*`, tokens and request bodies, MUST NOT store raw client IP addresses, and MUST have a
  retention period (30 days unless the plan justifies another). CloudFront access logs, if enabled,
  MUST exclude query strings and cookies.
  **One exception**: the raw client IP and its country, region and city MAY be stored on admin session
  rows and their audit entries, kept 30 days after the session ends, and never written to any log.
  Reason: the only accounts are the owner's admin accounts (no sign-up), so these records describe the
  owner's own sign-ins; reviewing where each session came from is how a stolen session or password
  would be noticed. The values come only from headers CloudFront sets (`CloudFront-Viewer-Address`,
  `-Country`, `-Country-Region`, `-City`), never from `X-Forwarded-For` or another header a client can
  set, are validated and length-bounded, and are unknown when missing or malformed. The user agent is
  not stored. Ended sessions and audit entries are deleted 30 days after they end.
- **FR-057**: Backups, restore and deletion: the plan MUST state how the database is backed up and
  restored, how long application, job and audit data are kept, and how a record is permanently
  deleted.

**Features**

- **FR-060** (Kanban): boards, columns and cards with title, description, labels, position, archived
  flag and timestamps; create, update, move, archive; REST under `/api/v1/kanban/*`; UI under
  `/admin/kanban`.
- **FR-061** (Kanban MCP): `/api/mcp/kanban` with tools `list_boards`, `list_cards`, `create_card`,
  `update_card`, `move_card`, calling the same services as the REST API.
- **FR-062** (Jobs): applications with company, role, link, source, status (saved, applied,
  interviewing, offer, rejected, withdrawn), dates, notes and an optional salary range; REST under
  `/api/v1/jobs/*`; UI under `/admin/jobs`.
- **FR-063** (Jobs MCP): `/api/mcp/jobs` with tools `list_applications`, `get_application`,
  `add_application`, `update_status`, `add_note`.
- **FR-064**: MCP endpoints MUST use Streamable HTTP in stateless mode and the same guard, permission
  checks, validation and audit as REST. They MUST reject a request whose `Origin` header is present
  and not on an allow list (DNS rebinding protection required by the MCP transport), and MUST reject
  an unsupported `Mcp-Protocol-Version`.
- **FR-065**: MCP tool results MUST mark stored user text as untrusted data, so a client model doesn't
  treat card or note text as instructions.
- **FR-066**: Money data MUST be admin-only, behind its own permission: the salary range of an
  application (`jobs:salary:read`, never held by a personal access token) now, and cost, spend,
  budget and price data in later phases, behind their own endpoints.
- **FR-067**: The API function MUST have its own reserved concurrency, so a flood of requests to it
  can't take capacity from the public site, and can't exceed a known cost. Prerequisite: the
  account's Lambda concurrency quota is raised above its minimum, because AWS keeps at least 10
  executions unreserved; at a quota of 10 no function can reserve any.

### Key entities

- **User**: a Cognito identity with a role (`admin` now; `guest` possible later).
- **Session**: opaque ID (stored hashed), user, role, CSRF value, created, last seen, absolute
  expiry, revoked. It holds no Cognito token.
- **Personal access token**: name, hash, prefix, scopes, created, expires, revoked, last used.
- **Board, Column, Card, Label**: the Kanban; a card belongs to one column of one board.
- **Application**: one job application, with its status history and notes.
- **Audit entry**: append-only record of a write or a security event.

---

## Security *(mandatory)*

Every requirement below is checkable. "Verified by" names the test or check that proves it; the plan
turns each into a task.

### Assets

| ID | Asset | Why it matters |
|---|---|---|
| A1 | Kanban boards and cards | may name clients, companies and private plans |
| A2 | Job applications, notes, salary ranges | personal and financial data |
| A3 | Session cookies and Cognito tokens | grant full admin access |
| A4 | Personal access tokens | grant scoped write access from outside the browser |
| A5 | The admin's Cognito account and second factor | the root of every session |
| A6 | AWS credentials and deploy roles (GitHub OIDC, Lambda roles) | control infrastructure and data |
| A7 | The audit log | evidence after an incident |

### Actors

| ID | Actor | Trust |
|---|---|---|
| U1 | Admin | trusted after sign-in with MFA |
| U2 | Anonymous internet user | untrusted |
| U3 | MCP client holding a token (for example Claude Code) | trusted only within the token's scopes; may relay prompt-injected text |
| U4 | Someone with read access to the public repository | untrusted |
| U5 | A compromised dependency or GitHub Action | untrusted code inside the build |

### Trust boundaries and entry points

| ID | Boundary | Entry points |
|---|---|---|
| B1 | Internet to CloudFront | `/admin*`, `/api/v1/*`, `/api/auth/*`, `/api/mcp/*`, `/api/health`, public pages and `/api/chat` |
| B2 | CloudFront to the API origin (open question H) | the API function |
| B3 | Browser to Cognito managed login | sign-in, MFA, callback to `/api/auth/callback` |
| B4 | API Lambda to Aurora DSQL (IAM token over TLS) | database connections |
| B5 | GitHub Actions to AWS (OIDC roles) | site deploy, API deploy |

### Threats and required controls

| ID | Threat | Control (requirement) | Verified by |
|---|---|---|---|
| SR-01 | Session cookie used through XSS on any page of the shared origin (public pages, including the chat that renders model output, share the origin with `/admin` and the API) | `HttpOnly` session cookie, tokens server-side (FR-024); strict CSP on the whole site (FR-006); React escaping, no raw HTML from stored or model text | test reads `Set-Cookie` attributes; e2e checks `document.cookie` holds no session ID; header test checks the CSP on a public page, `/admin` and the API |
| SR-02 | Cross-site request forgery | `SameSite=Lax` cookies plus CSRF header and `Origin` check on state-changing cookie requests; no CORS headers (FR-036) | tests: write without CSRF header → 403; wrong `Origin` → 403; valid → 2xx; no response carries `Access-Control-*` |
| SR-03 | Tokens, codes or personal data in logs | redaction and retention (FR-056); tokens and codes never kept in URLs (FR-024) | unit test feeds a request with secrets, an auth `code` and a job note through the logger and asserts none appear; a CI grep of test logs for the token prefix |
| SR-04 | Private responses cached by CloudFront or the browser | caching-disabled or at-most-1-second behaviors and `no-store` (FR-004, FR-012) | CDK assertion on the behaviors' cache policy; e2e checks the response headers of `/admin` and API paths, and that `/admin` is not given the catch-all `public` header |
| SR-05 | Broken access control on a route | global deny-by-default guard (FR-030), declared permission per route (FR-033) | a test enumerates every API route and calls it anonymous, with an expired session, a revoked session, a revoked token and a token with the wrong scope; each must fail |
| SR-06 | Forged or confused Cognito token (wrong pool, wrong client, ID token instead of access token, `alg` tricks) | full claim checks with a maintained JWT library pinned to RS256 (FR-031) | tests with tokens from another issuer, another client, `token_use=id`, `alg: none`, expired beyond the skew → rejected, no session created |
| SR-07 | Leaked MCP token | hashed storage, prefix for secret scanning, scopes, 90-day maximum expiry, instant revocation, audit (FR-040 to FR-042, FR-053) | tests: revoked → 401; out-of-scope call → 403; database row holds no plaintext token; GitHub secret scanning enabled with a custom pattern for the prefix |
| SR-08 | IAM policy too wide | the API role may only `dsql:DbConnect` on its cluster (never `DbConnectAdmin`), and read its own parameters; migrations use their own role (FR-015, FR-051); each deploy role and execution role is limited to its stack (FR-014) | CDK assertions on every policy statement: no `*` actions, resources limited to named ARNs, no `DbConnectAdmin` on the API role; `cdk-nag` or an equivalent check in CI; a test that the site deploy role is denied changes to the API stack |
| SR-09 | SQL or other injection | ORM with parameterised queries (FR-055), schema validation with unknown fields rejected (FR-037) | tests send injection payloads and unknown fields → 400, data unchanged; a lint rule forbids raw SQL helpers outside the migrations folder |
| SR-10 | Brute force, credential stuffing or request floods | Cognito lockout and MFA required (FR-021); cheap rejection of malformed tokens before any database call (FR-032); reserved concurrency on the API (FR-067); AWS WAF rate rule if within the cost ceiling (open question F) | CDK assertions on the pool's MFA setting and the API's reserved concurrency; test: a malformed token is rejected with no database call |
| SR-11 | Compromised dependency or Action in CI or deploy | Actions pinned to commit SHAs; `npm ci` with the lockfile; Dependabot alerts; deploys only from GitHub environments that allow only `main` (the API's also its integration branch, FR-013) and need approval; separate least-privilege deploy roles (FR-013, FR-014) | CI check that every `uses:` is a 40-character SHA; each OIDC trust policy limited to the repository's OIDC subject prefix (as in `infra/lib/github-deploy-stack.ts`) plus `:environment:<name>`, checked by a CDK assertion; environment branch rules checked once by hand and recorded |
| SR-12 | Secrets committed to the public repository | no secrets in code or config; IAM auth for the database (FR-051); only `.env.example` committed; secret scanning and push protection on | GitHub secret scanning with push protection enabled (it scans every push, pull requests included, and refuses known key formats) |
| SR-13 | Prompt injection through stored text into agents | MCP results mark stored text as untrusted (FR-065); tokens limited to Kanban and jobs scopes (FR-035) | test: a tool result wraps card text in the untrusted-data marker; a token can't call `tokens:manage` |
| SR-14 | Tampering with the audit log | the API's database role has no `UPDATE` or `DELETE` on audit tables (FR-052); audit written in the same transaction as the change (FR-053); the migration role is used only by the approved migration step (FR-015) | integration tests: `UPDATE` or `DELETE` on an audit row as the API role fails; a change whose audit insert fails is rolled back |
| SR-15 | Error responses leaking internals | generic errors (FR-038), same answer for unknown and forbidden resources (FR-039) | tests: a forced database error returns a generic body; unknown and forbidden IDs give the same status and body |
| SR-16 | Direct calls to the API origin bypassing CloudFront | the API origin accepts only requests that came through CloudFront (FR-011, mechanism per open question H) | a deployed check: a direct request to the origin is refused; a CDK assertion on the origin's auth setting |
| SR-17 | Session that outlives sign-out or inactivity | server-side sessions with idle and absolute expiry and revocation (FR-025, FR-026) | tests with a fake clock: idle 31 minutes → 401; 8 hours → 401; after sign-out the old session cookie → 401 on the next request |
| SR-18 | Admin area found and probed | not linked, not in sitemap or robots, `noindex` (FR-003, FR-004); access still fully gated by SR-05 | e2e: sitemap and navigation contain no `/admin`; response headers include `noindex` |
| SR-19 | Open redirect, login CSRF or session fixation in the sign-in flow | single-use, short-lived, browser-bound `state`; PKCE; relative-path redirects only; new session ID at sign-in (FR-023, FR-025) | tests: reused or foreign `state` → rejected; absolute or `//` redirect target → replaced by `/admin`; the session ID changes across sign-in |
| SR-20 | DNS rebinding or cross-site calls to MCP endpoints | `Origin` allow list and protocol version check (FR-064); bearer token required (FR-036) | tests: disallowed `Origin` → 403; unsupported `Mcp-Protocol-Version` → 400 |
| SR-21 | Credential confusion (a bearer token used to skip CSRF on a cookie route, or a cookie used on MCP) | one credential kind per route group, both → 400 (FR-036) | tests: cookie on `/api/mcp/*` → 400; bearer on `/api/v1/*` → 400; both → 400 |
| SR-22 | Salary data reaching an agent or a public response | `jobs:salary:read` is admin-session only (FR-035, FR-066) | test: no MCP tool result and no token-authenticated response contains the salary field |
| SR-23 | Unauthenticated traffic driving database cost | rejected requests logged to CloudWatch only (FR-053); malformed tokens rejected before any lookup (FR-032); origin secret checked first (open question H (b)) | test: 100 anonymous requests cause no database call (spy on the data layer) |

---

## Success Criteria *(mandatory)*

- **SC-001**: Every route served by the API, except the public ones of FR-030, rejects all five
  invalid-caller cases of SR-05 in the automated suite, and the suite fails if a new route lacks a
  declared permission.
- **SC-002**: No response from `/admin` or an API path is ever stored by CloudFront (verified by
  headers and CDK assertions).
- **SC-003**: No database password, API key or token exists in the repository, SSM or GitHub
  configuration for the API's data access.
- **SC-004**: Measured from the MCP client, one `create_card` call completes in under 5 seconds after
  the API function has been idle for 30 minutes (cold start), and in under 1 second when warm.
- **SC-005**: The new resources add less than $2 a month at current traffic, checked against the AWS
  bill one month after release (DSQL free tier, Lambda and Cognito within free usage, no KMS
  key; *verify* in the plan).

---

## Open questions (not yet decided)

Each has a recommended answer. None is decided until confirmed, except J.

| # | Question | Options | Recommended |
|---|---|---|---|
| A | Kanban visibility | (a) private, in `/admin` only; (b) also a public read-only page with private cards hidden | **(a)**. A public view can follow later as its own feature, with filtering tested in the data layer. |
| B | Job-search contents | (a) applications tracker only; (b) also contacts, interview events, saved searches | **(a)**. Add the rest after the tracker is in use. |
| C | Read-only guest accounts (for recruiters) | (a) later; (b) in the first version | **(a)**. The role model (FR-034) allows adding `guest` without changing route code. |
| D | MCP client authentication in the first version | (a) personal bearer token, stored hashed and revocable; (b) OAuth 2.1 from the start | **(a)**. It is the smallest attack surface for one user and one client. OAuth needs an authorization server that MCP clients can register with (dynamic client registration or client ID metadata documents); revisit when a remote client needs it. |
| E | The public `/api/chat` route | (a) stays on Next.js with its own cookie-free behavior, the API serving only its listed paths; (b) moves into the API | **(a)** for now, so this feature doesn't touch the public assistant; (b) when Next.js becomes front end only. |
| F | AWS WAF rate-based rule on `/admin*` and the API paths | (a) add it; (b) rely on Cognito lockout and app rate limits | **(b)** first: WAF has a fixed monthly cost (*verify*); add (a) if probing shows up in the logs. |
| G | Database foreign keys versus application checks | (a) foreign keys with `NO ACTION`/`RESTRICT`; (b) relationships checked in application code only | **(a)** where child counts are small (card → column → board), decided per relationship in the plan. |
| H | How the API origin accepts only CloudFront traffic while letting MCP clients send POST bodies and their own credential header | (a) a CloudFront Lambda Web Function origin with OAC signing mode `always-amz-auth`, documented to sign without the body hash and keep the viewer's `Authorization` (no Lambda@Edge origin triggers on it); (b) function URL with auth `NONE` and a secret header that CloudFront adds and the guard checks first, before any database call or other work, stored in Secrets Manager and rotated; (c) API Gateway HTTP API as origin, with the same secret header | **Decided 2026-12-19: (b)** (research R14). Signed origin access to an ordinary function URL makes callers hash every POST body and replaces their `Authorization` header; the signed origin that avoids both, a Lambda Web Function, bills memory while an idle instance stays up and lists no free tier. (b) stays within the Lambda free tier, keeps the body and the caller's `Authorization` unchanged, and keeps (a) open later with no API code change. The secret is never logged, reserved concurrency (FR-067) bounds what an attacker who finds the URL can consume, and a deployed test shows that requests without the secret are refused. |
| I | A separate subdomain for `/admin` and the API (for example `admin.` and `api.`) once the custom domain exists | (a) yes, so no public page shares their origin; (b) no, rely on the site-wide CSP | **(a)** when the custom domain is set up; until then **(b)** with FR-006. |
| J | Which Cognito tokens a session stores | (a) only the refresh token, encrypted, to re-check the role every 15 minutes; (b) the refresh and access tokens, both encrypted; (c) none: all tokens are verified at the callback, then discarded, and the role is fixed at sign-in | **(c)**, decided. With a single admin user, a 15-minute role re-check rarely has anything to catch. Storing no Cognito token means fewer secrets at rest, no KMS key and less code in the auth path. The trade-off: a Cognito user who is disabled or removed from `admin` keeps an open session until its idle (30 minutes) or absolute (8 hours) limit, or sign-out. If more users or roles are added, a role re-check must come back: either an encrypted refresh token again (with a KMS key), or the API calling Cognito's `AdminGetUser` with its own IAM role every 15 minutes (no stored token, no KMS). |

---

## Out of scope

- Metrics and cost dashboard, content editing without deploys, the personal agent, a phone
  interface: later phases with their own specs.
- Guest accounts and any role other than `admin` (open question C).
- OAuth for MCP clients (open question D).
- Moving existing public pages or the public assistant into the API.
- Building the always-on VM fallback for MCP; it is specified only as a fallback if Lambda is measured
  to be unsuitable.

## Assumptions

- The site keeps its current CloudFront distribution and domain; Cognito callback URLs are updated if
  the domain changes.
- One admin user; traffic is personal use plus occasional visitors to the public site.
- The AWS account's Lambda concurrency quota is raised before the API ships (FR-067); the site's and the API's reserved
  concurrency must fit inside it (the plan checks the current quota).
- Aurora DSQL, Cognito and the Nest Lambda stay within their free usage at this traffic (*verify*
  current pricing in the plan).
