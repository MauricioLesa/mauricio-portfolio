# Feature Specification: Private Dashboard, Login, Roles and Security

**Feature Branch**: `spec/002-admin-dashboard`

**Created**: 2026-12-10

**Status**: Draft (planning only; no feature code). Anything marked **Recommendation** is a proposal
for Mauricio, not a decision. Decisions he has made are marked **Decided**.

**Input**: Mauricio's words, 2026-12-10 (first message): "this apart from like being my portfolio to
also create like my personal agent and have like a phone interface and a dashboard, like admin
dashboard in the portfolio. And we're going to need to redefine the structure of the files that are
displayed as [static/MDX]. Since I want to be able to change that content and other things directly
on the dashboard, on the admin dashboard, to avoid having to do new deploys. And also, this is a
stretch goal for the future. I would like also a fun application connected to that part, but that is
for the future. For now, let's focus on the dashboard and the admin authentication and the security."

Second message, same day: "Basically, I want this page, apart from like being a portfolio, to have
other uses. One of them is going to be like the dashboard to visualize like the metrics, the AWS
metrics, usage, price, consumption, and all of that. And second, I would like my personal Kanban board
with an MCP. So there we could organize better the different projects we are doing locally. And since
all of that is like going to be my own data, I want privacy, and for that I need the login. So let's
start with the login. I was also thinking on Cognito. And also the possibility of like not just a
single user, but having extra users, like non-admin users. For example, if a interviewer or a
recruiter is interested in my portfolio, I could create him a temporary account, so he could like
take a look at the other functions that I have. And also that way I also practice the security and
all of that of authentication, authorization, roles, and all of that."

**Companion documents**: [plan.md](./plan.md) (architecture, RBAC, data classification, threat model,
cost), [research.md](./research.md) (options compared), [tasks.md](./tasks.md) (tasks grouped into epics).

---

## Phases

This is a platform spec. Only Phase 1 is broken into tasks now ([tasks.md](./tasks.md)); later phases
are specified at outline level and get detailed tasks when they start.

| Phase | Scope | Depends on | Detail now |
|---|---|---|---|
| **1. Identity and access** | Cognito sign-in and sign-out, roles `admin` and `guest`, one server-side policy layer, sessions, guest lifecycle, audit log, rate limits, alerts, security headers, the private Lambda and its CloudFront routing. Deliverable: sign-in/out plus a minimal dashboard shell with a **Users** page (create guest, set expiry, revoke) and a **Sessions** page. | PR #22 merged (preferred) | **Full** (US1, US2, tasks) |
| **2. AWS metrics dashboard** | CloudWatch usage, latency, errors; Cost Explorer cost and forecast (cached daily); Budgets; assistant spend and eval runs. Read-only IAM. | Phase 1 | Outline (US3) |
| **3. Kanban + MCP server** | Personal boards for local projects; an MCP server so Claude Code and agents can read and update cards with scoped, revocable credentials. | Phase 1 | Outline (US4) |
| **4. Content editing without deploys** | The original goal: edit CV, projects, About, Home in the dashboard; drafts, publish, versions; public pages update in about a minute. | Phase 1 | Outline (US5); in scope unless Q10 says otherwise |
| Future | Personal agent, phone interface, fun app | Phases 1 to 3 | Not designed (see "Future") |

## Decided (2026-12-10)

| Topic | Decision |
|---|---|
| Identity provider | **Amazon Cognito**, self-signup off, users created only by the admin. (Auth.js with GitHub and a CloudFront/Lambda@Edge gate were compared and set aside; research R1 keeps the comparison.) |
| Users and roles | **Roles, not a single admin.** Cognito groups `admin` (Mauricio) and `guest` (temporary, invite-only, read-only accounts for recruiters and interviewers). |
| Admin MFA | **Required**, passkey or TOTP (never SMS). |
| Guests | Created by the admin from the dashboard, with an expiry, auto-disabled and cleaned up, revocable immediately, **read-only everywhere**. |
| Authorization | **One server-side policy layer** (role to permission map, deny by default) used by every page, API route and, later, the MCP server. |
| First epic | **Phase 1, identity and access.** It is the gate for everything else. |
| Privacy | Data is classified (public, guest-readable, admin-only) and enforced in the data layer, not only the UI. |
| Guest visibility | Guests read operational metrics and monitoring views (real data) and the Kanban board and projects (real content), read-only. **Anything about money is admin-only**, behind its own permission and endpoints. Kanban boards and cards carry a `private` flag filtered in the data layer. Table under "Data classification". |

## Open questions for Mauricio

Each has a recommendation; answers may change plan.md and tasks.md. Numbered so the PR review can
answer by number. Q2 to Q7 block Phase 1; the rest can wait for their phase. (Guest visibility per
feature was answered on 2026-12-10 and moved to "Decided".)

| # | Question | Options | Recommendation |
|---|---|---|---|
| Q1 | Default guest visibility for NEW Kanban boards and cards | (a) new boards hidden from guests until you mark them guest-visible; cards inherit their board, with a per-card `private` flag; (b) new boards visible by default, hide with `private` | **(a)**. Cards can name companies from job applications, salary notes or client names; a forgotten flag should hide, not expose. Existing boards are migrated hidden too, and you mark the ones to show. |
| Q2 | Guest account default and maximum duration | 3, 7, 14, 30 days | **7 days default, 30 days maximum**, extendable. Guest sessions: 1 h idle, 8 h absolute. Expired accounts are disabled at once and deleted 30 days later (audit entries kept). |
| Q3 | Custom domain before or after Phase 1? | (a) after: stay on `*.cloudfront.net`; (b) before: set up the domain first | **(b) if the domain is coming soon, else (a).** Cookies are host-only (`__Host-`), so they work on either. But Cognito callback and sign-out URLs are registered per exact URL, so a later move means adding the new URLs (keeping the old ones during the switch), changing `NEXT_PUBLIC_SITE_URL`, and signing everyone in again. The bigger reason: passkeys are bound to the sign-in domain, so **passkeys registered on Cognito's prefix domain must be re-registered** after moving to `auth.<domain>` (which also needs an ACM certificate in us-east-1). |
| Q4 | One user pool or two? | (a) **two pools**: admin pool with MFA required, guest pool with MFA optional; (b) one pool with both groups, MFA required for everyone; (c) one pool, MFA optional, the app refuses the `admin` role unless the admin user has MFA configured | **(a)**. Cognito sets "MFA required" per pool, so (a) is the only way to have Cognito itself enforce admin MFA while keeping guests low-friction. And nothing a guest-pool account does can produce an admin: the `admin` role is accepted only from the admin pool's issuer. Same groups model and code; both pools in the free tier. (b) is simplest but every recruiter sets up an authenticator. (c) puts the admin MFA guarantee in app code. Research R1. |
| Q5 | Guest invitation and guest MFA | (a) Cognito's invitation email with a temporary password, changed at first sign-in; (b) passwordless email one-time code (Cognito Essentials choice-based sign-in); (c) a custom magic link | **(b), with MFA optional (offered, not required) for guests.** A one-time code to the guest's mailbox is itself a possession factor, there is no password to reuse or leak, and nothing to install. Guests are read-only, see no private data and expire in days, so requiring an authenticator costs a recruiter's attention for little risk reduction. (a) is the fallback. (c) is not built into Cognito (custom-auth Lambda triggers), so it is more code to secure. Revisit if guests ever get write access. |
| Q6 | Admin second factor | (a) passkey first, TOTP backup; (b) TOTP only | **(a)**; needs the Cognito Essentials tier (managed login, passkeys), inside its free tier for a handful of users. |
| Q7 | Where does the signed-in area live? | (a) same app and build, under `/dashboard`, served by a **second Lambda function with its own IAM role** and its own CloudFront behaviors; (b) same function and role as the public site; (c) separate app on a subdomain | **(a)**. One codebase, but the public function can't touch private data and never receives the session cookie. The area is `/dashboard` (not `/admin`) because guests use it too; admin-only pages sit under it (`/dashboard/users`, `/dashboard/sessions` for all sessions). Revisit (c) with the custom domain. Research R6. |
| Q8 | Kanban MCP: local only or also cloud, and how does it authenticate? | (a) local stdio MCP server in the repo, calling the site's API with an **admin-issued, scoped, hashed, revocable personal access token**; (b) remote MCP endpoint (`/api/mcp`) with OAuth 2.1 + PKCE against Cognito per the MCP authorization spec | **(a) first**, (b) when Claude on the web or phone needs the board. Research R9. Phase 1 already models principals and scopes so either fits. |
| Q9 | Cost data freshness (Cost Explorer API: $0.01 per request) | (a) daily refresh plus at most 3 manual refreshes a day, cached in DynamoDB, hard monthly cap; (b) live | **(a)**: at most about 120 requests a month (about $1.20), usually far fewer. Research R8. |
| Q10 | Does content editing (Phase 4) stay in scope? | yes / later / no | **Yes, as Phase 4**, the original no-redeploy goal. Its sub-decisions, with recommendations, are in research R2 to R4: DynamoDB + S3 with repo MDX as seed and fallback (not a git-based CMS); one-time import; no images at first; CloudFront invalidation so a publish shows in about a minute. |
| Q11 | Alerts | (a) email on every admin sign-in and every guest sign-in, through an SNS topic to the budget-alert address; (b) admin sign-ins only | **(a)**, inside the SNS free tier. |
| Q12 | Audit log retention | 90 days, 1 year, forever | **1 year** (DynamoDB TTL). |

---

## Context: how the site works today

From the code on `main` at ddd619d, plus PR #22 (`epic/deploy-from-ci`, not merged). Details and file
references: [plan.md, "Current state"](./plan.md#current-state).

- There is no login of any kind. Every route is public; the only server state is DynamoDB counters,
  CV grants and (planned) assistant traces in the `Portfolio` table.
- All public content is files in the repo (`content/cv.mdx`, `content/pages/*.mdx`,
  `content/projects/*.mdx`), validated by zod schemas (`src/server/content/schemas.ts`), read once per
  process by `src/server/content/loader.ts`, and prerendered at build time. The assistant's tools, the
  sitemap, the proxy's slug check and the CV PDF read the same files. Changing text needs a deploy.
- CloudFront caches pages for a day (`src/shared/cache.ts`) and forwards **no cookies** to the
  function; each deploy invalidates `/*`. The function URL is reached only through CloudFront with
  Origin Access Control (OAC), which is why browser POSTs send `x-amz-content-sha256`.

---

## Data classification *(mandatory for this feature)*

Every record, field and endpoint belongs to exactly one class. The class is enforced in the server
data layer (each read function takes the caller's principal and filters or refuses), not only in the UI.

| Class | Who can read | Who can write | Examples |
|---|---|---|---|
| **Public** | anyone | admin (through publish, Phase 4) | published portfolio pages, projects, CV, public eval summary |
| **Guest-readable** | admin, guests (read-only) | admin | dashboard shell; operational metrics (Lambda invocations, errors, duration, throttles, CloudFront requests and error rates, DynamoDB usage, monitoring views); eval pass rates; Kanban boards marked guest-visible and their cards that are not marked `private`; a guest's own profile, sessions and audit entries |
| **Admin-only** | admin | admin (and admin-issued tokens within their scopes) | **anything about money**: Cost Explorer data, forecasts, budgets, assistant spend and spend caps, per-call and per-turn costs; Kanban boards not marked guest-visible and any card or board marked `private`; AWS account ID, ARNs; users, all sessions, full audit log, access tokens, settings; content drafts and versions (Phase 4) |

Rules:

- Deny by default: a resource, field or endpoint with no declared class is admin-only.
- **Money has its own permission (`costs:read`) and its own endpoints** (`/api/dashboard/v1/costs/*`).
  Cost fields are never mixed into metrics or Kanban responses, so a guest can't receive one by
  accident through a shared endpoint.
- Guest responses are built from explicit zod projections (allow-lists of fields), never by deleting
  fields from an admin object. A schema test proves no guest projection contains a money field
  (`*Usd`, `cost*`, `spend*`, `budget*`, `cap*`, `price*`, `amount*`, `currency`) or an AWS identifier
  (`accountId`, `arn`).
- Kanban filtering happens in the repository query (guests never load hidden boards or `private`
  cards into memory for a response), because cards can name companies from job applications, salary
  notes or client names.

### Guest visibility per resource (decided 2026-12-10)

Mauricio's words: "it's going to have like read permissions for some of the dashboard data. Like you
said, users like metrics, how I monitor the Lambda functions, the different things. But things like
cost and other things related to money are private. Secondly, he's going like to be able to see my
Kanban and like the projects I'm doing, just to see that I am doing different things and how I work,
like how I organize."

| Resource (phase) | Guest sees | Notes |
|---|---|---|
| Dashboard shell, feature tour (1) | yes, read-only | |
| Own profile, own sessions, own audit entries (1) | yes (own only) | a guest may end their own sessions (sign-out) |
| Users, other sessions, full audit log, access tokens, settings (1, 3) | **no** | identities and credentials |
| Operational metrics: Lambda invocations, errors, duration, throttles; CloudFront requests and error rates; DynamoDB usage; monitoring views (2) | **yes, real data, read-only** | served by `/api/dashboard/v1/metrics/*`, which carries no money fields |
| Eval pass rates and run history (2) | yes, without the cost columns | the cost per run is money, so it is cut from the guest projection |
| Costs, forecast, budgets, assistant spend and caps, per-call and per-turn costs (2) | **no** | `costs:read`, admin only, separate endpoints |
| AWS account ID, ARNs (2) | **no** | stripped from every guest projection |
| Kanban boards marked guest-visible, and their cards (3) | **yes, real content, read-only** | to show how he works and organises |
| Kanban boards not marked guest-visible; any board or card marked `private` (3) | **no** (not listed, not counted, 404 by ID) | safety valve for job-application, salary or client details |
| Content drafts and versions (4) | **no** | unpublished work |

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Admin signs in securely; everything private stays private (Phase 1, Priority: P1)

Mauricio opens `/dashboard`, signs in through Cognito with his password and passkey (or TOTP), and
lands on the dashboard. No other account, token or crafted request can read private data or change
anything.

**Why this priority**: every other story sits behind this gate.

**Independent Test**: with only this story built, the dashboard shows the signed-in user and role and
a sign-out button; the authorization suite proves every private route and action rejects anonymous,
expired, tampered, wrong-pool, wrong-audience and guest callers.

**Acceptance Scenarios**:

1. **Given** no session, **When** anyone opens `/dashboard` or any page under it, **Then** they are
   sent to sign-in and no dashboard data is returned.
2. **Given** no session, **When** any request reaches `/api/dashboard/*`, **Then** it gets 401 with no
   data, and the attempt counts toward the rate limit.
3. **Given** the second factor is skipped or wrong, **When** signing in to the admin pool, **Then** no
   session is created (Cognito enforces it).
4. **Given** repeated failed sign-ins, **Then** Cognito's lockout delays further attempts, and the
   app's own sign-in endpoints answer 429 past their hourly limit.
5. **Given** a successful admin sign-in, **Then** an alert email is sent and an audit record written
   (time, coarse location from CloudFront, browser family; never the raw IP).
6. **Given** a session idle for 30 minutes or older than 8 hours, **Then** a new sign-in is required.
   Access tokens live 15 minutes; refresh tokens rotate on every use, and a reused (already rotated)
   refresh token ends that session. Sign-out revokes the refresh token at Cognito and clears the
   cookies; "sign out everywhere" ends every session issued before it.
8. **Given** the admin opens the Sessions page, **Then** every active session (role, user, started,
   last seen, browser family, coarse location) is listed, and any one can be ended; the user's next
   request is rejected.
7. **Given** the admin is signed in, **When** a public page is requested, **Then** the session cookie is
   not sent to the public function and the page is identical to an anonymous visitor's.

---

### User Story 2 - Admin invites a temporary guest (Phase 1, Priority: P1)

Mauricio creates a guest account for a recruiter (email, expiry date, optional note), the recruiter
gets an invitation, signs in, and sees the guest-readable areas. When the account expires or is revoked, it stops
working at once.

**Why this priority**: it is the second role, and it proves the role model end to end.

**Independent Test**: create a guest that expires in 1 hour (fake clock in tests); the guest sees the
guest-readable areas and gets 403 on every admin-only endpoint; after expiry or revocation, every request gets 401.

**Acceptance Scenarios**:

1. **Given** the admin, **When** creating a guest (email, expiry, optional note), **Then** the account
   is created in the guest pool (Q4), in the `guest` group, with an expiry no later than the maximum
   (Q2), an invitation is sent (Q5), and the action is audited. Self-signup does not exist in any pool,
   and no endpoint can add a user to the `admin` group.
2. **Given** a signed-in guest, **When** they call any private endpoint or any write endpoint, **Then**
   the answer is 403, the attempt is audited, and no private field appears in any response.
3. **Given** a guest past their expiry, **When** they make any request with a still-valid token,
   **Then** it is rejected (the server checks the guest record on every request, not only the token).
4. **Given** the admin revokes a guest, **Then** the guest's sessions end within one request (refresh
   tokens revoked at Cognito, account disabled, server-side record marked revoked).
5. **Given** a guest account, **When** the admin lists users, **Then** status (invited, active,
   expired, revoked), expiry, last sign-in and sign-in count are shown; extending or revoking is one action.
6. **Given** expired guests, **When** the daily cleanup runs, **Then** they are disabled in Cognito and
   deleted after the grace period (Q2), with their audit entries kept.
7. **Given** a guest signs in, **Then** the admin gets an alert (Q11) and the sign-in is audited.
8. **Given** a guest, **When** they try any write (create, update, delete, revoke, refresh costs),
   **Then** the policy layer refuses it before any handler code runs: guests are read-only everywhere.

---

### User Story 3 - AWS metrics and cost dashboard (Phase 2, Priority: P2, outline)

Mauricio sees usage, latency, errors and cost of the site in one place: requests and errors
(CloudFront, Lambda), Lambda duration and throttles, DynamoDB usage, assistant spend against caps (the
existing counters), eval runs, and month-to-date cost by service with the forecast and the budget.
Guests see the operational metrics and monitoring views with real data, read-only; nothing about money and no AWS identifiers.

**Independent Test**: with fake metric and cost sources, the admin view shows the fixtures, the guest
view shows the operational metrics and no cost field (`/costs/*` answers 403), and a manual cost refresh beyond the daily cap is refused.

**Acceptance Scenarios**:

1. **Given** cost data cached less than a day ago, **When** the admin opens the cost view, **Then** no
   Cost Explorer request is made.
2. **Given** the manual refresh cap or the monthly Cost Explorer request cap is reached, **Then** the
   refresh button is disabled and the server refuses further calls.
3. **Given** a guest, **When** they open metrics, **Then** they get real operational metrics, read-only,
   with no money field anywhere in the response; every `/api/dashboard/v1/costs/*` endpoint answers 403.
4. **Given** a metrics source fails, **Then** the view shows the last cached data with its age.

---

### User Story 4 - Personal Kanban board with an MCP server (Phase 3, Priority: P3, outline)

Mauricio keeps boards for his local projects (columns, cards, labels, links to repos and PRs). Claude
Code and other agents read and update the board through an MCP server using a personal access token
he created for that client, with scopes and an expiry, which he can revoke at any time. Cards are
hidden from guests until he marks a board guest-visible (Q1), and any board or card can be marked
`private` to hide it again.

**Independent Test**: create a token with `kanban:read`; through the local MCP server, an agent can list
cards but gets an authorization error on "move card"; after revocation, every call fails.

**Acceptance Scenarios**:

1. **Given** a token scoped `kanban:read`, **When** a write tool is called, **Then** it is refused and audited.
2. **Given** a token, **Then** it is shown once at creation, stored only as a hash, has an expiry, and
   is limited to Kanban scopes (it can never read costs, users or content).
3. **Given** a guest, **When** they open the Kanban, **Then** they see guest-visible boards and their
   non-`private` cards with real content, read-only; hidden boards and `private` cards are not listed,
   not counted, and answer 404 by ID.
4. **Given** MCP tool input, **Then** it is validated with zod like any other input, and card text is
   treated as data (it can't change the agent's permissions; tool results are marked as untrusted content).

---

### User Story 5 - Edit and publish site content without a deploy (Phase 4, Priority: P4, outline)

Mauricio edits his CV, a case study, About or the Home one-liner, saves a draft, previews it, and
publishes. The public page shows it within about a minute. Invalid content can't be saved; content
can't run code.

**Independent Test**: change the Home one-liner, publish, and see `/` show it within the target time,
with the repo unchanged and no deploy.

**Acceptance Scenarios**:

1. **Given** a change, **When** saved, **Then** it is a draft, validated with the same zod schemas as
   the public site, and the public page doesn't change.
2. **Given** a draft, **When** previewed, **Then** it renders like the public page on a never-cached,
   admin-only route.
3. **Given** a publish, **Then** today's cross-document rules (`scripts/content-checks.ts`: 1 to 3
   featured projects, slug matches, case-study H2 sections, CV skill formatting, eval-count prose,
   guardrail prompts match eval cases) run, a version is recorded, and the affected public pages, the
   sitemap and the assistant's tools show it within about a minute (research R3).
4. **Given** a body with MDX/JSX, `<script>`, `{expression}`, `import`, raw HTML, event attributes or
   a `javascript:` link, **Then** it is rejected or rendered as inert text.
5. **Given** the store is unreachable, **Then** public pages fall back to the last good content.
6. **Given** two tabs edit the same document, **Then** the second save is rejected as a conflict.
7. **Given** a document's history, **When** the admin restores version N, **Then** a new version with
   N's content is created (append-only history).

---

### User Story 6 - Later: assistant settings, guardrail examples, CV PDF (after Phase 4)

Outline only; specified fully when their epic starts.

- Assistant settings: model (allow-list from `src/server/assistant/pricing.ts`), effort, spend caps
  only at or below the deploy-time ceilings (recommended: a stolen admin session can then at worst
  lower costs, never raise them); missing settings fall back to deploy-time values.
- Guardrail examples: each prompt must still match an eval case word for word (001 T089 rule).
- CV PDF: upload (checked as PDF, at most 2 MB and 2 pages) through a presigned S3 upload, or
  regenerate; the deploy's `DeployCv` must then stop overwriting it (research R7).

---

### Edge Cases

- Cognito is down: the dashboard shows "sign-in unavailable"; the public site is unaffected.
- JWKS fetch fails: requests are rejected (fail closed).
- A guest-pool token carrying a forged or real `admin` group: rejected, because `admin` is only
  accepted from the admin pool's issuer and app client.
- A token from the right pool but another app client, an ID token used as an access token, `alg: none`
  or HS256, or a token from another pool: rejected.
- A guest whose expiry passes mid-session: the next request is rejected.
- A deleted-then-recreated guest with the same email gets a new `sub`; old tokens and records don't match it.
- The dashboard path is misrouted to the public function: its private routes are disabled there and answer 404.
- A content publish succeeds but the CloudFront invalidation fails: the publish stays, the error is
  shown and audited, and a "refresh public cache" action retries.
- Oversized input (for example a body over 50 KB, a card over 10 KB): rejected before parsing.
- Clock skew: token time checks allow at most 60 seconds.
- A personal access token leaked into a repo: it only has Kanban scopes and an expiry; revocation is
  immediate; tokens have a recognisable prefix so secret scanners can find them.

## Requirements *(mandatory)*

### Functional Requirements

**Identity and sessions**

- **FR-001**: Identities MUST come from Amazon Cognito (one or two user pools, Q4) with self-signup
  off; users are created only by the admin. Admin sign-in MUST require MFA (passkey or TOTP, never
  SMS). Guest MFA follows Q5.
- **FR-002**: Sign-in MUST use the OAuth 2.0 authorization code flow with PKCE (S256), `state` and
  `nonce`, with the code exchanged on the server.
- **FR-003**: Session tokens MUST live only in `HttpOnly`, `Secure`, `SameSite=Strict`, `__Host-`
  cookies; never readable by JavaScript, in URLs, in logs or in HTML.
- **FR-004**: Every request to the dashboard or its API MUST verify the token's signature (JWKS),
  issuer, client, `token_use`, expiry, and derive the role from (issuer, group); any error fails closed.
- **FR-005**: Sessions MUST expire on idle and absolute limits per role (admin: 30 min / 8 h; guest:
  Q2). Access tokens MUST live at most 15 minutes; refresh tokens MUST rotate on every use, and reuse
  of a rotated refresh token MUST end the session. Sign-out MUST revoke the refresh token; "sign out
  everywhere" MUST end all earlier sessions.
- **FR-005a**: The system MUST keep a server-side session record per sign-in so the admin can list
  active sessions (own and everyone's) and end any one; guests can list and end their own.
- **FR-006**: The same verification MUST accept a bearer token from future clients (phone, agent, MCP)
  without redesign; machine tokens resolve to a principal with scopes instead of a role.

**Authorization**

- **FR-007**: Authorization MUST go through ONE server-side policy layer: a role to permission map
  (and token scopes), deny by default, called by every page, route handler, data function and, later,
  every MCP tool (not only the proxy or UI). Each route declares the permission it needs; an
  undeclared route is unreachable.
- **FR-008**: Roles: `admin` (all permissions) and `guest` (read-only everywhere: guest-readable data, own
  account, own sessions, own audit entries). No guest permission is a write. The `admin` role is
  granted only by membership in the `admin` group (of the admin pool, if Q4 = two pools), never by
  any API. Machine tokens get only the scopes they were issued with.
- **FR-009**: Data MUST be classified (public, guest-readable, admin-only) and the data layer MUST refuse to
  return data above the caller's clearance; guest responses MUST be built from explicit field allow-lists. Each resource MUST declare its
  class; undeclared means admin-only. Money data MUST have its own permission (`costs:read`, admin
  only) and its own endpoints, never mixed into other responses.

**Guest lifecycle**

- **FR-010**: The admin MUST be able to create, list, extend, revoke and delete guest accounts from
  the dashboard, each with an expiry no later than the maximum (Q2), and with the invitation method of Q5.
- **FR-011**: Guest expiry and revocation MUST be enforced on every request from a server-side record,
  and propagated to Cognito (refresh tokens revoked, user disabled); a daily job cleans up expired accounts.

**Abuse, audit, alerts**

- **FR-012**: Sign-in endpoints, writes and expensive reads MUST be rate limited per client and per
  principal with the existing atomic counters, on top of Cognito's lockout.
- **FR-013**: Every sign-in (success and failure the app can see), sign-out, user creation, role or
  group change, expiry change, revocation, token change, write and denied request MUST produce an
  append-only audit record that no role can edit or delete.
- **FR-014**: Admin sign-ins and guest sign-ins MUST trigger an alert to the admin (Q11).
- **FR-015**: State-changing requests MUST be protected against CSRF: `SameSite=Strict` cookies, an
  `Origin` check against the configured site URL, and a required custom header. Bearer-token requests
  (no cookies) are exempt by construction.

**Isolation and headers**

- **FR-016**: No dashboard code, private data or private text MUST appear in the HTML or JavaScript of
  public pages; dashboard client code MUST load only under `/dashboard`.
- **FR-017**: Dashboard pages and API responses MUST be `Cache-Control: no-store`, never cached by
  CloudFront, `X-Robots-Tag: noindex`, disallowed in `robots.txt`, and absent from the sitemap.
- **FR-018**: Private writes, metrics and cost reads, Cognito user administration and CDN invalidations
  MUST be possible only with the dashboard function's IAM role; the public function's role gains nothing.
- **FR-019**: All responses MUST carry the security headers and CSP of 001's T105; dashboard pages get a
  stricter policy (no third-party origins).

**Metrics and cost (US3, Phase 2)**

- **FR-020**: Metrics MUST come from CloudWatch (`GetMetricData`) and costs from Cost Explorer
  (`GetCostAndUsage`, forecast) and AWS Budgets, read with read-only IAM permissions, cached in
  DynamoDB (cost refreshed at most daily plus capped manual refreshes), with a hard monthly cap on
  Cost Explorer requests (Q9).
- **FR-021**: Guests MUST get real operational metrics read-only and MUST NOT receive any money field
  (costs, forecasts, budgets, spend, caps, per-call or per-turn costs) or AWS account ID/ARN; cost data
  is served only by `costs:read` endpoints.

**Content (US5, Phase 4)**

- **FR-022**: Editable content MUST have draft and published states and an append-only version
  history with restore.
- **FR-023**: Content MUST be validated with the existing zod schemas on every write and read, and with
  the existing cross-document rules on publish; one set of schemas and rules serves the repo CLI and the dashboard.
- **FR-024**: Stored content MUST NOT execute code: Markdown through an allow-list of elements and
  components; no MDX/JSX evaluation from the database.
- **FR-025**: Public pages, sitemap, proxy slug check and assistant tools MUST read published content;
  a publish MUST reach the public site within about a minute (research R3) without a deploy, and fall back to
  the last good content if the store can't be read.
- **FR-026**: The repo MDX MUST remain the seed for local dev, CI and tests (`AWS_MODE=fake`, no AWS).

**Kanban and MCP (US4, Phase 3)**

- **FR-027**: Boards MUST have a guest-visible flag (default per Q1) and boards and cards a `private`
  flag; guests MUST see only guest-visible, non-private boards and cards (real content, read-only),
  filtered in the repository query.
- **FR-028**: The admin MUST be able to create, list and revoke personal access tokens with scopes
  (`kanban:read`, `kanban:write`), an expiry (maximum 90 days) and a label per client; tokens are shown
  once and stored as hashes.
- **FR-029**: An MCP server MUST expose the Kanban operations as tools over the same API, with the same
  validation, authorization and audit as the dashboard.

### Key Entities

- **Principal**: who is calling. Human (Cognito `sub`, pool, role) or machine (token ID, scopes).
- **Role**: `admin` or `guest`, mapped to permissions in one place in code.
- **Guest account**: `sub`, email, status (invited, active, expired, revoked), created by, expiry,
  note, last sign-in, sign-in count.
- **Session**: cookies with short-lived tokens plus a server-side session record (ID, principal,
  started, last seen, idle and absolute expiry, browser family, coarse location, ended) and a
  "valid after" marker per principal for sign-out-everywhere.
- **Personal access token**: ID, label, scopes, hash, created, expiry, last used, revoked.
- **Audit record**: append-only; time, principal, action, target, outcome, hashed client address.
- **Metrics snapshot / cost snapshot**: cached query results with source, time range and fetch time;
  metrics snapshots are guest-readable; cost snapshots are admin-only and stored separately.
- **Content document and version**: as today's frontmatter plus a Markdown body; draft, published
  pointer, immutable versions.
- **Board, column, card**: Kanban entities; boards have `guestVisible` and `private`, cards have
  `private`; optional links (repo, PR, spec).

## Success Criteria *(mandatory)*

- **SC-001**: The authorization suite covers 100% of dashboard routes, API endpoints and MCP tools
  (a test fails when a new route is not listed), and each rejects anonymous, expired, tampered,
  wrong-pool and under-privileged callers.
- **SC-002**: No guest response contains a money field or an AWS identifier, and no hidden or
  `private` Kanban item: checked by a schema test over every guest projection and by the authorization
  matrix on real responses.
- **SC-003**: No public page's HTML or JavaScript contains dashboard code (e2e test with a marker string).
- **SC-004**: A revoked guest or token is rejected on its next request (0 requests allowed after revoke).
- **SC-005**: Added AWS cost stays under $2 a month at current traffic, including Cost Explorer calls;
  the whole stack stays under the constitution's $10 (estimate in plan.md).
- **SC-006**: A published text change shows on the public page within 2 minutes, without a deploy, in 9 of 10 tries.
- **SC-007**: Every sign-in produces an audit record, and every admin and guest sign-in an alert (tested with fakes).

## Assumptions

- One admin, a few guests a month, very low public traffic.
- The site stays on the default `*.cloudfront.net` domain until the optional custom-domain epic, unless Q3 moves the domain first.
- The Anthropic provider that shipped is the assistant's provider (001 planned Bedrock).
- PR #22 (`epic/deploy-from-ci`: deploy from GitHub Actions with OIDC and an approval gate, and
  `npm run cv:pdf`) merges before this feature's infra epics; otherwise the same changes are deployed by hand.
- Mauricio creates the Cognito admin user, enrols the passkey/TOTP, enables Cost Explorer, and sets any
  new SSM parameters himself (Principle V); agents write CDK and stop.

## Future (not designed here)

How the stretch goals plug into this foundation, so nothing built now blocks them:

- **Phone interface**: a native app or PWA with its own public Cognito app client (code + PKCE, no
  secret) against the same pools, calling the same `/api/dashboard/v1/*` endpoints with a bearer token.
  Behind CloudFront OAC the token travels in a custom header, because OAC uses `Authorization` for its
  own signature (research R5).
- **Personal agent**: a private assistant for Mauricio, reusing the agent loop in
  `src/server/assistant/agent.ts` with admin-only tools that call the same API (so it inherits
  authorization, validation and audit). It writes drafts and Kanban cards; publishing stays a human action.
- **Remote MCP**: the Kanban MCP server exposed at `/api/mcp` (Streamable HTTP) with OAuth per the MCP
  authorization spec, for Claude on the web or the phone (Q8 option b).
- **Fun application**: another client of the same API and identity provider, with its own app client,
  scopes and data class.
