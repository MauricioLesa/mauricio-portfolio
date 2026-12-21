# Deploying the API

The `Deploy API` workflow (`.github/workflows/deploy-api.yml`) deploys `ApiStack`
(`infra/bin/api.ts`): the API's Lambda function, its function URL, its log group and its Aurora DSQL
cluster in `us-east-2`, then migrates the database.
The site's CloudFront sends `/api/v1/*`, `/api/auth/*`, `/api/mcp/*` and `/api/health` to it once
`API_ORIGIN_DOMAIN` is set ([deploy.md](deploy.md)).

1. **Only main or the API epic.** It runs on `main`, or on `feat/api-placeholder-server` so the API
   is checked deployed before that branch reaches `main` (FR-013). Any other ref stops at once.
2. **API CI first** (`api-ci.yml`: types, lint, tests, build, package smoke test).
3. **Package.** A job without AWS access runs `npm run package:api-lambda`.
4. **Approval.** The deploy job runs in the GitHub `AWS deploy API` environment and waits for you.
5. **Deploy.** It checks its secret and variables (names only), signs in through OIDC and runs
   `cdk deploy ApiStack`.
6. **Migrate.** A second approval, in the `AWS migrate API` environment. The job unzips the package
   from step 3 (no checkout, no `npm install`), signs in as the migration role and runs
   `node dist/platform/db/migrate-cli.js`, which applies the steps not yet in `schema_migrations`.
   Migrations run only here: never in the API, never at request time.

One API deploy runs at a time (group `deploy-api`), never cancelled. Cost: $0 (free IAM, the Lambda
free tier, an SSM standard parameter, free Actions minutes on a public repository, and DSQL's free
tier of 100,000 DPUs and 1 GB a month; an idle cluster costs no DPUs).

## How the two deploys are kept apart

Each deploy has its own GitHub environment, its own OIDC role and its own CDK bootstrap (research R4):

| | Site | API |
|---|---|---|
| GitHub environment | `AWS deploy` | `AWS deploy API` |
| OIDC role (stack) | `GithubDeployStack` | `GithubApiDeployStack` |
| Bootstrap template | `infra/bootstrap/site.json` | `infra/bootstrap/api.json` |
| Qualifier, toolkit stack | `hnb659fds`, `CDKToolkit` | `papi`, `CDKToolkitApi` |
| Execution role | `AdministratorAccess`, minus a guardrail on everything of the API's | only the API's own resources |
| Roles it creates | must carry `boundary-for-portfolio-site` (everything but the guardrail) | must carry `boundary-for-portfolio-api` (logs, its parameters, its database) |

The site's deploy role may not run CloudFormation on `ApiStack`, `CDKToolkitApi`, either GitHub role
stack or `PortfolioAuthStack`; the API's may run it on `ApiStack` only. Both GitHub role stacks are
deployed with your own credentials, never through a bootstrap role. The site's guardrail also
refuses IAM users and access keys, any change to the site boundary or the bootstrap roles, and
assuming the API's roles, so nothing the site deploys (a custom resource, a role) can reach the API.
The API's GitHub role may assume only its deploy and file-publishing roles, not the lookup role,
which can read the whole account.

The templates are the one `cdk bootstrap --show-template --json` prints for the pinned CLI
(`infra/bootstrap/base.json`), patched by `infra/lib/bootstrap-templates.ts`. After an `aws-cdk`
upgrade, run `cd infra && npx tsx scripts/write-bootstrap-templates.ts`, review the diff and
bootstrap both again; `infra/test/bootstrap.test.ts` fails until the files match the patches.
Never edit `base.json` by hand: the test checks it only through its `GeneratedBy` stamp.

## One-time setup (you, in order)

Every command works in PowerShell. Run them from `infra/`, signed in with
`aws sso login --profile dev`, unless a step says otherwise. Replace each `<…>` placeholder:
`<account>` is your AWS account ID, `<site>` the site's host (the `SITE_URL` variable without
`https://`).

1. **Concurrency quota.** Check it:
   `aws lambda get-account-settings --region us-east-2 --profile dev --query AccountLimit.ConcurrentExecutions`.
   New accounts often have 10, and AWS keeps 10 unreserved, so no function can reserve any. If it is
   10, request 1000 (Service Quotas → AWS Lambda → Concurrent executions, us-east-2; a lower value is
   refused, and a Support case for a service limit increase works too). Until it is granted, deploy the API with
   `API_RESERVED_CONCURRENCY=0` (step 8): it then shares the account's 10 executions with the site,
   so a flood of API requests can throttle the site's server. Don't redeploy the site from `main` until
   then: it reserves 10, and that deploy fails at a quota of 10. When the quota is raised, see
   "After the quota increase" below.
2. **Secret scanning** (SR-12, T029). GitHub → Settings → Advanced Security (Code security on older
   screens): turn on Secret Protection, then push protection. GitHub then refuses a push that holds a
   known key format and alerts on any already in the history. Nothing in the repository runs it.
3. **Site bootstrap limits.** This creates the site boundary and the guardrail.
   ```powershell
   npx cdk bootstrap --template bootstrap/site.json --profile dev aws://<account>/us-east-2
   ```
   Then run the site's Deploy once; it must still succeed. The site code puts the boundary on every
   role only once `feat/api-placeholder-server` is in `main`: until then, a site deploy that adds or
   changes an IAM role is refused (code and content deploys are not affected). Then redeploy the
   site's GitHub role stack once, with your own credentials, so its role gets the boundary too
   (with the same `-c existingOidcProviderArn=…` if you used it the first time):
   ```powershell
   npx cdk deploy --app "npx tsx bin/github-deploy.ts" --profile dev
   ```
4. **API bootstrap.** A second toolkit stack; the default one is left alone. Leave out
   `--bootstrap-customer-key`: the execution role reads the asset bucket with the AWS-managed key.
   ```powershell
   npx cdk bootstrap --template bootstrap/api.json --qualifier papi --toolkit-stack-name CDKToolkitApi --profile dev aws://<account>/us-east-2
   ```
5. **API deploy role.** It uses the GitHub OIDC provider `GithubDeployStack` made ([deploy.md](deploy.md)).
   Copy the `ApiDeployRoleArn` output.
   ```powershell
   npx cdk deploy --app "npx tsx bin/github-api-deploy.ts" --profile dev
   ```
6. **Origin secret** (research R14). Made and stored in one step, so the value is never shown; the
   command prints only the parameter's version. Works in Windows PowerShell 5.1 and PowerShell 7:
   ```powershell
   $bytes = [byte[]]::new(48); [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
   aws ssm put-parameter --name /portfolio/api-origin-secret --type String --value ([Convert]::ToBase64String($bytes)) --profile dev --region us-east-2
   Remove-Variable bytes
   ```
7. **Cognito** (research R6). The user pool is a stack of its own, deployed only with your own
   credentials. The prefix makes the sign-in domain `<prefix>.auth.us-east-2.amazoncognito.com`: it
   must be unique in the region and may not contain `aws`, `amazon` or `cognito`.
   ```powershell
   npx cdk deploy --app "npx tsx bin/auth.ts" -c siteUrl=https://<site> -c cognitoDomainPrefix=<prefix> --profile dev
   ```
   Copy its outputs: `UserPoolId`, `CognitoDomain`, `CognitoIssuer`, `CognitoClientId` and
   `CognitoRedirectUri`. Then create the admin user, who gets a temporary password by email (valid
   for 3 days), and put it in the `admin` group:
   ```powershell
   aws cognito-idp admin-create-user --user-pool-id <UserPoolId> --username <email> --user-attributes Name=email,Value=<email> Name=email_verified,Value=true --desired-delivery-mediums EMAIL --profile dev --region us-east-2
   aws cognito-idp admin-add-user-to-group --user-pool-id <UserPoolId> --username <email> --group-name admin --profile dev --region us-east-2
   ```
8. **GitHub** (Settings → Environments, and Secrets and variables → Actions); the table below lists
   every name:
   - environment `AWS deploy API`: deployment branches `main` and `feat/api-placeholder-server`,
     yourself as required reviewer (give `feat/api-placeholder-server` the same branch protection
     as `main`: anything merged there can be deployed), secret `AWS_API_DEPLOY_ROLE_ARN` (step 5),
     variables `AWS_REGION=us-east-2` and the four Cognito outputs of step 7: `COGNITO_DOMAIN`,
     `COGNITO_ISSUER`, `COGNITO_CLIENT_ID` and `COGNITO_REDIRECT_URI`;
   - repository variables `API_ORIGIN_SECRET_VERSION` (step 6's version) and
     `API_RESERVED_CONCURRENCY`: 0 while the account's quota is 10 (step 1), else 5. `SITE_URL` is
     already set for the site.
   - environment `AWS migrate API`: deployment branches `main` and `feat/api-placeholder-server`,
     yourself as required reviewer. Its secret and variables come in step 10.
9. **Deploy.** Actions → Deploy API → Run workflow on `feat/api-placeholder-server` (or `main`), or
   `gh workflow run deploy-api.yml --ref feat/api-placeholder-server`. Copy the `ApiOriginDomain`,
   `ClusterArn`, `ClusterEndpoint` and `ServerRoleArn` outputs (the job's log, or the stack's Outputs
   tab in CloudFormation). The deploy job refuses a partial set of `COGNITO_*` variables; with none it
   deploys with a warning and sign-in fails closed. The migrate job then stops at its check ("Not
   set"): that is expected on the first run. Until the migrations have run (step 10), the API
   answers sign-ins with the failure page: it has no tables yet.
10. **Migration role.** Add the role with the `ClusterArn` output of step 9, and copy the
    `ApiMigrateRoleArn` output.
    ```powershell
    npx cdk deploy --app "npx tsx bin/github-api-deploy.ts" --profile dev -c apiClusterArn=<ClusterArn>
    ```
    In the `AWS migrate API` environment add the secret `AWS_API_MIGRATE_ROLE_ARN` and the variables
    `AWS_REGION=us-east-2`, `DSQL_ENDPOINT` (the `ClusterEndpoint` output) and `API_ROLE_ARN` (the
    `ServerRoleArn` output). Then re-run the failed migrate job (Re-run failed jobs).
11. **Route the site.** Set the repository variable `API_ORIGIN_DOMAIN` (the `ApiOriginDomain`
    output) and run the site's Deploy. This also forwards CloudFront's viewer headers to the API
    (sign-in location, FR-056).
12. **Origin check** (T024), from the repository root. Every row must be `ok`; it prints only
    status codes.
    ```powershell
    npm run check:api-origin -- --site https://<site> --origin https://<ApiOriginDomain>
    ```
13. **First sign-in.** Open `https://<site>/admin`: sign in with the temporary password, set your
    own, and scan the QR code with an authenticator app (MFA is required).
14. **Security check** (T065), from the repository root. It asks for the `__Host-session` and
    `__Host-csrf` cookie values at hidden prompts (browser developer tools → Application →
    Cookies), sends them only to the site, never prints them, and signs that session out at the
    end. It waits one minute before its last rows. Until the security headers (#54) and the echo route
    (#56) are in the deployed branch, their rows fail: the header rows of `/`, `/admin`,
    `/admin/signed-out` and the API, the admin nonce row, and the four echo writes.
    ```powershell
    npm run check:security -- --site https://<site> --origin https://<ApiOriginDomain>
    ```
15. **Negative checks**, once, below. Record the results of steps 12, 14 and 15 in the pull request.

| Name | Where | Example |
|---|---|---|
| `AWS_API_DEPLOY_ROLE_ARN` | secret, environment `AWS deploy API` | `arn:aws:iam::<account>:role/github-deploy-api/GithubApiDeployStack-ApiDeployRole…` |
| `AWS_REGION` | variable, environment `AWS deploy API` | `us-east-2` |
| `COGNITO_DOMAIN` | variable, environment `AWS deploy API` | `https://<prefix>.auth.us-east-2.amazoncognito.com` |
| `COGNITO_ISSUER` | variable, environment `AWS deploy API` | `https://cognito-idp.us-east-2.amazonaws.com/<UserPoolId>` |
| `COGNITO_CLIENT_ID` | variable, environment `AWS deploy API` | the `CognitoClientId` output |
| `COGNITO_REDIRECT_URI` | variable, environment `AWS deploy API` | `https://<site>/api/auth/callback` |
| `API_ORIGIN_SECRET_VERSION` | repository variable | `1` |
| `API_ORIGIN_SECRET_PREVIOUS_VERSION` | repository variable, only during a rotation | `1` |
| `API_RESERVED_CONCURRENCY` | repository variable | `5` (`0` while the quota is 10) |
| `AWS_API_MIGRATE_ROLE_ARN` | secret, environment `AWS migrate API` | `arn:aws:iam::<account>:role/github-deploy-api/GithubApiDeployStack-ApiMigrateRole…` |
| `AWS_REGION` | variable, environment `AWS migrate API` | `us-east-2` |
| `DSQL_ENDPOINT` | variable, environment `AWS migrate API` | `<cluster id>.dsql.us-east-2.on.aws` |
| `API_ROLE_ARN` | variable, environment `AWS migrate API` | `arn:aws:iam::<account>:role/portfolio-api/portfolio-api-server` |
| `API_ORIGIN_DOMAIN` | repository variable (the site's deploy) | `<id>.lambda-url.us-east-2.on.aws` |

Each job checks its values in this table against their format before it does anything: the deploy job
before the deploy, the migrate job before the migrations (the examples show the formats): no spaces or quotes around it, the Cognito URLs without a trailing `/`,
the client ID in lowercase. A wrong value stops the job with an error naming the setting and the rule,
never the value. The rules match the ones the API applies when it starts (a test keeps them in step).

The Cognito values are public identifiers, not secrets: the sign-in page shows them in its address.

No AWS access key is ever created for GitHub: both deploys sign in through OIDC with one-hour
sessions. The origin secret's value never leaves SSM and CloudFormation.

### Negative checks

Add two profiles to `~/.aws/config` that act as each bootstrap's deploy role:

```ini
[profile site-deploy-check]
source_profile = dev
role_arn = arn:aws:iam::<account>:role/cdk-hnb659fds-deploy-role-<account>-us-east-2
region = us-east-2

[profile api-deploy-check]
source_profile = dev
role_arn = arn:aws:iam::<account>:role/cdk-papi-deploy-role-<account>-us-east-2
region = us-east-2
```

Each command below asks to turn termination protection off, which changes nothing on a stack that
has it off already. Every one must fail with `AccessDenied`, except the last, which must succeed:

```powershell
foreach ($stack in 'ApiStack', 'CDKToolkitApi', 'GithubDeployStack', 'GithubApiDeployStack', 'PortfolioAuthStack') {
  aws cloudformation update-termination-protection --no-enable-termination-protection --stack-name $stack --profile site-deploy-check
}
aws cloudformation update-termination-protection --no-enable-termination-protection --stack-name PortfolioStack --profile api-deploy-check
# Control: the API's own role on its own stack succeeds.
aws cloudformation update-termination-protection --no-enable-termination-protection --stack-name ApiStack --profile api-deploy-check
```

Then remove the two profiles.

## After the quota increase

Once `get-account-settings` (setup step 1) shows more than 10, give each function its own reservation,
which also caps it:

1. Set the repository variable `API_RESERVED_CONCURRENCY` to 5 and run Deploy API.
2. Make sure `infra/cdk.json` on `main` sets no `reservedConcurrency`, so the site's stack reserves its
   default of 10 (a site deploy with that reservation fails while the quota is 10), and run the site's
   Deploy.

AWS keeps 10 executions unreserved, so the quota must be at least 25 for both.

## Rotating the origin secret

Four steps, with no refused request (research R14):

1. Store a new value as in setup step 6, with `--overwrite` added to `aws ssm put-parameter`.
   It prints the new version, n+1.
2. Set `API_ORIGIN_SECRET_VERSION=n+1` and `API_ORIGIN_SECRET_PREVIOUS_VERSION=n`, and run Deploy API.
   The API accepts both values.
3. Once that deploy has succeeded, run the site's Deploy. CloudFront now sends n+1. Until then, run
   no site deploy: both read the same variable.
4. Clear `API_ORIGIN_SECRET_PREVIOUS_VERSION` and run Deploy API again.

## Rollback

Revert the change on the branch and run Deploy API again. With the workflow broken, deploy from
your machine with the same inputs:

```powershell
npm run package:api-lambda
cd infra
npx cdk deploy ApiStack --app "npx tsx bin/api.ts" --profile dev -c siteUrl=https://<site> -c originSecretVersion=<n> -c apiReservedConcurrency=<n> -c cognitoDomain=<COGNITO_DOMAIN> -c cognitoIssuer=<COGNITO_ISSUER> -c cognitoClientId=<COGNITO_CLIENT_ID> -c cognitoRedirectUri=<COGNITO_REDIRECT_URI>
```

Leave out the four `cognito…` values only to deploy with sign-in failing closed.

## The database

- **Who migrates:** only the migrate job above, after your approval, as the migration role: it may
  only `dsql:DbConnectAdmin` on this cluster. The API's own role may only `dsql:DbConnect` and logs
  in as the database role `api`, which can't change the schema, update or delete audit entries.
- **A new migration:** add a step at the end of `apps/api/src/platform/db/migrations/steps.ts`, one
  statement, safe to run twice, and never edit or reorder an applied one. Run Deploy API.
- **Retention:** ended sessions and audit entries are deleted 30 days after they end (FR-056), by
  the API itself at most once an hour.
- **Backups** (FR-057): DSQL keeps the data across three Availability Zones; point-in-time recovery
  is off (stage 2 holds only sessions and their audit log). The cluster has deletion protection and
  is retained if `ApiStack` is deleted. To delete it: turn deletion protection off in the console,
  then delete the cluster.

To take the API off the site without deleting it, clear `API_ORIGIN_DOMAIN` and run the site's
Deploy: `/api/*` then goes back to the Next.js server.
