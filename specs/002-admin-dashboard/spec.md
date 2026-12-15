# Feature Specification: Private API and Admin Area

**Feature Branch**: `spec/002-admin-dashboard`

**Created**: 2026-12-10 | **Rewritten**: 2026-12-15 for the NestJS API architecture

**Status**: Draft, spec only. `plan.md`, `research.md` and `tasks.md` in this folder describe the
earlier Next.js-only design and are superseded; they are rewritten after this spec is approved.

**Summary**: A NestJS API in this repository owns every private feature and all private data. The
public Next.js site stays as it is and gains a hidden `/admin` area, signed in through Amazon Cognito.
The first features are a Kanban board and a job-search applications tracker, each with an admin UI,
a REST API and an MCP endpoint so coding agents can read and update them.

---

## Decided architecture

| Topic | Decision |
|---|---|
| API | A NestJS application in `api/`, an npm workspace of this repository. It owns all private data and features. |
| Site | The Next.js site keeps its public pages unchanged and gains `/admin`: not in the navigation, the sitemap or any search index. Direction: over time Next.js becomes a front end only. |
| Hosting | The API runs on AWS Lambda in us-east-2, behind the existing CloudFront distribution, on the same domain under `/api/*`. CloudFront never caches `/admin` or `/api/*`. |
| Deploys | Two separate workflows: one deploys the site, one deploys the API. Each has its own trigger paths, approval and AWS role. |
| Identity | One Amazon Cognito user pool, managed login, self-signup off, an admin account with MFA required. |
| Sign-in flow | Authorization code flow with PKCE; the callback is on the site; tokens are kept in `HttpOnly`, `Secure`, `SameSite` cookies and are never readable by browser JavaScript. |
| Authorization | A global, deny-by-default Nest guard checks every request: signature, issuer, audience (client ID), expiry, token use and role. State-changing requests also need CSRF protection. |
| Database | Amazon Aurora DSQL in us-east-2, accessed with Drizzle ORM, authenticated by the Lambda's IAM role with short-lived tokens. No database password is stored anywhere. |
| Feature order | (1) sign-in and an empty `/admin`; (2) Kanban with REST API and admin UI; (3) Kanban MCP endpoint; (4) job-search applications tracker with admin UI and MCP endpoint. |
| MCP | MCP endpoints live in the API under `/api/mcp/...`, use Streamable HTTP in stateless mode, and call the same services and permission checks as the REST API. Fallback if Lambda proves unsuitable for MCP: host only the MCP endpoints on a small always-on VM. |
| Money | Any cost, spend, budget or price data is admin-only. |
| Later phases | Metrics dashboard and content editing without deploys stay later phases, not specified here. |

### Aurora DSQL constraints (inputs for planning)

DSQL is PostgreSQL-compatible but not full PostgreSQL. As of 2026-12-15 the AWS documentation states:

- **No triggers.** The append-only audit rule moves to application code plus database role
  permissions: the API's database role gets `INSERT` and `SELECT` on audit tables, never `UPDATE` or
  `DELETE` (FR-052).
- **No sequences and no `SERIAL`.** Primary keys are UUIDs. Drizzle's migration tracking relies on a
  serial ID, so migrations need a custom tracking table.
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
authorization test suite (FR-030 to FR-039) proves every `/api/*` route rejects anonymous, expired,
tampered and wrong-audience callers.

**Acceptance Scenarios**:

1. **Given** no session, **When** anyone opens `/admin` or any page under it, **Then** they are sent
   to the Cognito sign-in page and no admin content is returned.
2. **Given** no session, **When** any request reaches `/api/*` (other than the health check),
   **Then** it gets 401 with no data.
3. **Given** a correct password but a missing or wrong second factor, **Then** no session is created.
4. **Given** a successful sign-in, **Then** the browser holds only `HttpOnly` cookies, and the admin
   shell shows the signed-in user.
5. **Given** a signed-in admin, **When** they sign out, **Then** the refresh token is revoked at
   Cognito, the cookies are cleared, and the next `/api/*` call with the old cookies gets 401.
6. **Given** a signed-in admin, **When** a public page is requested, **Then** the response is
   identical to an anonymous visitor's and is cacheable as today.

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
   session and to tokens that hold `jobs:read`, never in any public response.

### Edge Cases

- A Cognito access token that expires mid-session: the site refreshes it server-side with the refresh
  token; if the refresh fails, the user is sent to sign-in and no partial data is shown.
- A DSQL connection older than one hour or an expired authentication token: the API reconnects
  transparently once; a second failure returns 503 without details.
- Repeated optimistic-concurrency conflicts (`40001`): retried up to a fixed number of times, then
  409 to REST callers and a tool error to MCP callers.
- A cold start on the first request after idle: the request still completes within the API timeout.
- An MCP client that sends a session ID or expects server-sent events across requests: the stateless
  endpoint answers each request on its own and never keeps per-client state in memory.
- The public site's `/api/chat` route, which today lives under `/api/*` on Next.js (open question E).

---

## Requirements *(mandatory)*

### Functional requirements

**API and site**

- **FR-001**: The API MUST be a NestJS application in `api/`, an npm workspace of this repository,
  with its own build, lint, type check and tests.
- **FR-002**: The API MUST own all private data and private features. The Next.js app MUST NOT read
  or write the private database directly.
- **FR-003**: The site MUST serve an admin area at `/admin` that is not linked from any navigation,
  is not in the sitemap, and is not listed in `robots.txt` (listing it would advertise it).
- **FR-004**: `/admin` and `/api/*` responses MUST carry `Cache-Control: private, no-store` and
  `X-Robots-Tag: noindex, nofollow`.
- **FR-005**: The API MUST expose an unauthenticated health check (`GET /api/health`) that returns
  only a status and version, no data.

**Hosting and delivery**

- **FR-010**: The API MUST run on AWS Lambda in us-east-2, reached only through the existing
  CloudFront distribution on the same domain, under `/api/*`.
- **FR-011**: The API Lambda function URL MUST use `AWS_IAM` auth and accept only requests signed by
  CloudFront Origin Access Control, as the site's function does today.
- **FR-012**: CloudFront cache behaviors for `/admin*` and `/api/*` MUST use a caching-disabled
  policy. Cookies MUST be forwarded only on these behaviors, never on public page behaviors.
- **FR-013**: There MUST be two deploy workflows: one for the site (trigger: site paths) and one for
  the API (trigger: `api/` paths). Each MUST run its own checks, need its own approval, and assume its
  own AWS role through GitHub OIDC with permissions limited to its own stack.
- **FR-014**: The API and its data resources MUST be a separate CDK stack from the site, so a site
  deploy can't change the database or the API's IAM role.

**Identity and sessions**

- **FR-020**: Identity MUST use one Amazon Cognito user pool in us-east-2 with self-signup disabled.
  Accounts are created only by the admin.
- **FR-021**: The admin account MUST have MFA required (TOTP or passkey; never SMS).
- **FR-022**: Sign-in MUST use the authorization code flow with PKCE (S256) through Cognito managed
  login, with exact-match callback and sign-out URLs registered for the site's domain only.
- **FR-023**: The callback MUST be handled server-side by the site, which validates `state` and the
  PKCE verifier before exchanging the code.
- **FR-024**: Tokens MUST be stored only in cookies with `HttpOnly`, `Secure`, `SameSite=Lax` or
  stricter, the `__Host-` prefix, and `Path=/`. No token MUST ever be written to browser storage,
  rendered into HTML, or put in a URL.
- **FR-025**: Access tokens MUST live at most 15 minutes. Sign-out MUST call Cognito token revocation
  for the refresh token.
- **FR-026**: Sessions MUST end after 30 minutes idle and 8 hours absolute, after which a new sign-in
  is required.

**Authorization**

- **FR-030**: A global Nest guard MUST run on every route and deny by default. A route is reachable
  without credentials only if it is explicitly marked public; the only public route in this spec is
  the health check.
- **FR-031**: For a Cognito token, the guard MUST verify the signature against the pool's JWKS, the
  issuer (this pool only), the audience or client ID (this app client only), `token_use`, expiry and
  not-before, and MUST derive the role from the `cognito:groups` claim.
- **FR-032**: For a personal access token, the guard MUST look up its hash, and reject it if it is
  unknown, revoked or expired.
- **FR-033**: Every route MUST declare the permission it needs (for example `kanban:read`,
  `kanban:write`, `jobs:read`, `jobs:write`, `tokens:manage`). A test MUST fail if any route has no
  declared permission or public marker.
- **FR-034**: Roles map to permissions in one table in code. In this spec only the `admin` role
  exists; the model MUST allow adding a read-only `guest` role later without changing route code.
- **FR-035**: A personal access token's scopes MUST be a subset of `kanban:read`, `kanban:write`,
  `jobs:read`, `jobs:write`, and MUST never include `tokens:manage` or any future user, session or
  cost permission.
- **FR-036**: State-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) authenticated by cookie MUST
  carry a CSRF token that matches a value bound to the session (double-submit or synchronizer
  pattern), and MUST have an `Origin` header equal to the site's origin. Requests authenticated by a
  bearer token are exempt, because browsers don't attach bearer tokens automatically.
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
- **FR-042**: Revocation MUST take effect on the next request.

**Data and audit**

- **FR-050**: Data MUST be stored in Amazon Aurora DSQL in us-east-2, accessed through Drizzle ORM.
- **FR-051**: The API MUST connect with an IAM authentication token generated from the Lambda's role
  at connection time. No database password MUST exist in code, configuration, SSM or GitHub.
- **FR-052**: The API's database role MUST have only the privileges it needs. On audit tables it MUST
  have `INSERT` and `SELECT` only. Schema changes MUST use a separate migration role that the API
  Lambda can't assume.
- **FR-053**: Every write (create, update, move, archive, delete, token creation and revocation, sign-in
  and sign-out) MUST write an audit entry: time, actor (user or token ID, never the token itself),
  action, resource ID and outcome.
- **FR-054**: The data access layer MUST retry transactions that fail with SQLSTATE `40001` a bounded
  number of times, and MUST use UUID primary keys.
- **FR-055**: Queries MUST use parameterised statements through the ORM. No SQL MUST be built by
  concatenating input.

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
  checks, validation and audit as REST.
- **FR-065**: MCP tool results MUST mark stored user text as untrusted data, so a client model doesn't
  treat card or note text as instructions.
- **FR-066**: Cost, spend, budget and price data, when added in a later phase, MUST be admin-only,
  behind its own permission and endpoints.

### Key entities

- **User**: a Cognito identity with a role (`admin` now; `guest` possible later).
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
| B1 | Internet to CloudFront | `/admin*`, `/api/*`, `/api/mcp/*`, public pages |
| B2 | CloudFront to the API Lambda (OAC-signed) | the function URL |
| B3 | Browser to Cognito managed login | sign-in, MFA, callback to the site |
| B4 | API Lambda to Aurora DSQL (IAM token over TLS) | database connections |
| B5 | GitHub Actions to AWS (OIDC roles) | site deploy, API deploy |

### Threats and required controls

| ID | Threat | Control (requirement) | Verified by |
|---|---|---|---|
| SR-01 | Session cookie stolen through XSS | `HttpOnly`, `Secure`, `__Host-` cookies (FR-024); a Content-Security-Policy on `/admin` without `unsafe-inline` scripts; React escaping, no raw HTML from stored data | test reads `Set-Cookie` attributes; e2e checks `document.cookie` holds no token; header test checks the CSP |
| SR-02 | Cross-site request forgery | `SameSite` cookies plus CSRF token and `Origin` check on state-changing cookie requests (FR-036) | tests: write without CSRF token → 403; wrong `Origin` → 403; valid → 2xx |
| SR-03 | Tokens or secrets in logs | log redaction of `authorization`, `cookie`, `set-cookie`, tokens and query strings; tokens never in URLs (FR-024) | unit test feeds a request with secrets through the logger and asserts none appear; a CI grep of test logs for the token prefix |
| SR-04 | Private responses cached by CloudFront or the browser | caching-disabled behaviors and `no-store` (FR-004, FR-012) | CDK assertion on the behaviors' cache policy; e2e checks the response headers of `/admin` and `/api/*` |
| SR-05 | Broken access control on a route | global deny-by-default guard (FR-030), declared permission per route (FR-033) | a test enumerates every route and calls it anonymous, with an expired token, a tampered signature, the wrong audience and a token with the wrong scope; each must fail |
| SR-06 | Forged or confused JWT (wrong pool, wrong client, `alg` tricks) | full claim checks with a maintained JWT library pinned to RS256 (FR-031) | tests with tokens from another issuer, another client, `alg: none`, expired, not-yet-valid → 401 |
| SR-07 | Leaked MCP token | hashed storage, prefix for secret scanning, scopes, 90-day maximum expiry, instant revocation, audit (FR-040 to FR-042, FR-053) | tests: revoked → 401; out-of-scope call → 403; database row holds no plaintext token; GitHub secret scanning enabled with a custom pattern for the prefix |
| SR-08 | IAM policy too wide | the API role may only `dsql:DbConnect` on its cluster and read its own parameters; the deploy roles are limited to their stack (FR-013, FR-051) | CDK assertions on every policy statement: no `*` actions, resources limited to named ARNs; `cdk-nag` or an equivalent check in CI |
| SR-09 | SQL or other injection | ORM with parameterised queries (FR-055), schema validation with unknown fields rejected (FR-037) | tests send injection payloads and unknown fields → 400, data unchanged; a lint rule forbids raw SQL helpers outside the migrations folder |
| SR-10 | Brute force or credential stuffing on sign-in | Cognito lockout and MFA required (FR-021); rate limits on the site's auth endpoints; AWS WAF rate rule on `/admin*` and `/api/*` if within the cost ceiling (open question F) | CDK assertion on the pool's MFA setting; test: auth endpoint answers 429 past its limit |
| SR-11 | Compromised dependency or Action in CI or deploy | Actions pinned to commit SHAs; `npm ci` with the lockfile; Dependabot alerts; deploy jobs run only on `main` after approval; separate least-privilege deploy roles (FR-013) | CI check that every `uses:` is a 40-character SHA; OIDC trust policy limited to this repository and the `main` ref, checked by a CDK assertion |
| SR-12 | Secrets committed to the public repository | no secrets in code or config; IAM auth for the database (FR-051); only `.env.example` committed; secret scanning and push protection on | GitHub secret scanning with push protection enabled; a CI scan (for example gitleaks) on every pull request |
| SR-13 | Prompt injection through stored text into agents | MCP results mark stored text as untrusted (FR-065); tokens limited to Kanban and jobs scopes (FR-035) | test: a tool result wraps card text in the untrusted-data marker; a token can't call `tokens:manage` |
| SR-14 | Tampering with the audit log | the API's database role has no `UPDATE` or `DELETE` on audit tables (FR-052) | integration test: `UPDATE` or `DELETE` on an audit row as the API role fails |
| SR-15 | Error responses leaking internals | generic errors (FR-038), same answer for unknown and forbidden resources (FR-039) | tests: a forced database error returns a generic body; unknown and forbidden IDs give the same status and body |
| SR-16 | Direct calls to the function URL bypassing CloudFront | `AWS_IAM` auth with OAC only (FR-011) | CDK assertion on the function URL auth type and the resource policy principal |
| SR-17 | Session that never ends | short access tokens, idle and absolute timeouts, revocation on sign-out (FR-025, FR-026) | tests with a fake clock: idle 31 minutes → sign-in required; after sign-out the old cookie → 401 |
| SR-18 | Admin area found and probed | not linked, not in sitemap or robots, `noindex` (FR-003, FR-004); access still fully gated by SR-05 | e2e: sitemap and navigation contain no `/admin`; response headers include `noindex` |

---

## Success Criteria *(mandatory)*

- **SC-001**: Every `/api/*` route except the health check rejects all five invalid-caller cases of
  SR-05 in the automated suite, and the suite fails if a new route lacks a declared permission.
- **SC-002**: No response from `/admin` or `/api/*` is ever stored by CloudFront (verified by headers
  and CDK assertions).
- **SC-003**: No database password, API key or token exists in the repository, SSM or GitHub
  configuration for the API's data access.
- **SC-004**: An agent can create and move a Kanban card through MCP in under 5 seconds, including a
  cold start.
- **SC-005**: The new resources add no more than about $1 a month at current traffic (DSQL free tier,
  Lambda and Cognito within free usage; *verify* in the plan).

---

## Open questions (not yet decided)

Each has a recommended answer. None is decided until confirmed.

| # | Question | Options | Recommended |
|---|---|---|---|
| A | Kanban visibility | (a) private, in `/admin` only; (b) also a public read-only page with private cards hidden | **(a)**. A public view can follow later as its own feature, with filtering tested in the data layer. |
| B | Job-search contents | (a) applications tracker only; (b) also contacts, interview events, saved searches | **(a)**. Add the rest after the tracker is in use. |
| C | Read-only guest accounts (for recruiters) | (a) later; (b) in the first version | **(a)**. The role model (FR-034) allows adding `guest` without changing route code. |
| D | MCP client authentication in the first version | (a) personal bearer token, stored hashed and revocable; (b) OAuth 2.1 from the start | **(a)**. Cognito has no dynamic client registration, which most MCP OAuth clients expect; revisit when a remote client needs it. |
| E | Where the existing public `/api/chat` route goes once `/api/*` points to the API | (a) keep it on Next.js through a more specific CloudFront behavior ordered before `/api/*`; (b) move it into the API | **(a)** for now, so this feature doesn't touch the public assistant; (b) when Next.js becomes front end only. |
| F | AWS WAF rate-based rule on `/admin*` and `/api/*` | (a) add it; (b) rely on Cognito lockout and app rate limits | **(b)** first: WAF has a fixed monthly cost (*verify*); add (a) if probing shows up in the logs. |
| G | Database foreign keys versus application checks | (a) foreign keys with `NO ACTION`/`RESTRICT`; (b) relationships checked in application code only | **(a)** where child counts are small (card → column → board), decided per relationship in the plan. |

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
- Aurora DSQL, Cognito and the Nest Lambda stay within their free usage at this traffic (*verify*
  current pricing in the plan).
