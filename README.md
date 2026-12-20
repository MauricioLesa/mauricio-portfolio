# Mauricio Leaño Salles: portfolio

Personal portfolio of a full-stack and applied AI engineer, with a built-in AI assistant that answers
questions about his work. Live at <https://d2ilsitjtrqb2g.cloudfront.net>.

## What's on the site

- **Portfolio:** Home, About, Projects with case studies, and a CV page.
- **CV download:** "Download CV" issues a short-lived link to a PDF kept in a private S3 bucket,
  rate-limited per visitor.
- **AI assistant** (`/assistant`): answers questions about the projects, skills and experience
  using read-only tools over the site's content. It streams its answers and shows how it answered.
  - Guardrails: it refuses off-topic requests, is told not to reveal its instructions (a canary
    check blocks any answer that leaks them), is told to share only the public email (the content it
    reads holds no other contact data), and says so when something isn't in the CV.
  - Limits: per-visitor rate limits, plus daily and monthly spend caps.
- **Engineering pages:** Guardrails (the refusal categories, with real eval prompts as examples),
  Architecture (a diagram of what runs in AWS, and the practices used), and Evals (the recorded
  eval runs: pass rate per category, cost and latency).

## Stack

- Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS.
- Content in MDX files under `apps/web/content/`, validated with zod at load time and by `npm run content:check`.
- Assistant: the Anthropic API behind a `ChatModel` interface, with a fake model for development and tests.
- AWS, defined with CDK in `infra/`: CloudFront in front of S3 (static files) and a Lambda function
  running the Next.js server (Lambda Web Adapter), DynamoDB for counters, SSM Parameter
  Store for the API key and the visitor-hash secret, and an AWS Budget for cost alerts.
- Tests: Vitest (unit and infra assertions) and Playwright (end-to-end and axe accessibility scans).
- CI: GitHub Actions runs lint, type checks, the content check, unit tests and e2e on every pull request.

See the Architecture page on the site for the diagram.

## Run it locally

Requirements: Node.js 22 and npm.

```bash
npm ci
cp apps/web/.env.example apps/web/.env.local   # optional; the defaults run everything in fake mode
npm run dev                   # http://localhost:3000
```

By default `AWS_MODE` and `CHAT_PROVIDER` are `fake`: the assistant uses a scripted fake model,
counters live in memory, and `/cv.pdf` is whatever `npm run cv:pdf` last rendered. No AWS account or API key is needed.
Real keys never go in the repo; `apps/web/.env.example` lists the settings with placeholder values only.
A `.env.local` kept at the repository root from before the move to `apps/web/` is no longer read: move it to
`apps/web/.env.local`.
The site is the npm workspace `apps/web`; the scripts below run from the repository root and pass
through to it (or run `npm run <script>` inside `apps/web`).

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm run typecheck` | Route types, then `tsc` for the app and `infra/` |
| `npm run lint` | ESLint, including import-boundary rules, for the site and `infra/` |
| `npm test` | Infra tests, then the site's unit tests (Vitest); `npm test -- <file>` filters the site's tests, `npm run test:infra -- <file>` the infra ones |
| `npm run test:e2e` | End-to-end and accessibility tests (Playwright, fake mode) |
| `npm run content:check` | Validates everything in `apps/web/content/` (`-- --strict` also rejects `TODO(owner)` markers) |
| `npm run eval` | Runs the assistant's eval set against the real model (costs money; capped by `EVAL_MAX_COST_USD`). `npm run eval -- --record` appends the run's numbers to `apps/web/evals/results/runs.json` |
| `npm run package:lambda` | Packages the built server for the Lambda function |

## Eval results

The Evals page on the deployed site shows the runs recorded in `apps/web/evals/results/runs.json` (fake mode
never shows them). To add a run before a deploy:

1. Run the evals locally against the real model, with the settings at the top of `apps/web/evals/run.ts`:
   `npm run eval -- --record`. It runs the whole eval set (`--only` is refused), stops at
   `EVAL_MAX_COST_USD`, and appends one entry to `apps/web/evals/results/runs.json` only if every case ran
   without a provider error. It refuses the fake model, and checks the results file and git before
   the first paid call. A run below the thresholds is still recorded (and still exits non-zero).
2. Review the diff of `apps/web/evals/results/runs.json`. Each case keeps only its id, category, pass/fail,
   cost and latency, never the assistant's answer or the grader's reasons.
3. Commit the file and deploy. `gitSha` in the entry is the commit the run was made from.

## The CV PDF

"Download CV" links to `/cv.pdf`, which `npm run cv:pdf` renders from `apps/web/content/cv.mdx` into
`apps/web/public/cv.pdf` (gitignored; needs `npx playwright install chromium` once). Run it before
`npm run dev` and the e2e tests. A manual deploy runs `npm run cv:pdf`, `npm run build`,
`npm run package:lambda`, then `npx cdk deploy` in `infra/`; the Deploy workflow does the same.
Details in `docs/deploy.md` ("The CV PDF").

## Deploy

Merging to `main` deploys nothing. The owner deploys either from GitHub (Actions → Deploy, `main`
only, see [`docs/deploy.md`](docs/deploy.md)) or by hand with the AWS CDK from `infra/` (`cdk diff`,
then `cdk deploy`), after `npm run cv:pdf`, `npm run build` and `npm run package:lambda`.
[`specs/001-portfolio-site/checklists/deploy-handoff-mvp.md`](specs/001-portfolio-site/checklists/deploy-handoff-mvp.md)
covers the CDK bootstrap, the budget email and the build, diff and deploy commands. Since that
checklist was written, a deploy also needs:

- two SSM SecureString parameters, created by hand: `/portfolio/anthropic-api-key` and
  `/portfolio/visitor-hash-secret`;
- the assistant settings in the deploying shell: `CHAT_PROVIDER`, `CHAT_MODEL_ID`, `CHAT_EFFORT`,
  `SPEND_CAP_DAILY_USD` and `SPEND_CAP_MONTHLY_USD` (`infra/bin/portfolio.ts` stops without them).

The cost table in [`specs/001-portfolio-site/plan.md`](specs/001-portfolio-site/plan.md) was estimated for Bedrock pricing; the shipped assistant uses the Anthropic API with spend caps.

## Repository layout

```text
apps/web/         The site (npm workspace), with its own configs:
  content/        Site content (MDX): pages, projects, CV
  src/app/        Routes (pages, API routes, robots, sitemap)
  src/components/ UI components
  src/server/     Server-only code: content loader, assistant, limits, config, logging
  src/shared/     Code shared by server and browser (schemas, patterns, formatting)
  evals/          Eval cases, grader, runner and recorded results
  scripts/        Content check, CV PDF and Lambda packaging scripts
  tests/          Unit and end-to-end tests
apps/api/         The private API (npm workspace, NestJS): its own configs, tests and Lambda packaging
tools/            Lambda packaging helpers shared by the site and the API
infra/            AWS CDK app and its tests (its own npm project)
specs/            Spec Kit specs: spec, plan, tasks and epics for each feature
.claude/agents/   Definitions of the AI agents that build and review the work
```

## How the work is organised

Features are written as specs first (`specs/<feature>/`: spec, plan and tasks, using Spec Kit), then
built epic by epic on their own branches. A team of AI agents (`.claude/agents/`) implements the
tasks, reviews every change (a blocking code review and an advisory clean-code review), and opens
one pull request per epic. Only the owner merges to `main` and deploys.
