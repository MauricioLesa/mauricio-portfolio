# Deploying from GitHub Actions

The `Deploy` workflow (`.github/workflows/deploy.yml`) deploys `main` to AWS. It does what a manual
deploy does, from a clean machine, and only when you start it:

1. **Only main deploys.** A run on any other branch or tag stops at once with an error.
2. **CI first.** It runs the whole CI workflow (`ci.yml`: lint, types, content check, unit, infra
   and e2e tests) on that commit. Nothing deploys if CI fails.
3. **Build.** A job without AWS access runs `npm ci`, renders the CV PDF with `npm run cv:pdf`,
   then runs `npm run build` and `npm run package:lambda`.
4. **Approval.** The deploy job runs in the GitHub `AWS deploy` environment. If you add yourself as
   a required reviewer, the run waits for you to click "Approve and deploy".
5. **Deploy.** It checks that every secret and variable below is set (it names the missing ones,
   never values), takes the build output, signs in to AWS through OIDC and runs
   `cdk deploy PortfolioStack`.

Only one deploy runs at a time (concurrency group `deploy-production`); a running deploy is never
cancelled. Manual deploys from your machine (`npx cdk deploy --profile dev …`) keep working as before.

Cost: $0. The OIDC provider and the IAM role are free, and Actions minutes are free for public
repositories.

## One-time setup

### 1. Deploy the role stack (you, once)

`infra/lib/github-deploy-stack.ts` creates the GitHub OIDC provider and the role the workflow
assumes. The role is trusted only by jobs of `MauricioLesa/mauricio-portfolio` running in the
`AWS deploy` environment, keeps sessions to 1 hour, and may do one thing: assume the four CDK
bootstrap roles of `us-east-2` (`cdk-hnb659fds-{deploy,file-publishing,image-publishing,lookup}-role-<account>-us-east-2`).
It is its own CDK app, so `cdk deploy` of the portfolio never touches it.

From `infra/`:

```sh
aws sso login --profile dev
# Does the account already have GitHub's OIDC provider? (one per account)
aws iam list-open-id-connect-providers --profile dev

# If not:
npx cdk diff   --app "npx tsx bin/github-deploy.ts" --profile dev
npx cdk deploy --app "npx tsx bin/github-deploy.ts" --profile dev

# If it does, reuse it instead of creating a second one (which fails):
npx cdk deploy --app "npx tsx bin/github-deploy.ts" --profile dev \
  -c existingOidcProviderArn=arn:aws:iam::<account-id>:oidc-provider/token.actions.githubusercontent.com
```

Once the site bootstrap limits are in place ([deploy-api.md](deploy-api.md), step 2), CloudFormation
may no longer change the OIDC provider this stack holds: to replace it or delete the stack, run the
default bootstrap template again first.

Copy the `DeployRoleArn` output; it is the `AWS_DEPLOY_ROLE_ARN` secret below. `us-east-2` must
already be bootstrapped (it is if you have deployed the portfolio before).

**Already deployed it before 2026-12-08?** That version trusted an environment named `production`.
Redeploy it once so it trusts `AWS deploy` (the role ARN stays the same):
`npx cdk deploy --app "npx tsx bin/github-deploy.ts" --profile dev` (add the same
`-c existingOidcProviderArn=…` if you used it the first time).

What a deploy can change is what CloudFormation can change through the bootstrap's execution role,
the same as your manual deploys. By default `cdk bootstrap` gives that role `AdministratorAccess`;
you can narrow it with `cdk bootstrap --cloudformation-execution-policies <policy ARN>`.

### 2. The `AWS deploy` environment

GitHub → the repository → **Settings → Environments**. The environment is named `AWS deploy`
(exactly, with the space and capitals): the role's trust policy and `deploy.yml` both name it, from
`DEPLOY_ENVIRONMENT` in `infra/lib/github-deploy-stack.ts`, and an infra test keeps the two equal.
To rename it, change that constant and `deploy.yml` together, then redeploy the role stack. On that
environment:

- **Deployment branches and tags** (required): choose "Selected branches and tags" and add `main`.
  The role trusts any job that runs in the `AWS deploy` environment; it cannot see the branch or the
  workflow file. Without this rule, anyone with write access could push a branch whose own workflow
  names `environment: "AWS deploy"` and get AWS access, skipping `deploy.yml`'s main-only checks.
  With it, GitHub refuses the environment (and so the token) to anything but `main`.
- **Required reviewers** (recommended): add yourself. Every run then waits for your approval before
  the deploy job starts, and the deploy uses `--require-approval never`, so this is where you review.
  Leave "Prevent self-review" off, since you are the only reviewer.

Optional hardening: GitHub can put the branch and workflow file into the token's subject (a custom
OIDC subject template for the repository). The role's `sub` condition would then have to change to
match; it is not needed while the branch rule above is in place.

### 3. Add the secrets and variables

Add the secrets and six of the variables to the **`AWS deploy` environment**, so only the deploy job
can read them: **Settings → Environments → AWS deploy → Environment secrets / Environment variables**.
They are also listed under **Settings → Secrets and variables → Actions**, with the environment shown.

`SITE_URL` is the exception: add it as a **repository variable** (**Settings → Secrets and variables →
Actions → Variables → New repository variable**). The build job needs it and, on purpose, does not run
in the environment (see "Why two jobs" below). It is the public site address, not a secret. Do not
also create an environment variable with the same name: the deploy job would use that one, and the
build and the deploy could disagree.

Secrets (2, environment `AWS deploy`):

| Name | Example | What it is |
| --- | --- | --- |
| `AWS_DEPLOY_ROLE_ARN` | `arn:aws:iam::123456789012:role/GithubDeployStack-DeployRole…` | The `DeployRoleArn` output of step 1 |
| `BUDGET_ALERT_EMAIL` | `you@example.com` | Recipient of the AWS Budget alerts (FR-033); kept out of the public repo |

Variables (`SITE_URL` and the two optional API ones in the repository, the other six in environment `AWS deploy`):

| Name | Example | What it is |
| --- | --- | --- |
| `SITE_URL` (repository) | `https://d1234abcd.cloudfront.net` | The `SiteUrl` output of PortfolioStack (or your domain); used for the build, the CV PDF and `-c siteUrl` |
| `GOOGLE_SITE_VERIFICATION` (repository, optional) | `abc123…` | Google Search Console's meta-tag code, if you verify that way; without it a deploy drops the tag |
| `AWS_REGION` | `us-east-2` | Must be `us-east-2` (the stack and the role are fixed to it) |
| `CHAT_PROVIDER` | `anthropic` | `anthropic` or `fake` |
| `CHAT_MODEL_ID` | `claude-haiku-5-5` | Model for the assistant |
| `CHAT_EFFORT` | `low` | `low`, `medium` or `high` |
| `SPEND_CAP_DAILY_USD` | `0.25` | Daily assistant spending cap (FR-021) |
| `SPEND_CAP_MONTHLY_USD` | `5` | Monthly assistant spending cap (FR-021) |
| `API_ORIGIN_DOMAIN` (repository, optional) | `abc123.lambda-url.us-east-2.on.aws` | ApiStack's `ApiOriginDomain` output; with it the site routes `/api/v1`, `/api/auth`, `/api/mcp` and `/api/health` to the API ([deploy-api.md](deploy-api.md)) |
| `API_ORIGIN_SECRET_VERSION` (repository, optional) | `1` | The version of the SSM parameter `/portfolio/api-origin-secret` that CloudFront sends to the API; set it together with `API_ORIGIN_DOMAIN` |

Do not also set `SITE_URL` as an environment variable.

Use the same values as your manual deploys. With the GitHub CLI instead of the web page:

```sh
gh secret set AWS_DEPLOY_ROLE_ARN --env "AWS deploy"     # prompts for the value
gh secret set BUDGET_ALERT_EMAIL  --env "AWS deploy"
gh variable set AWS_REGION --env "AWS deploy" --body us-east-2
gh variable set SITE_URL --body https://<id>.cloudfront.net   # repository variable: no --env
# … and CHAT_PROVIDER, CHAT_MODEL_ID, CHAT_EFFORT, SPEND_CAP_DAILY_USD, SPEND_CAP_MONTHLY_USD
```

### What never goes to GitHub

The site's runtime secrets stay in SSM Parameter Store, created by hand with the AWS CLI as before,
and the Lambda function reads them at runtime:

- `/portfolio/anthropic-api-key` (the Anthropic API key)
- `/portfolio/visitor-hash-secret` (the HMAC key for visitor hashes)

No AWS access keys are stored anywhere: the workflow gets 1-hour credentials through OIDC.

### Why two jobs

`npm ci`, `next build` and Playwright run a lot of third-party code. In a job with `id-token: write`
every step can request the OIDC token the role trusts, not only the AWS step. So the **build** job
(app dependencies, `cv:pdf`, build, `package:lambda`) has no environment and no `id-token`
permission, and hands its output to the **deploy** job as a one-day artifact (`lambda.zip`, which
holds `apps/web/public/cv.pdf`, and `apps/web/.next/static`). The deploy job installs only `infra/`'s dependencies
(CDK, tsx), with `--ignore-scripts`, downloads that artifact and runs `cdk deploy`. The lockfiles are the guard for the few packages that remain.

## Running a deploy

- Web: **Actions → Deploy → Run workflow**, keep "Use workflow from" on `main`, click **Run workflow**.
- CLI: `gh workflow run deploy.yml --ref main`, then `gh run watch`.

If the environment has a required reviewer, open the run and click **Review deployments → Approve
and deploy** once CI is green.

## The CV PDF

"Download CV" links to `/cv.pdf` (saved as `Mauricio-Leano-CV.pdf`). It is public and generated:
`npm run cv:pdf` renders `apps/web/content/cv.mdx` to `apps/web/public/cv.pdf` (one A4 page, real text, footer
"CV version <pdfVersion>"). The file is a build output, gitignored, so it is never committed.
To change the CV, edit `apps/web/content/cv.mdx` (and bump `pdfVersion`), merge, and deploy.

- **CI** renders it on every pull request before the e2e tests, so a CV that no longer fits one page
  fails in its pull request, not at deploy. The script only replaces the target once the new PDF
  passes that check.
- **The Deploy workflow** renders it from the deployed commit before `next build`, so
  `package:lambda` puts it in the Lambda zip. `package:lambda` fails if it is missing, so a deploy
  never ships without the CV.
- **Locally** it needs Chromium once (`npx playwright install chromium`). Run `npm run cv:pdf`
  before `npm run dev` or the e2e tests (Playwright refuses to start without it).
- **A manual deploy** from your machine runs, in this order:
  `npm run cv:pdf`, `npm run build`, `npm run package:lambda`, then `npx cdk deploy` from `infra/`.
  `cv:pdf` does not read `apps/web/.env.local`: export `NEXT_PUBLIC_SITE_URL` in the shell first, or the PDF
  has no site link. Without `apps/web/public/cv.pdf`, `package:lambda` fails; skipping `package:lambda`
  deploys the previous zip, old PDF included.

**The old private CV bucket** (until 2026-12-11 the PDF lived in a private bucket behind short-lived
links). It had `RemovalPolicy.RETAIN`, so the first deploy without it leaves it in your account;
the same deploy removes the function's `CV_BUCKET_NAME` / `CV_OBJECT_KEY` variables and its
`s3:GetObject` grant. Delete the bucket by hand when you like (S3 console, `us-east-2`, name
starting with `portfoliostack-cvbucket`): **Empty** it first, then **Delete**. Old copies of the
PDF may also sit in the CDK assets bucket (`cdk-hnb659fds-assets-<account>-us-east-2`) and in a
local `infra/cdk.out/`. You can also delete a local `private/` folder; nothing reads it now.

## CloudFront cache

Nothing to do by hand. The stack invalidates `/*` once per new build (the `InvalidateDistribution`
custom resource), after the new function code and static files are in place. A CI build always counts
as a new build, so every CI deploy invalidates. `/cv.pdf` is served by the function from `public/`,
which is inside the Lambda zip, so a new PDF makes a new build and that deploy's invalidation clears
the old one. CloudFront keeps it for a day like a page; browsers revalidate it on every download
(`max-age=0, must-revalidate`), so nobody keeps an old CV.

## Rollback

The workflow deploys only `main`, so a rollback goes through `main`:

1. On GitHub, open the merged pull request that broke the site and click **Revert**. Merge the revert
   pull request (CI runs on it as usual).
2. Run **Deploy** again. It deploys the reverted `main`.

Faster, without a revert: open an earlier successful Deploy run and click **Re-run all jobs**. A re-run
uses that run's commit, so it redeploys the older version (CI runs again on it first). The next normal
run deploys the current `main` again, so revert on `main` too if the bad change must stay out.
GitHub only allows re-running runs from the last 30 days.

If you need the old version live before CI finishes, deploy it from your machine:
`git checkout <good commit>`, then the manual steps in
`specs/001-portfolio-site/checklists/deploy-handoff-mvp.md` (section 5) with `--profile dev`.
DynamoDB data and the S3 buckets are kept across deploys either way.

## Turning deploys off

- **Pause**: Actions → Deploy → `…` → **Disable workflow** (re-enable the same way).
- **Block in the environment**: Settings → Environments → AWS deploy → Deployment branches and
  tags → remove `main` (no branch can deploy), or keep a required reviewer and reject runs.
- **Remove AWS access entirely**: from `infra/`,
  `npx cdk destroy --app "npx tsx bin/github-deploy.ts" --profile dev`. If you imported an existing
  OIDC provider, destroy leaves that provider in place.

## Deploying automatically on every merge (later, if you want it)

Today the workflow runs only when you start it. To deploy on every push to `main`, add a `push`
trigger next to `workflow_dispatch` in `.github/workflows/deploy.yml`:

```yaml
on:
  workflow_dispatch:
  push:
    branches: [main]
```

Everything else stays: main only, CI first, the `AWS deploy` environment (keep a required reviewer
if you still want to approve each deploy), one deploy at a time.

## Troubleshooting

- **`cv:pdf` says the PDF has 2 pages**: `apps/web/content/cv.mdx` no longer fits one page; shorten it.
- **`package-lambda: missing public/cv.pdf`**: run `npm run cv:pdf` before packaging (in the
  workflow, the `Render the CV PDF` step failed or did not run).
- **"Not set for the AWS deploy environment: …"** or **"Set the SITE_URL repository variable"**: add
  the named secrets or variables (step 3), each where the table says.
- **"Not authorized to perform sts:AssumeRoleWithWebIdentity"**: the environment is not named exactly
  `AWS deploy`, the role stack in AWS still has an older subject (redeploy it, step 1), or the
  `AWS_DEPLOY_ROLE_ARN` secret holds another role. The subject the role expects is
  `repo:MauricioLesa@176785820/mauricio-portfolio@1451953721:environment:AWS deploy`: GitHub uses the
  owner and repository IDs for this repository (`sub_claim_prefix` in
  `gh api repos/MauricioLesa/mauricio-portfolio/actions/oidc/customization/sub`).
