# Quickstart: running and verifying stages 1 and 2

Commands are written for the repository root unless stated. Nothing here prints or reads `.env`
files; local settings for the API are listed in `api/.env.example`.

## Stage 1

### Local

```sh
npm ci
npm run --workspace api lint
npm run --workspace api typecheck
npm run --workspace api test
npm run --workspace api start:dev      # http://localhost:4000/api/health
npm run --workspace api package:lambda # writes infra/.build/api.zip and smoke-tests it
npx --prefix infra cdk synth --app "npx tsx bin/api.ts"
```

Expected: health answers `{"status":"ok","commit":"…"}`; the placeholder endpoints answer their
fixed bodies; the zip's smoke test passes.

### First deploy (owner, in order)

1. **Concurrency quota.** Service Quotas → AWS Lambda → Concurrent executions (us-east-2): request
   an increase (for example to 100).
2. **API bootstrap.** From `infra/`:
   `npx cdk deploy --app "npx tsx bin/api-bootstrap.ts" --profile dev`, then
   `npx cdk bootstrap --qualifier papi --cloudformation-execution-policies <ApiExecutionPolicyArn output> --profile dev aws://<account>/us-east-2`.
3. **Roles.** `npx cdk deploy --app "npx tsx bin/github-deploy.ts" --profile dev`; note
   `ApiDeployRoleArn`. (Stage 2 redeploys this stack to add the migration role.)
4. **GitHub environment** `AWS deploy API`: deployment branches `main` only, required reviewer
   yourself, secret `AWS_API_DEPLOY_ROLE_ARN`, variable `AWS_REGION=us-east-2`.
5. **Deploy the API**: Actions → Deploy API → Run workflow on `main`. Note `ApiOriginDomain`.
6. **Route the site to it**: set the repository variable `API_ORIGIN_DOMAIN`, run the site's Deploy.
7. **Check**: `npm run check:api-origin -- --site https://<site> --origin https://<ApiOriginDomain>`.
8. **Guardrail**: re-run the default `cdk bootstrap` with the guardrail policy added (task T018
   gives the exact command), then confirm the site deploy still succeeds.

Expected output of step 7: every row `ok`. In particular, the POST body's byte count is echoed, the
`Authorization` header is reported as present, the direct origin request is refused (403), and
`/api/chat` still answers as before.

## Stage 2

### Local

```sh
npm run --workspace api test           # unit and integration tests, including the security suite
npm run --workspace api test:routes    # fails if any route lacks a permission or public marker
npm test                               # site unit tests
npm run test:e2e                       # site e2e, including the /admin shell and CSP headers
```

The integration tests run against a local PostgreSQL in Docker with the same schema, and against
fakes for Cognito (a local JWKS and token endpoint) and KMS. DSQL-specific behaviour (IAM tokens,
`40001` conflicts) is covered by unit tests with a fake driver and by the deployed check.

### Deploy (owner, in order)

1. Confirm open question J.
2. **GitHub environment** `AWS migrate API`: `main` only, required reviewer, secret
   `AWS_API_MIGRATE_ROLE_ARN`.
3. Run Deploy API (creates the DSQL cluster, KMS key and Cognito); approve the migration job when
   it waits.
4. **Create the admin user** (Cognito console or CLI): add it to the `admin` group, sign in once at
   `/admin`, and enrol TOTP.
5. Run the site's Deploy (CSP, `/admin` behavior and page).
6. When the quota increase is granted, set the API's `reservedConcurrency` context and deploy.
7. **Check**: `npm run check:security -- --site https://<site> --origin https://<ApiOriginDomain>`.
   For the signed-in rows, set `CHECK_SESSION_COOKIE` in that terminal only, from your browser's
   developer tools. The script never prints it. Sign out afterwards, which revokes that session.

Expected: every row `ok`. The rows map to the security verification list in
[tasks.md](./tasks.md#stage-2-exit).
