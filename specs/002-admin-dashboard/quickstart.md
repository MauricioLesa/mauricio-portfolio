# Quickstart: running and verifying stages 1 and 2

Commands run from the repository root unless stated. Nothing here prints or reads `.env` files;
the API's local settings are listed in `apps/api/.env.example`. `--profile dev` is the AWS CLI profile
used for the site today.

## Stage 1

### Local

```sh
npm ci
npm run --workspace apps/api lint
npm run --workspace apps/api typecheck
npm run --workspace apps/api test
npm run --workspace apps/api start:dev      # http://localhost:4000/api/health
npm run package:api-lambda            # writes infra/.build/api.zip (api-ci.yml smoke-tests it)
cd infra && npx cdk synth --app "npx tsx bin/api.ts" -c siteUrl=https://example.cloudfront.net -c originSecretVersion=1
```

Expected:
- health answers `{"status":"ok","commit":"…"}`;
- the placeholder endpoints answer their fixed bodies;
- the zip's smoke test passes.

### Deploy (owner, in order)

Stages 1 and 2 deploy together: the stage 2 code is already in the branch. The one ordered list, from
an empty account to a working sign-in, with every command for PowerShell, is
[docs/deploy-api.md, One-time setup](../../docs/deploy-api.md#one-time-setup-you-in-order). Its
step 12 runs the origin check:
`npm run check:api-origin -- --site https://<site> --origin https://<ApiOriginDomain>`.

Expected output of the origin check: every row is `ok`.
- Health answers 200 with its status and commit, through the site.
- The placeholder route answers 401 through the site: it reaches the API, whose guard refuses it.
- The direct request to the function URL, without the secret header or with a wrong one, gets 403.
- `/api/chat` answers as before.
- No API response is served from the CloudFront cache.

## Stage 2

### Local

```sh
npm run --workspace apps/api test           # unit and integration tests, including the security suite
npm run --workspace apps/api test:routes    # only the route check: fails if a route lacks a permission or public marker
npm test                               # site unit tests
npm run test:e2e                       # site e2e, including the /admin shell and headers
```

The session store's tests run on PGlite (PostgreSQL in the test process; no database to start), with
fakes for Cognito (a local JWKS and token endpoint). Without the AWS settings in
`apps/api/.env.example` the server starts with fail-closed stand-ins: health answers, sign-in and sessions
answer 500. Two behaviours are specific to DSQL and are proven
only by the deployed check:
- the IAM role mapping of the database role;
- `40001` conflicts between concurrent last-seen writes.

Locally, PostgreSQL waits on row locks instead of raising `40001`.

### Deployed check

Steps 13 and 14 of [docs/deploy-api.md](../../docs/deploy-api.md#one-time-setup-you-in-order): the first
sign-in at `/admin` (new password, authenticator app), then
`npm run check:security -- --site https://<site> --origin https://<ApiOriginDomain>`.
- For the signed-in rows, the script asks for the `__Host-session` and `__Host-csrf` cookie values
  at hidden prompts; copy them from the browser's developer tools.
- It sends them only to the site over HTTPS and never prints them, and it signs that session out
  at the end. Left empty, the signed-in rows are reported as skipped and the run fails.

To change the API's reserved concurrency later, set `API_RESERVED_CONCURRENCY` and run Deploy API.

Expected: every row is `ok`. The rows map to the security verification list in
[tasks.md](./tasks.md#stage-2-exit).
