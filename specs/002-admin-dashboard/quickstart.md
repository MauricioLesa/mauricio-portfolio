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

### First deploy (owner, in order)

1. **Concurrency quota.** Service Quotas → AWS Lambda → Concurrent executions (us-east-2): request
   an increase, for example to 100. The API's first deploy waits for it: the API reserves its own
   concurrency (FR-067), and AWS keeps 10 executions unreserved.
2. **Site bootstrap limits.** From `infra/`:
   `npx cdk bootstrap --template bootstrap/site.json --profile dev aws://<account>/us-east-2`.
   Then run the site's Deploy workflow once; it must still succeed, and redeploy the site's GitHub
   role stack with your own credentials (docs/deploy-api.md, step 2).
3. **API bootstrap.** From `infra/`:
   `npx cdk bootstrap --template bootstrap/api.json --qualifier papi --toolkit-stack-name CDKToolkitApi --profile dev aws://<account>/us-east-2`.
   This creates a second toolkit stack and leaves the default one alone.
4. **Roles.** `npx cdk deploy --app "npx tsx bin/github-api-deploy.ts" --profile dev` (this stack
   deploys with your own credentials, never through bootstrap roles). Note
   `ApiDeployRoleArn`. Stage 2 redeploys this stack to add the migration role.
5. **Origin secret** (research R14). Made and stored in one step, so the value is never shown; the
   command prints only the parameter's version:
   `aws ssm put-parameter --name /portfolio/api-origin-secret --type String --value "$(openssl rand -base64 48 | tr -d '\n')" --profile dev --region us-east-2`.
   To rotate it later, follow the four steps in research R14.
6. **GitHub.**
   - Environment `AWS deploy API`: deployment branches `main` and `feat/api-placeholder-server`, required reviewer yourself,
     secret `AWS_API_DEPLOY_ROLE_ARN`, variable `AWS_REGION=us-east-2`.
   - Repository variable `API_ORIGIN_SECRET_VERSION`: the version step 5 printed.
   - Repository variable `API_RESERVED_CONCURRENCY`: the API's reserved executions, for example 5 (needs step 1).
7. **Deploy the API.** Actions → Deploy API → Run workflow on `main` or `feat/api-placeholder-server`. Note `ApiOriginDomain`.
8. **Route the site to it.** Set the repository variable `API_ORIGIN_DOMAIN`, then run the site's
   Deploy.
9. **Check.**
   `npm run check:api-origin -- --site https://<site> --origin https://<ApiOriginDomain>`.
10. **Negative checks** ([docs/deploy-api.md](../../docs/deploy-api.md) gives the commands): the site
   chain on `ApiStack`, `CDKToolkitApi`, both GitHub role stacks and `PortfolioAuthStack`, and the
   API chain on `PortfolioStack`, are all denied.

Expected output of step 9: every row is `ok`.
- The POST body's byte count is echoed.
- `bearerReceived` is true with `Authorization: Bearer …` on both GET and POST, and false without
  it.
- The direct request to the origin, without the secret header or with a wrong one, gets 403.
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

### Deploy (owner, in order)

1. Nothing to confirm for open question J: it is decided, and sessions store no Cognito token.
2. Run Deploy API, which creates the DSQL cluster. Note `ClusterArn`, then redeploy the roles:
   `npx cdk deploy --app "npx tsx bin/github-api-deploy.ts" -c "apiClusterArn=<ClusterArn>" --profile dev`.
   Note `ApiMigrateRoleArn`.
3. Create the GitHub environment `AWS migrate API`: `main` only, required reviewer, secret
   `AWS_API_MIGRATE_ROLE_ARN`.
4. Run Deploy API again, and approve the migration job when it waits.
5. **Cognito** (once; research R6). From `infra/`:
   1. Deploy the pool with your own credentials. The prefix must be unique in us-east-2 and may
      not contain `aws`, `amazon` or `cognito`:
      `npx cdk deploy --app "npx tsx bin/auth.ts" -c "siteUrl=https://<site>" -c "cognitoDomainPrefix=<prefix>" --profile dev`.
      Its outputs are named after the API settings: `CognitoDomain`, `CognitoIssuer`,
      `CognitoClientId`, `CognitoRedirectUri`, plus `UserPoolId` and `CognitoLocalClientId`.
   2. Create the admin user. Cognito emails a temporary password, valid for 3 days:
      `aws cognito-idp admin-create-user --user-pool-id <UserPoolId> --username <your email> --user-attributes Name=email,Value=<your email> Name=email_verified,Value=true --desired-delivery-mediums EMAIL --profile dev`.
   3. Add it to the group:
      `aws cognito-idp admin-add-user-to-group --user-pool-id <UserPoolId> --username <your email> --group-name admin --profile dev`.
   4. Set the Cognito settings for Deploy API and run it. Then sign in at `/admin`: set your
      password and scan the QR code with an authenticator app.
6. Run the site's Deploy (CSP, `/admin` behavior and page).
7. To change the API's reserved concurrency, set `API_RESERVED_CONCURRENCY` and run Deploy API.
8. **Check.**
   `npm run check:security -- --site https://<site> --origin https://<ApiOriginDomain>`.
   - For the signed-in rows, the script asks for your session cookie at a hidden prompt; copy it
     from the browser's developer tools.
   - It sends the cookie only to the site over HTTPS and never prints it, and it signs that session
     out at the end.

Expected: every row is `ok`. The rows map to the security verification list in
[tasks.md](./tasks.md#stage-2-exit).
