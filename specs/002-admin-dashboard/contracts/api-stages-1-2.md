# API contract: stages 1 and 2

All responses are JSON unless stated, carry `Cache-Control: private, no-store`,
`X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer` (FR-004), and no CORS headers
(FR-036). Error bodies are `{ "error": "<short code>" }` only (FR-038).

## Stage 1

| Method and path | Auth in stage 1 | Auth from stage 2 | Response |
|---|---|---|---|
| `GET /api/health` | public | public | `200 { "status": "ok", "commit": "<7 chars>" }` (FR-005) |
| `GET /api/v1/placeholder` | none | session cookie, permission `placeholder:read` | `200 { "message": "placeholder", "bearerReceived": <boolean> }` |
| `POST /api/v1/placeholder/echo` | none | session cookie, CSRF header, permission `placeholder:write` | body `{ "text": string ≤ 1000 }` (zod, unknown fields → 400, over 100 KB → 413); `200 { "bytes": <request body length>, "bearerReceived": <boolean> }` |
| `POST /api/mcp/placeholder` | none | bearer only; always 401 until tokens exist | `200 { "message": "placeholder" }` |

PR 1.1 serves only health and fixed `{ "message": "placeholder" }` bodies. The echo route and `bearerReceived` come in PR 1.8 (T068); the headers, validation and error bodies above come in stage 2 (T069, T070, T055).

`bearerReceived` exists only to settle open question H. It is true only when an `Authorization`
header with the `Bearer` scheme arrived. The value is never reported, and a signature header added by
CloudFront doesn't count. The field goes away with the placeholder routes.

## Stage 2: `/api/auth/*`

| Method and path | Auth | Behaviour |
|---|---|---|
| `GET /api/auth/login?returnTo=/admin/...` | public | Validates `returnTo`: it must be relative, start with `/admin` and not start with `//`; otherwise it becomes `/admin`. Generates `state`, a PKCE verifier and a `nonce`, and puts them with `returnTo` and the issue time in `__Host-signin`. Redirects 302 to Cognito's authorize endpoint with `response_type=code`, `client_id`, `redirect_uri`, `scope=openid email`, `state`, `nonce`, `code_challenge` and `code_challenge_method=S256`. Writes nothing to the database. |
| `GET /api/auth/callback?code=…&state=…` | public | Always clears `__Host-signin` first. Then checks that the cookie exists, is under 10 minutes old and its `state` matches. Exchanges the code with the verifier at Cognito's token endpoint, verifies the access and ID tokens (FR-031, `nonce`), and requires `admin`. Creates a new session, then discards every Cognito token; an old session cookie presented is revoked. Stores the client IP, country, region and city from CloudFront's viewer headers on the session and its audit rows, never in the log (FR-056). Audits, sets `__Host-session` and `__Host-csrf`, and redirects 302 to `returnTo` (validated again), which removes the code from the address bar. On any failure: one log line and a 302 to `/admin/signed-out?reason=signin_failed`, with no detail and no database write. |
| `GET /api/auth/session` | session cookie | `200 { "user": { "email": string }, "role": "admin", "expiresAt": iso }`, or 401. |
| `POST /api/auth/logout` | session cookie, CSRF header | Revokes the session, audits, clears both cookies, and answers `200 { "logoutUrl": string }`: Cognito's logout endpoint with the client ID and `logout_uri` `<site>/admin/signed-out`. It calls nothing at Cognito itself. The page then sends the browser to `logoutUrl`, which ends Cognito's own sign-in session and returns to `/admin/signed-out`. |

There is no refresh endpoint: the API keeps no Cognito token, and the session's role is fixed at
sign-in (research R7).

## Cookies

| Name | HttpOnly | SameSite | Lifetime | Content |
|---|---|---|---|---|
| `__Host-session` | yes | Lax | browser session; server enforces 30 min idle and 8 h absolute | 32 random bytes, base64url |
| `__Host-csrf` | no | Lax | as the session | random value, also stored on the session |
| `__Host-signin` | yes | Lax | 10 minutes, cleared at the callback | `state`, PKCE verifier, `nonce`, `returnTo`, issue time |

All three are `Secure` and `Path=/`, with no `Domain`.

## Request rules (stage 2)

- **Session-only routes**: `GET /api/auth/session` and `POST /api/auth/logout` need an active session
  and no permission (`@RequireSession()`); every other non-public route names a permission (FR-033).
- **Query parameters**: each route has a strict schema (FR-037). Login answers 400 `invalid_query` to
  an unknown, repeated or too-long parameter; the callback sends any mismatch to the failure redirect.
- **Credential kind**: `/api/v1/*`, `/api/auth/session` and `/api/auth/logout` accept only the
  session cookie; `/api/mcp/*` accepts only `Authorization: Bearer`. The wrong kind, or both → 400.
- **Writes with the cookie**: they need `X-CSRF-Token` equal to the session's value and `Origin`
  equal to the site's origin (the `SITE_ORIGIN` setting), otherwise 403. The `Origin` check and the
  check that `X-CSRF-Token` is present run before any session lookup. The token is compared with the
  session's right after the session is read, before the last-seen write, so a bad token causes no
  database write.
- **Callers without access**: they get the same 401 or 404 body whether or not the resource exists
  (FR-039).
- **Requests with no credential**: they are rejected before any database call (SR-23).
