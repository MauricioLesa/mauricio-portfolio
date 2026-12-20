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

From `infra/`, signed in with `aws sso login --profile dev`. `<account>` is your AWS account ID.

1. **Concurrency quota.** Service Quotas → AWS Lambda → Concurrent executions (us-east-2): request
   an increase, for example to 100. The API reserves its own executions (FR-067), and AWS keeps 10
   unreserved, so the first API deploy waits for this.
2. **Site bootstrap limits.** This creates the site boundary and the guardrail.
   ```sh
   npx cdk bootstrap --template bootstrap/site.json --profile dev aws://<account>/us-east-2
   ```
   Then run the site's Deploy once; it must still succeed. The site code puts the boundary on every
   role only once `feat/api-placeholder-server` is in `main`: until then, a site deploy that adds or
   changes an IAM role is refused (code and content deploys are not affected). Then redeploy the
   site's GitHub role stack once, with your own credentials, so its role gets the boundary too:
   `npx cdk deploy --app "npx tsx bin/github-deploy.ts" --profile dev` (with the same
   `-c existingOidcProviderArn=…` if you used it the first time).
3. **API bootstrap.** A second toolkit stack; the default one is left alone. Leave out
   `--bootstrap-customer-key`: the execution role reads the asset bucket with the AWS-managed key.
   ```sh
   npx cdk bootstrap --template bootstrap/api.json --qualifier papi --toolkit-stack-name CDKToolkitApi \
     --profile dev aws://<account>/us-east-2
   ```
4. **API deploy role.** It uses the GitHub OIDC provider `GithubDeployStack` made ([deploy.md](deploy.md)).
   Copy the `ApiDeployRoleArn` output.
   ```sh
   npx cdk deploy --app "npx tsx bin/github-api-deploy.ts" --profile dev
   ```
5. **Origin secret** (research R14). Made and stored in one step, so the value is never shown; the
   command prints only the parameter's version.
   ```sh
   aws ssm put-parameter --name /portfolio/api-origin-secret --type String \
     --value "$(openssl rand -base64 48 | tr -d '\n')" --profile dev --region us-east-2
   ```
6. **GitHub** (Settings → Environments, and Secrets and variables → Actions):
   - environment `AWS deploy API`: deployment branches `main` and `feat/api-placeholder-server`,
     yourself as required reviewer (give `feat/api-placeholder-server` the same branch protection
     as `main`: anything merged there can be deployed), secret `AWS_API_DEPLOY_ROLE_ARN` (step 4), variable
     `AWS_REGION=us-east-2`;
   - repository variables `API_ORIGIN_SECRET_VERSION` (step 5's version) and
     `API_RESERVED_CONCURRENCY` (for example 5). `SITE_URL` is already set for the site.
7. **Deploy.** Actions → Deploy API → Run workflow, or `gh workflow run deploy-api.yml --ref main`.
   Copy the `ApiOriginDomain` output.
   The migrate job then stops at its check ("Not set"): that is expected on the first run. Until the
   migrations have run (step 8), the API answers sign-ins with the failure page: it has no tables yet.
8. **Migration role.** Create the GitHub environment `AWS migrate API` first (deployment branches
   `main` and `feat/api-placeholder-server`, yourself as required reviewer), then add the role with
   the `ClusterArn` output of step 7. Copy the `ApiMigrateRoleArn` output.
   ```sh
   npx cdk deploy --app "npx tsx bin/github-api-deploy.ts" --profile dev -c apiClusterArn=<ClusterArn>
   ```
   In the `AWS migrate API` environment add the secret `AWS_API_MIGRATE_ROLE_ARN` and the variables
   `AWS_REGION=us-east-2`, `DSQL_ENDPOINT` (the `ClusterEndpoint` output) and `API_ROLE_ARN` (the
   `ServerRoleArn` output). Then re-run the failed migrate job (Re-run failed jobs).
9. **Route the site.** Set the repository variable `API_ORIGIN_DOMAIN` and run the site's Deploy.
   This also forwards CloudFront's viewer headers to the API (sign-in location, FR-056).
10. **Negative checks**, once, below. Record the results in the pull request.

| Name | Where | Example |
|---|---|---|
| `AWS_API_DEPLOY_ROLE_ARN` | secret, environment `AWS deploy API` | `arn:aws:iam::<account>:role/github-deploy-api/GithubApiDeployStack-ApiDeployRole…` |
| `AWS_REGION` | variable, environment `AWS deploy API` | `us-east-2` |
| `API_ORIGIN_SECRET_VERSION` | repository variable | `1` |
| `API_ORIGIN_SECRET_PREVIOUS_VERSION` | repository variable, only during a rotation | `1` |
| `API_RESERVED_CONCURRENCY` | repository variable | `5` |
| `AWS_API_MIGRATE_ROLE_ARN` | secret, environment `AWS migrate API` | `arn:aws:iam::<account>:role/github-deploy-api/GithubApiDeployStack-ApiMigrateRole…` |
| `AWS_REGION` | variable, environment `AWS migrate API` | `us-east-2` |
| `DSQL_ENDPOINT` | variable, environment `AWS migrate API` | `<cluster id>.dsql.us-east-2.on.aws` |
| `API_ROLE_ARN` | variable, environment `AWS migrate API` | `arn:aws:iam::<account>:role/portfolio-api/portfolio-api-server` |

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

```sh
for stack in ApiStack CDKToolkitApi GithubDeployStack GithubApiDeployStack PortfolioAuthStack; do
  aws cloudformation update-termination-protection --no-enable-termination-protection \
    --stack-name "$stack" --profile site-deploy-check
done
aws cloudformation update-termination-protection --no-enable-termination-protection \
  --stack-name PortfolioStack --profile api-deploy-check
# Control: the API's own role on its own stack succeeds.
aws cloudformation update-termination-protection --no-enable-termination-protection \
  --stack-name ApiStack --profile api-deploy-check
```

Then remove the two profiles.

## Rotating the origin secret

Four steps, with no refused request (research R14):

1. `aws ssm put-parameter --name /portfolio/api-origin-secret --type String --overwrite --value "$(openssl rand -base64 48 | tr -d '\n')" --profile dev --region us-east-2`
   prints the new version, n+1.
2. Set `API_ORIGIN_SECRET_VERSION=n+1` and `API_ORIGIN_SECRET_PREVIOUS_VERSION=n`, and run Deploy API.
   The API accepts both values.
3. Once that deploy has succeeded, run the site's Deploy. CloudFront now sends n+1. Until then, run
   no site deploy: both read the same variable.
4. Clear `API_ORIGIN_SECRET_PREVIOUS_VERSION` and run Deploy API again.

## Rollback

Revert the change on the branch and run Deploy API again. With the workflow broken, deploy from
your machine with the same inputs:

```sh
npm run package:api-lambda
cd infra && npx cdk deploy ApiStack --app "npx tsx bin/api.ts" --profile dev \
  -c siteUrl=https://<site> -c originSecretVersion=<n> -c apiReservedConcurrency=<n>
```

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
