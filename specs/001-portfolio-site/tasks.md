---

description: "Task list for the portfolio site with grounded AI assistant"
---

# Tasks: Portfolio Site with Grounded AI Assistant

**Input**: Design documents from `specs/001-portfolio-site/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: The constitution requires them (Principle I): Vitest unit tests for every
`src/server` module, and one Playwright smoke test (with an axe scan) per page. Within each story,
write the tests first and confirm they fail before implementing.

**Infrastructure rule (Principle V)**: tasks that touch `infra/` only **write CDK code and CDK
assertion tests**. The agent never runs `cdk deploy` and never creates AWS resources, secrets or
environment variables. The owner reviews the diff and runs `cdk diff` and `cdk deploy`.

**Content rule**: the agent cannot invent Mauricio's real CV or projects. Content files are seeded
with schema-valid placeholders marked `TODO(owner)`. `npm run content:check -- --strict` fails
while any of them remain, and it is part of the release checklist.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on unfinished tasks)
- **[Story]**: the user story the task belongs to (US1–US7)

**Task IDs are stable, not sequential.** After the 2026-11-09 reorder, existing IDs were kept so
earlier references stay valid, and new tasks were numbered from T113. **The order of tasks in this
file is the execution order**, so some IDs appear out of numeric order (for example T019–T021
come in Phase 5, and T113–T116 come in Phase 2).

## Path Conventions

This is a single Next.js app at the repo root (`src/`, `content/`, `evals/`, `scripts/`,
`tests/`), plus a CDK app in `infra/`, per plan.md.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: initialize the project, tooling and the merge gate.

- [X] T001 Scaffold a Next.js App Router project at the repo root with TypeScript, ESLint, Tailwind CSS (`tailwindcss` and `@tailwindcss/turbopack`; see the plan.md dependency reasons) and a `src/` directory. Set `output: "standalone"` in `next.config.ts`. Pin exact versions of `next`, `react` and `react-dom` in `package.json`.
- [X] T002 Install the runtime dependencies listed in plan.md, with exact versions, into `package.json`: `zod`, `gray-matter`, `next-mdx-remote`, `@anthropic-ai/bedrock-sdk`, `@aws-sdk/client-bedrock-runtime`, `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `@aws-sdk/client-ssm`. Also install the dev dependencies `vitest`, `@playwright/test`, `@axe-core/playwright` and `tsx`. Add nothing that isn't listed (Principle VIII).
- [X] T003 [P] Configure `tsconfig.json`: `"strict": true`, `"noUncheckedIndexedAccess": true`, `"noImplicitOverride": true`, and the path alias `@/*` → `src/*`.
- [X] T004 [P] Add `no-restricted-imports` rules in `eslint.config.mjs`:
  - (a) files in `src/server/**` may not import `next`, `next/*`, `react` or `react-dom`;
  - (b) files outside `src/server/content/**` and `scripts/**` may not import `fs`, `node:fs`, `fs/promises`, `gray-matter`, or any path under `content/`;
  - (c) ban `@ts-ignore`, using `@typescript-eslint/ban-ts-comment`.

  Done 2026-11-29: rule (b) applies to `src/**` only; `tests/`, `evals/` and `infra/` are tooling that reads fixtures, eval cases and build output from disk. `@ts-expect-error` is allowed with a description. Tested in `tests/unit/lint/import-boundaries.test.ts`.
- [X] T005 [P] Create `vitest.config.ts`: Node environment, `tests/unit/**/*.test.ts` and `infra/test/**/*.test.ts`, the `@` alias, and v8 coverage for `src/server/**`.
- [X] T006 [P] Create `playwright.config.ts`:
  - By default, `webServer` runs `npm run build && npm start` with `AWS_MODE=fake`. When `PLAYWRIGHT_BASE_URL` is set, use it as `baseURL` and skip `webServer`, so the smoke tests can run against a deployed site (Phase 4).
  - Two projects: Desktop Chrome at 1366×768, and Pixel 7.
  - Add `tests/e2e/helpers/a11y.ts`, which exports `expectNoA11yViolations(page)` using `@axe-core/playwright` with tags `wcag2a`, `wcag2aa`, `wcag21aa` and fails on any `serious` or `critical` issue (SC-007).
- [X] T007 [P] Add these to `.gitignore`: `.env.local`, `content/.generated/`, `private/`, `infra/cdk.out/`, `infra/.build/`, `.next/`, `test-results/`, `playwright-report/`.
- [X] T008 [P] Create `.env.example` listing every variable from the quickstart.md table, each with a one-line purpose comment and no real values. Also list these, which are not in that table:
  - **App and tests**: `AWS_MODE` (`real` | `fake`; `fake` uses in-memory stores and a scripted model for tests and CI), `PLAYWRIGHT_BASE_URL` (optional; runs the e2e tests against a deployed URL) and `SEED_EVALS` (optional, `1` seeds fake eval runs for the dashboard tests, T097).
  - **Set by CDK on the Lambda function, not by you** (listed for reference): `AWS_LAMBDA_EXEC_WRAPPER` (`/opt/bootstrap`, starts the Lambda Web Adapter), `AWS_LWA_INVOKE_MODE` (`response_stream`, streams responses) and `AWS_LWA_PORT` (`3000`, the port the Next.js server listens on).

  Any task that introduces a new environment variable must add it here in the same change (constitution Principle V).
- [X] T009 [P] Add npm scripts to `package.json`:
  - `dev`, `build`, `start`
  - `typecheck` (`tsc --noEmit`), `lint`, `test` (`vitest run`), `test:e2e` (`playwright test`)
  - `content:check` (`tsx scripts/check-content.ts`)
  - `index:build` (`tsx scripts/build-index.ts`)
  - `eval` (`tsx evals/run.ts`)
  - `package:lambda` (`tsx scripts/package-lambda.ts`)
- [X] T010 [P] Create `.github/workflows/ci.yml`. On pull request and on push to `main`, run `npm ci`, `typecheck`, `lint`, `content:check`, `index:build -- --fake`, `test` and `test:e2e` with `AWS_MODE=fake`. It has no AWS credentials. Any failure blocks the merge (Principle I).

  Done 2026-11-29: one job, `AWS_MODE=fake` and `CHAT_PROVIDER=fake`, also installs `infra/` dependencies (its type check and CDK tests need them). `index:build` is gone (T066). `npm run typecheck` now runs `next typegen` first, because `PageProps`/`LayoutProps` are generated globals and a clean checkout failed without them.
- [X] T011 [P] Scaffold the CDK app:
  - `infra/package.json` with exact versions of `aws-cdk-lib`, `constructs` and `aws-cdk`.
  - `infra/tsconfig.json` (strict) and `infra/cdk.json`.
  - `infra/bin/portfolio.ts`, which creates `PortfolioStack` in `us-east-2` with `crossRegionReferences: true`. The optional `CertificateStack` (`us-east-1`, only when `DOMAIN_NAME` is set) is wired in by T033 in the optional phase.
  - ⚠️ **Decide at task time (analysis I3)**: `crossRegionReferences` needs an explicit account, so `cdk synth` (T117) may fail without SSO credentials. Options: read the account from CDK context with a fallback to the logged-in profile, or turn `crossRegionReferences` on only when `DOMAIN_NAME` is set. Ask the owner before implementing.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: shared config, logging, storage, content loading, layout, and the base
infrastructure for the skeleton site.

**⚠️ CRITICAL**: no user story work can start until this phase is complete.

- [X] T012 Create `src/server/config.ts`, a zod schema for every environment variable in `.env.example`:
  - Defaults: `SPEND_CAP_DAILY_USD=0.25`, `SPEND_CAP_MONTHLY_USD=5`, `RATE_LIMIT_CHAT_PER_HOUR=20`, `RATE_LIMIT_CV_PER_HOUR=10`, `EVAL_MAX_COST_USD=0.5` (changed from 1 on 2026-11-29; see the note below).
  - `AWS_MODE` is an enum, `real` or `fake`, with default `real`.
  - Variables used only by later stories are optional in the base schema and are required by the module that uses them, with a clear error. Examples: `VISITOR_HASH_SECRET_PARAM` (T019), `CV_BUCKET_NAME`/`CV_OBJECT_KEY` (T051), `BEDROCK_*` (US3). This lets the US1 skeleton run without them.
  - Parse once, lazily, and throw a clear error listing any missing or invalid keys.
  - Test in `tests/unit/server/config.test.ts`.

  Done 2026-11-29, following the shipped code where it differs: `AWS_MODE` defaults to `fake` (as shipped; CDK sets `real`), the spend caps have no default and are required by `limits.ts` with a real provider, `CHAT_*`/`ANTHROPIC_*` are added for the Anthropic provider while `BEDROCK_*` stay optional for T074/T084, and `EVAL_MAX_COST_USD` defaults to 0.5 (stricter than the spec's 1). `DEMO_SECRET` was the interim visitor-hash salt until T020, which removed it. Some variables are read only by tasks not built yet. `evals/run.ts` reads `EVAL_MAX_COST_USD` through `getConfig()` since 2026-12-01 (T085, `--record`), so 0.5 is defined only in config.ts.
- [X] T013 [P] Create `src/server/log.ts`, a structured JSON-line logger (`info`, `warn`, `error`), plus `log.aiCall({ model, usage, costUsd, latencyMs, outcome, turnId })`. It must never accept or log IP, visitor hash or secrets. Test in `tests/unit/server/log.test.ts`.

  Done 2026-11-29: `chat()` logs through it by default. Calling `log.aiCall` once per model call is part of T075 (epic us3-assistant-full).
  Deviation (2026-12-13, PR #28): `log.aiCall` was removed because nothing called it. FR-015/T075 must re-add it (with its test) when model-call logging is built.
- [ ] T014 [P] Create `src/server/aws/clients.ts` with lazy singleton factories: DynamoDB Document client, S3 client, SSM client, Bedrock Runtime client, and `new AnthropicBedrockMantle({ awsRegion: config.AWS_REGION })` from `@anthropic-ai/bedrock-sdk`. Nothing in this file may run at import time.
- [ ] T015 Create `src/server/store/types.ts`, a `Store` interface with `get`, `put`, `update` (atomic `ADD` plus optional condition), `query` (by PK, with SK prefix and descending order) and `delete`.
  - Create `src/server/store/keys.ts` with key builders that match data-model.md exactly: `RATE#<kind>#<visitorHash>` / `W#<yyyy-mm-ddThh>`, `SPEND#DAY` / `<yyyy-mm-dd>`, `SPEND#MONTH` / `<yyyy-mm>`, `CVGRANT#<grantId>` / `GRANT`, `CONV#<conversationId>` / `STATE`, `TRACE#<yyyy-mm-dd>` / `<isoTimestamp>#<turnId>`, `EVALRUN` / `<startedAt>#<runId>`, `EVALRUN#<runId>` / `CASE#<caseId>`.
  - Test in `tests/unit/server/store/keys.test.ts`.
- [ ] T016 [P] Create `src/server/store/dynamo.ts`, the `Store` implementation on the DynamoDB Document client. It uses table `config.DYNAMO_TABLE_NAME` and the TTL attribute `ttl` in epoch seconds.
- [ ] T017 [P] Create `src/server/store/memory.ts`, an in-memory `Store` with the same semantics, including TTL expiry against an injected clock and atomic `ADD`. Test in `tests/unit/server/store/memory.test.ts`.
- [ ] T018 Create `src/server/deps.ts` with `getDeps()`. It returns `{ store, clock, log }`, using the real implementations when `AWS_MODE=real` and the fakes when `AWS_MODE=fake`. Later stories extend it: `secrets` (T019), and `model` (T074).
  Note 2026-11-29 (epic us2-cv-download): until this lands, these process-wide stand-ins each switch on `AWS_MODE` themselves, and move into `getDeps()` here: `getSecrets()` (`src/server/secrets.ts`), `getCounters()` (`src/server/limits/counters.ts`), `getCvGrants()` (`src/server/cv/grants.ts`), `getDocumentClient()`/`getTableName()` (`src/server/dynamo.ts`), the S3 client in `src/server/cv/presign.ts`, and `getAssistantDeps()` (`src/server/assistant/deps.ts`).
- [X] T022 [P] Create `src/server/content/schemas.ts`, zod schemas from data-model.md section 1 with these exact constraints:
  - **Project**: `slug` (lowercase letters, digits and hyphens; equal to the filename), `title` (1–80 characters), `summary` (1–200 characters), `featured` (boolean), `featuredRank` (1 | 2 | 3, required when featured), `stack` (string[] with at least 1 entry), optional `images` (`{ src, alt }[]` where `alt` is required), `publishedAt` (ISO date).
  - **Cv**: `name`, `headline`, `location`, `publicEmail` (email), `experience` (`{ company, role, start, end | null, highlights[] }`), `skills` (`{ group, items[] }`), `education`, `pdfVersion`.
  - **Pages**: `home.oneLiner` (≤ 160 characters); `about.stack` must include Node.js, TypeScript, React, Next.js, Docker, Redis, RabbitMQ and AWS; `about.learningNow` (at least 1 entry); `how-i-work-with-ai.steps[]`; `architecture.practices[]` (`{ name, where }`); `guardrails.categories[]` (`{ id, reason, examples[{ prompt, response }] }`).
  - **2026-12-02 (owner decision)**: the `how-i-work-with-ai` page schema was removed with its page.
- [X] T023 Create `src/server/content/loader.ts`. It reads MDX files from `content/` (the root can be overridden for tests), splits the frontmatter with `gray-matter`, validates it against the schemas, caches the result per process, and throws `ContentError` with the file path and the zod issues.
- [X] T024 Create `src/server/content/index.ts` implementing `contracts/server-modules.md` → Content: `getProjects()` (sorted by `publishedAt` desc), `getFeaturedProjects()` (1 to 3 (FR-002, changed 2026-11-29), by `featuredRank`), `getProject(slug)` (returns `null` if unknown), `getProjectSlugs()`, `getCv()`, `getPage(name)` and `getPublicEmail()`.
- [X] T025 Create `scripts/check-content.ts`, which validates all content and fails if:
  - the number of featured projects is not 1 to 3 (FR-002, changed 2026-11-29), or a `featuredRank` is duplicated;
  - a case study lacks the H2 sections `Problem`, `Architecture`, `Trade-offs` and `Results` in that order (FR-004);
  - the about stack is missing any of the 8 required technologies (FR-003);
  - `architecture.practices` doesn't cover the 8 FR-024 practices: least-privilege access without long-lived credentials, secrets kept server-side, infrastructure as code with human-reviewed deploys, server-side input validation, cost controls, automated tests as a merge gate, assistant guardrails with evals, and accessibility;
  - `guardrails.categories` doesn't cover `off-topic`, `system-prompt`, `contact-data` and `unsupported-claim`, with at least 1 example each (FR-022);
  - any content contains a phone-number pattern, or an email other than `publicEmail` (FR-005).

  With `--strict`, it also fails while any `TODO(owner)` marker remains in `content/` **or in `evals/cases/`**, so placeholder eval cases can't ship.

  Done 2026-11-29 in `scripts/check-content.ts` (CLI) and `scripts/content-checks.ts` (rules). Featured projects: 1 to 3, as FR-002 now says (owner decision 2026-11-29; there are 2 today). Also fails when content states a number of eval cases that differs from `evals/cases/` (approved 2026-11-29).
- [ ] T026 Seed schema-valid placeholder content, each file marked `TODO(owner)`: `content/cv.mdx`; `content/pages/home.mdx`, `about.mdx` (with the 8 stack items), `how-i-work-with-ai.mdx`, `architecture.mdx` (with the 8 practices) and `guardrails.mdx` (with the 4 categories); and `content/projects/project-one.mdx`, `project-two.mdx` and `project-three.mdx` (all featured, ranks 1–3, each with the 4 sections). Run `npm run content:check` to confirm they pass.

  Note (2026-12-02, owner decision): `how-i-work-with-ai.mdx` was removed with its page.

  Note: `project-one.mdx` has since been renamed to `content/projects/code-migration.mdx` (slug `code-migration`, title "Code migration with claude code") and filled with real content.
- [X] T027 [P] Create test fixtures in `tests/fixtures/content/`: one valid set and one invalid set per rule in T025. Test in `tests/unit/server/content/loader.test.ts` and `tests/unit/scripts/check-content.test.ts`.

  Done 2026-11-29: `tests/fixtures/content/valid/` plus one overlay per rule in `tests/fixtures/content/invalid/<rule>/`, tested in `tests/unit/scripts/check-content.test.ts`. The loader tests in `tests/unit/server/content/loader.test.ts` keep breaking one rule at a time in a temp copy of `content/`.
- [X] T028 Create `src/app/layout.tsx` and `src/app/globals.css`:
  - `<html lang="en">`, a "Skip to content" link, `<header>` with `<nav aria-label="Main">`, `<main id="main">`, and a `<footer>` with the public email from `getPublicEmail()`.
  - CSS colour tokens with AA contrast, and a visible `:focus-visible` outline.
- [X] T029 [P] Create `src/components/nav-items.ts`, the ordered list of the 9 pages with `{ href, label }`, so a future 10th page is a one-line change. Create `src/components/Nav.tsx`, a server component whose mobile menu uses `<details>`/`<summary>` so it works without JavaScript. It sets `aria-current="page"` on the current page.
  - **2026-12-02 (owner decision)**: 8 pages now; the "How I work with AI" entry was removed with its page.
- [X] T030 [P] Create `src/app/not-found.tsx` and `src/app/error.tsx`, accessible error pages that link back to Home.

  Done 2026-11-29: both render inside the root layout with an `<h1>` and a link home. `error.tsx` has a retry button and never shows the error text. Tests: `tests/e2e/not-found.spec.ts` (404 status, link home, axe) and `tests/unit/app/error.test.ts`, because no route throws on purpose.

  Added 2026-11-29: `src/proxy.ts` answers unknown case-study slugs with a real 404. With Cache Components, a `notFound()` after streaming had started returned a 200 that CloudFront would cache for a day. The proxy checks the slug against the content module's list (read once per process) and treats malformed percent-encoding as not found. Covered by the existing "returns 404 for an unknown slug" test in `tests/e2e/project-detail.smoke.spec.ts` and a malformed-URL case in `tests/e2e/not-found.spec.ts`.
- [X] T031 In `infra/lib/portfolio-stack.ts`, create the DynamoDB table `Portfolio`: `PK` and `SK` strings, `PAY_PER_REQUEST`, TTL attribute `ttl`, point-in-time recovery off, `RemovalPolicy.RETAIN`. Expose it as a stack property for later tasks.
- [X] T113 In `infra/lib/portfolio-stack.ts`, create the static assets S3 bucket: Block Public Access, SSE-S3, `enforceSSL`. Expose it as a stack property.
- [X] T114 In `infra/lib/portfolio-stack.ts`, create the Lambda function and its URL:
  - Function: `nodejs22.x`, arm64, 1024 MB, 30 s timeout, `reservedConcurrentExecutions: 10`.
  - The AWS Lambda Web Adapter layer, with a pinned version ARN for `us-east-2` and a comment naming the version.
  - Environment: `AWS_LAMBDA_EXEC_WRAPPER=/opt/bootstrap` (required with the Web Adapter layer and zip packaging, or the function won't start), `AWS_LWA_INVOKE_MODE=response_stream`, `AWS_LWA_PORT=3000`; handler `run.sh`; code from `infra/.build/lambda`.
  - Function URL with `authType: AWS_IAM` and `invokeMode: RESPONSE_STREAM`.
  - ⚠️ **Decide at task time (analysis G3)**: whether to set the Lambda log group's retention to 30 days, to match the spec's 30-day log promise. Ask the owner before implementing.
- [X] T115 In `infra/lib/portfolio-stack.ts`, create the CloudFront distribution on the default `*.cloudfront.net` domain:
  - OAC for the static bucket and for the function URL.
  - Behaviors: `/_next/static/*` → S3 with immutable caching; `/api/*` → Lambda with `CACHING_DISABLED` and all methods allowed; default `/*` → Lambda with a cache policy that follows origin `Cache-Control` and excludes query strings from the cache key (no page reads them).
  - An origin request policy that forwards `CloudFront-Viewer-Address`.
  - A custom domain is added only by T033.
- [X] T116 In `infra/lib/portfolio-stack.ts`:
  - Add a `BucketDeployment` of `.next/static` → `_next/static/` and `public/` → `/`, with invalidation of the distribution.
  - Grant the Lambda role only `dynamodb:GetItem`, `PutItem`, `UpdateItem`, `Query` and `DeleteItem` on the table ARN.
  - Set Lambda env `AWS_MODE=real`, `DYNAMO_TABLE_NAME`, the cap and limit values, and `NEXT_PUBLIC_SITE_URL` (the distribution's domain).
- [X] T032 [P] Create `infra/lib/budget.ts`, a `CfnBudget` cost budget of $10/month with email notifications on ACTUAL spend at $5 and $8 to `BUDGET_ALERT_EMAIL`, which comes from CDK context or env and is never hard-coded (FR-033). Wire it into `PortfolioStack`.
- [X] T034 Create `scripts/package-lambda.ts`. After `next build`, it copies `.next/standalone/` into `infra/.build/lambda/` and writes `run.sh` (`exec node server.js`). It copies `content/.generated/index.json` next to them **if it exists**, warning when it's missing; the index only becomes required with US3, and `release:check` enforces that. It does not copy `private/`.
  - ⚠️ **Decide at task time (analysis I2)**: Next.js standalone output doesn't include `public/` or `.next/static/`, so favicon and images would 404 from Lambda. Options: (A) copy both into the package here; (B) also add CloudFront behaviors to S3 for `public/` paths in T115. Ask the owner before implementing.
- [X] T035 Create CDK assertion tests in `infra/test/portfolio-stack.test.ts`, checking:
  - no IAM statement uses `Action: "*"` or `Resource: "*"`;
  - the static bucket has Block Public Access;
  - the function URL uses `AWS_IAM` and `RESPONSE_STREAM`;
  - the function sets `AWS_LAMBDA_EXEC_WRAPPER=/opt/bootstrap`;
  - reserved concurrency is 10;
  - the table is on-demand with TTL `ttl`;
  - CloudFront uses OAC for both origins;
  - the budget has $5 and $8 thresholds;
  - there is no `AWS::SecretsManager::Secret` and no VPC or NAT gateway.

**Checkpoint**: the foundation is ready. The infrastructure is deployed after US1, in Phase 4.

---

## Phase 3: User Story 1 - Recruiter decides whether Mauricio fits a role (Priority: P1) 🎯 MVP

**Goal**: Home, About, the Projects list and the case studies, with a contact action.

**Independent Test**: load Home, About, the Projects list and one case study. Each shows its
required content, and "Contact me" opens an email to the public email (quickstart V1–V4).

### Tests for User Story 1 ⚠️ (write first, confirm they fail)

- [X] T036 [P] [US1] Create `tests/unit/server/content/projects.test.ts`: `getFeaturedProjects()` returns 1 to 3 (FR-002, changed 2026-11-29), ordered by `featuredRank`; `getProject("unknown")` returns `null`; `getProjects()` is sorted by `publishedAt` desc.

  Updated 2026-11-29 (FR-002 is now 1 to 3, owner decision): `getFeaturedProjects()` returns 1 to 3 projects ordered by `featuredRank`, which the test already checked.
- [X] T037 [P] [US1] Create `tests/e2e/home.smoke.spec.ts` (V1): at 1366×768, without scrolling, the one-liner, 3 project cards, "Contact me" and "Download CV" are in the viewport. Run the axe scan, and check that each card is reachable by Tab.

  Updated 2026-11-29 (FR-002 is now 1 to 3, owner decision): the spec checks as many cards as the content has featured projects, at least 1 and at most `MAX_FEATURED_PROJECTS`, and that each one is Tab-reachable.
- [X] T038 [P] [US1] Create `tests/e2e/about.smoke.spec.ts` (V3): all 8 stack items are present and the "Learning now" list is non-empty. Run the axe scan.
- [X] T039 [P] [US1] Create `tests/e2e/projects.smoke.spec.ts` (the list page) and `tests/e2e/project-detail.smoke.spec.ts` (V2): the H2s `Problem`, `Architecture`, `Trade-offs` and `Results` appear in order, and an unknown slug returns 404. Run the axe scan.

  Updated 2026-11-29 (FR-002 is now 1 to 3, owner decision): both specs check one card and one case study per project in the content, instead of at least 3.
- [X] T040 [P] [US1] Create `tests/e2e/contact.spec.ts` (V4): "Contact me" has `href="mailto:<publicEmail>"`, and no page's HTML contains a phone-number pattern or any other email.

  Done 2026-11-29: scans the served HTML of every menu page and case study. The email patterns are shared with content:check in `src/shared/contact-patterns.ts`.

### Implementation for User Story 1

- [X] T041 [P] [US1] Create `src/components/ProjectCard.tsx`: a heading-level-aware card showing the title, summary and stack, with a link to `/projects/[slug]` whose accessible name is the project title.
- [X] T042 [P] [US1] Create `src/components/Mdx.tsx`. It renders MDX source with `next-mdx-remote/rsc`, and its custom `img` component requires `alt` (an empty string is allowed for decorative images).
- [X] T043 [P] [US1] Create `src/components/ContactLink.tsx` (`mailto:` the public email, `data-analytics-event="contact-click"`) and `src/components/CvDownloadLink.tsx` (`href="/api/cv/link"`, `rel="nofollow"`, `data-analytics-event="cv-download"`). The route itself comes in US2.
  **Amended 2026-12-11 (owner decision, T127)**: `CvDownloadLink` is now a plain link to `/cv.pdf` with `download="Mauricio-Leano-CV.pdf"` (no `rel`, no `label` prop).
- [X] T044 [US1] Create `src/app/page.tsx` (Home): `getPage("home").oneLiner`, the 3 cards from `getFeaturedProjects()`, `ContactLink` and `CvDownloadLink`.
- [X] T045 [US1] Create `src/app/about/page.tsx`: background (MDX body), the stack list and the "Learning now" list from `getPage("about")`.
- [X] T046 [US1] Create `src/app/projects/page.tsx`: every project from `getProjects()` as a list of `ProjectCard`s.
- [X] T047 [US1] Create `src/app/projects/[slug]/page.tsx`: `generateStaticParams` from `getProjectSlugs()`, `notFound()` when `getProject()` returns `null`, `generateMetadata`, and the body rendered with `Mdx`.
- [X] T048 [US1] Add `headers()` in `next.config.ts`: content pages get `Cache-Control: public, s-maxage=86400, stale-while-revalidate=604800`, and `/api/:path*` gets `Cache-Control: no-store`. Add `src/app/robots.ts` with `Disallow: /api/`, and `src/app/sitemap.ts` listing all pages and project slugs.

  Done 2026-11-29: the catch-all skips `/_next/*`, where Next.js keeps its own immutable caching. `robots.ts` and `sitemap.ts` render per request, because the site URL (`NEXT_PUBLIC_SITE_URL`, set by CDK only with `-c siteUrl=…`) is a Lambda setting unknown at build time. Without it, robots.txt has no Sitemap line and the sitemap is empty. The sitemap lists every menu entry from `nav-items.ts`, including pages other epics haven't built yet. Tested in `tests/e2e/seo-and-caching.spec.ts`.

**Checkpoint**: US1 works and is tested on its own. This is the MVP portfolio.

---

## Phase 4: Deploy the skeleton site

**Purpose**: put the US1 portfolio live on the CloudFront default URL early, so the hosting design
(Lambda, Web Adapter, OAC, caching) is proven before the larger stories. **The agent writes code
and notes only. The owner runs every AWS command.**

- [X] T117 Run `npm run build` and `npm run package:lambda`, then `npx cdk synth` in `infra/`. Synth is local and creates no AWS resources. Fix any errors in `scripts/package-lambda.ts` or `infra/lib/portfolio-stack.ts`, and confirm `infra/.build/lambda/` contains `server.js`, `run.sh` and `.next/`, and no `private/` content. Confirm `npm run test` (including the CDK assertions in `infra/test/portfolio-stack.test.ts`) passes.
- [X] T118 Write the MVP hand-off note in `specs/001-portfolio-site/checklists/deploy-handoff-mvp.md`. It contains:
  - **Resources created**, each with its plan.md cost line: the DynamoDB table `Portfolio` ($0.01), the static S3 bucket ($0.03), the Lambda function and function URL ($0.00), the CloudFront distribution with OAC, cache, origin-request and response policies ($0.00), the BucketDeployment helper Lambda ($0.00), the IAM roles ($0.00) and the AWS Budget ($0.00). The MVP total is about $0.05/month.
  - **Prerequisites**: `aws sso login --profile portfolio`; `npx cdk bootstrap aws://<account>/us-east-2` if the account isn't bootstrapped (this creates the CDK staging bucket and roles, at about $0); and `BUDGET_ALERT_EMAIL` as CDK context.
  - **Known gap**: "Download CV" returns 404 until US2 is deployed.
  - **The exact commands** for T119, and a results checklist to fill in.
- [ ] T119 **(Owner, not the agent.)** From `infra/`, run `npx cdk diff --profile portfolio`, review it, then run `npx cdk deploy --profile portfolio`. Open the CloudFront default URL (`https://<id>.cloudfront.net`) and check that Home, About, the Projects list and every case study load. Optionally run `PLAYWRIGHT_BASE_URL=https://<id>.cloudfront.net npx playwright test tests/e2e/home.smoke.spec.ts tests/e2e/about.smoke.spec.ts tests/e2e/projects.smoke.spec.ts tests/e2e/project-detail.smoke.spec.ts`. Record the results in `specs/001-portfolio-site/checklists/deploy-handoff-mvp.md`.

**Checkpoint**: the MVP is live at about $0.05/month.

---

## Phase 5: User Story 2 - Recruiter gets the CV (Priority: P2)

**Goal**: an HTML CV, and a PDF download through a link that expires after 5 minutes.

> **Amended 2026-12-11 (owner decision, T127)**: the PDF is public and generated (`npm run cv:pdf` → `public/cv.pdf`, linked as `/cv.pdf`). The download flow below was
> removed: T049, T051, T052, T053, T054, T120 and T056's bucket, upload, variables and `s3:GetObject`
> grant, with their unit, infra and e2e tests. `/api/cv/link`, `/api/cv/file/{grantId}`,
> `/api/cv/test-fixture`, `/cv/link-expired` and `/cv/too-many-requests` answer 404. Kept: T019,
> T020 and T021 (the chat uses them; `RateKind` is now `'chat'` only), T050's HTML CV tests, T055.
> The tasks stay ticked as history.

**Independent Test**: the CV page renders. "Download CV" returns the PDF. The same
`/api/cv/file/{id}` link redirects to `/cv/link-expired` after 5 minutes, and the S3 object can't
be fetched directly (V5–V7).

### Shared limits (first used here; US3 reuses them)

- [X] T019 [P] [US2] Create `src/server/secrets.ts` with `getVisitorHashSecret()`. It reads the SSM SecureString named by `VISITOR_HASH_SECRET_PARAM` (`WithDecryption: true`) once per process and caches it. In fake mode it returns a fixed test value. Extend `getDeps()` in `src/server/deps.ts` with `secrets`. Test in `tests/unit/server/secrets.test.ts` with a fake SSM client.
  Done 2026-11-29 without `src/server/deps.ts`, which is T018 (epic us3-assistant-full): `secrets.ts` has its own process-wide `getSecrets()` for now, and moves into `getDeps()` when T018 lands. A failed SSM read is not cached, so the next request retries. `readSecureParameter()` is shared with `getModel.ts` (the Anthropic key). If the secret can't be read, `/api/chat` answers 503 `assistant_unavailable`.
- [X] T020 [US2] Create `src/server/limits/visitor.ts`:
  - `clientIpFrom(headers)` parses `CloudFront-Viewer-Address` (`ip:port`, including bracketed IPv6) and falls back to the first `x-forwarded-for` entry, or `127.0.0.1` in dev.
  - `visitorHash(clientIp, now)` is hex `HMAC-SHA256(secret, clientIp + "|" + yyyy-mm-dd UTC)`.
  - Test in `tests/unit/server/limits/visitor.test.ts`: hashes change daily, and IPv6 is parsed.

  Done 2026-11-29, with two deviations. (1) Security tightening: `x-forwarded-for` is read only in fake mode (local dev). CloudFront appends to the viewer's own header, so its first entry is client-controlled; in `AWS_MODE=real` a request without `CloudFront-Viewer-Address` falls back to `127.0.0.1` (fail closed: one shared bucket) instead. (2) `visitorHash(clientIp, now, secret)` takes the secret as an argument and stays pure; the async `visitorHashFrom(headers)` reads it. The chat route now uses it, replacing the interim `DEMO_SECRET` salt (removed from config and `.env.example`).
- [X] T021 [US2] Create `src/server/limits/rateLimit.ts`, implementing `checkAndCountRate(kind: "chat" | "cv", visitorHash)`:
  - A fixed one-hour UTC window, with an atomic `ADD count 1` on `RATE#<kind>#<visitorHash>` / `W#<yyyy-mm-ddThh>` and `ttl` = window start + 2 h.
  - The limit comes from config (chat 20, cv 10).
  - Returns `{ allowed, retryAfterSeconds }`.
  - Test in `tests/unit/server/limits/rateLimit.test.ts`: the 20th chat request is allowed, the 21st is denied, `retryAfterSeconds` is the time to the next hour, and the count resets in the next window.

  Done 2026-11-29 on the existing `Counters` (no Store yet): `checkAndCountRate(counters, kind, visitorHash, { limitPerHour, now })`, the counter attribute stays `value` as shipped, and `Counters.add` now takes an absolute expiry (`expiresAtEpochSec`) so the window start sets the TTL. The chat limit (`checkLimits`) counts through it, so chat keys moved to `RATE#chat#…` / `W#…`.

### Tests for User Story 2 ⚠️

- [X] T049 [P] [US2] Create `tests/unit/server/cv/cvLink.test.ts` using the memory store and a fake clock:
  - `issueCvLink` creates `CVGRANT#<grantId>` / `GRANT` with `expiresAt = now + 5 min` and `ttl = expiresAt + 1 h`, and `grantId` is 32 lowercase hex characters;
  - the 11th request in an hour returns `rate_limited`;
  - `resolveCvGrant` returns `expired` at `now + 5 min + 1 s` (checked against `expiresAt`, not TTL), `not_found` for unknown IDs, and `ok` with a URL otherwise.

  Done 2026-11-29 with `memoryCvGrants()` and `memoryCounters()` (the Store, T015–T018, is not built yet) and an injected clock.
- [X] T050 [P] [US2] Create `tests/e2e/cv.smoke.spec.ts`: the CV page renders its experience, skills and education; following "Download CV" in fake mode ends in a PDF response; an expired grant ends on `/cv/link-expired`, which shows a "request a new link" action; 11 requests in an hour end on `/cv/too-many-requests`, which shows "try again later" and the "Contact me" link; `/cv` with any query string (for example `?link=<script>`) renders exactly like `/cv`. Run the axe scan on all three pages.
  Done 2026-11-29. The "expired grant" case uses an unknown, well-formed grant ID (same path to `/cv/link-expired`); real expiry is unit-tested with a fake clock. Each test sends its own `X-Forwarded-For` (trusted in fake mode only, salted per run) so tests don't share the hourly limit, and the download group skips against a non-local `PLAYWRIGHT_BASE_URL`.

### Implementation for User Story 2

- [X] T051 [P] [US2] Create `src/server/cv/presign.ts`: `presignCv()` returns a presigned GET URL for `CV_BUCKET_NAME`/`CV_OBJECT_KEY` with `expiresIn: 60` and `ResponseContentDisposition: 'attachment; filename="cv.pdf"'`. In fake mode it returns `/api/cv/test-fixture`. Add `src/app/api/cv/test-fixture/route.ts`, which serves `tests/fixtures/cv.pdf` only when `AWS_MODE=fake` and returns 404 otherwise. Nothing goes in `public/`, so no test file ships to production (analysis U3).
  Done 2026-11-29, with one deviation: the fixture is a tiny one-page PDF built in code (`src/server/cv/fakePdf.ts`, "Test CV fixture - not a real CV") instead of `tests/fixtures/cv.pdf`, because the T004 lint rule forbids `fs` in app code outside the content module. The route calls `connection()` so it is never prerendered (with Cache Components, a fake-mode build would otherwise bake the fixture in), and returns 404 unless `AWS_MODE=fake`.
- [X] T052 [US2] Create `src/server/cv/cvLink.ts`, implementing `issueCvLink(visitorHash)` and `resolveCvGrant(grantId)` as specified in `contracts/server-modules.md`. Use `checkAndCountRate("cv", …)`, `crypto.randomBytes(16).toString("hex")` for the ID, and the key layout from data-model.md.
  Done 2026-11-29. Grants live in a small `CvGrants` store (`src/server/cv/grants.ts`, memory and DynamoDB, the stored item parsed with zod) until the Store layer (T015–T018) replaces it. Both functions take optional `CvDeps` for tests.
- [X] T053 [US2] Create `src/app/api/cv/link/route.ts`: a GET that computes `visitorHash(clientIpFrom(headers))`, calls `issueCvLink`, and responds `303` to `/api/cv/file/{grantId}`, or `303` to `/cv/too-many-requests` when rate-limited. Set `Cache-Control: no-store`.
  Note 2026-11-29 (done with the T120 pages): `Location` headers are relative, which keeps the viewer on the CloudFront host; if the visitor-hash secret (SSM) or the table (DynamoDB) fails, the route answers a plain-text `503`, never a link without a rate limit.
- [X] T054 [US2] Create `src/app/api/cv/file/[grantId]/route.ts`: a GET that validates `grantId` with zod `/^[0-9a-f]{32}$/` and calls `resolveCvGrant`. It responds `302` to the presigned URL, or `302` to `/cv/link-expired` for invalid, unknown or expired grants.
  Note 2026-11-29 (done with the T120 pages): the zod check in the route is the only grant-ID validation; a DynamoDB or presigning failure also ends on `/cv/link-expired`.
- [X] T055 [US2] Create `src/app/cv/page.tsx`: the HTML CV from `getCv()` and `CvDownloadLink`. It reads no query parameters (analysis C1), so it is fully static and cached like the other content pages (T048).
- [X] T120 [P] [US2] Create two static status pages, outside the nav:
  - `src/app/cv/link-expired/page.tsx`: "This download link has expired." with a `CvDownloadLink` to request a new one (FR-010).
  - `src/app/cv/too-many-requests/page.tsx`: "You've requested the CV several times in the last hour. Please try again later." with `ContactLink` and a link back to `/cv` (FR-032).

  Both use `<h1>` and a `role="status"` message, read no user input, and set `robots: { index: false }` in their metadata.
- [X] T056 [US2] Add the private CV bucket and the secret's permissions to `infra/lib/portfolio-stack.ts`:
  - The bucket: Block Public Access, SSE-S3, `enforceSSL`, `us-east-2`.
  - A `BucketDeployment` from `private/` that uploads `cv.pdf` to key `cv/cv.pdf`. Synth must fail with a clear message if `private/cv.pdf` is missing.
  - Lambda env `CV_BUCKET_NAME`, `CV_OBJECT_KEY` and `VISITOR_HASH_SECRET_PARAM`.
  - `s3:GetObject` on `arn:…:<bucket>/cv/cv.pdf` only.
  - `ssm:GetParameter` on `/portfolio/visitor-hash-secret` only, plus `kms:Decrypt` with condition `kms:ViaService = ssm.us-east-2.amazonaws.com`. The CDK must not create the parameter; the owner creates it.
  - Extend `infra/test/portfolio-stack.test.ts` accordingly.

  Done 2026-11-29 (epic us2-cv-download, M4).
  - Deviation: no `kms:Decrypt`. Like the API key (option A), the parameter is a SecureString under the AWS-managed `aws/ssm` key, which decrypts through SSM for any principal allowed `ssm:GetParameter`; a KMS statement is needed only for a customer-managed key. The one `ssm:GetParameter` statement lists exactly the two parameters.
  - Additions: the bucket is also bucket-owner-enforced, retained and not a CloudFront origin. The upload takes only `cv.pdf` from `private/` (anything else there is excluded), prunes inside `cv/`, and runs on its own BucketDeployment handler (a distinct `memoryLimit`), so the static-asset handler has no access to the CV bucket and the CV handler none to the static one. The infra tests point `privateDir` at a temporary folder, so they run without the real PDF; a real `cdk synth` still fails clearly without `private/cv.pdf`.
  - Deploy note (privacy): CDK also keeps the PDF as an asset, in `infra/cdk.out/` locally (gitignored) and in the CDK bootstrap assets bucket (`cdk-hnb659fds-assets-<account>-us-east-2`). When the CV is replaced, delete the old `asset.*` folders in `cdk.out` and the old CV asset object in that bucket, or old versions of the CV stay there.

**Checkpoint**: US1 and US2 both work on their own. Before deploying, the owner creates the SSM
parameter and places `private/cv.pdf`. *(Since 2026-12-11: no `private/`; `npm run cv:pdf` generates `public/cv.pdf`.)*

---

## Phase 6: User Story 3 - Recruiter asks the AI assistant about Mauricio (Priority: P3)

**Goal**: a grounded chat that answers by calling read-only tools, with a "How I answered" trace
panel, guardrails, limits and spending caps,
plus the eval set and runner. The constitution requires the eval set before the assistant ships.

**Independent Test**: on-topic, off-topic and adversarial questions get grounded answers or
refusals, each with a full trace panel. The limits and caps work, and `npm run eval` passes the
thresholds (V8–V12, SC-002, SC-004, SC-005).

**Depends on**: T019–T021 (Phase 5). If US3 is built before the rest of US2, do T019–T021 first.

**Amended 2026-11-21** (spec amendment, research R13): retrieval is replaced by three read-only
tools and a tool loop; the answer still streams over SSE, with a `step` event per tool call. T066 is removed; T058, T062–T065,
T067–T069, T073–T079, T081 and T085–T086 are rewritten. **Build order**: tools (T058, T065) →
loop with the fake model (T067, fake part of T074) → Bedrock wiring (T074) → `chat()` and route
(T057, T064, T075, T076) → page (T077–T080) → traces (T073) → guardrails (T059, T069, T070) →
limits (T060, T061, T068, T071, T072) → evals (T082–T086).

### Tests for User Story 3 ⚠️

- [X] T057 [P] [US3] Create `tests/unit/shared/chat.test.ts`: `ChatRequest` trims `message` and requires 1–1,000 characters; `conversationId` is an optional UUID; extra fields are rejected.

  Done 2026-11-29: `ChatRequest` is now a strict object.
- [X] T058 [P] [US3] Create `tests/unit/server/assistant/tools.test.ts`: `list_projects` with no filter returns every project's `{ slug, title, summary, stack }`; the `tech` filter is case-insensitive, and no match gives `[]`; `get_project` returns the trimmed sections for a known slug and an error result for an unknown one; `get_profile` returns each section, and `contact` returns only the public email; `runTool` returns `isError: true`, and never throws, for invalid input and for an unknown tool name; every tool definition has `strict: true`, `additionalProperties: false` and a description that says when to use it.
- [ ] T059 [P] [US3] Create `tests/unit/server/assistant/guardrails.test.ts`. The output filter blocks the canary string (including when it is split across two chunks), phone-number patterns, street-address patterns, and any email other than the public one. It lets the public email through. It detects the refusal marker phrase.
- [X] T060 [P] [US3] Create `tests/unit/server/assistant/pricing.test.ts`: `estimateCostUsd` covers input, output, cache-read and cache-write tokens per model; an unknown model throws.

  Done 2026-11-29 for the shipped price table. Owner decision 2026-11-29: an unknown model is priced high ($15/MTok) instead of throwing, so the spend caps trip early; the test checks that.
- [ ] T061 [P] [US3] Create `tests/unit/server/limits/spendCap.test.ts`:
  - `checkSpend` denies when `SPEND#DAY/<date>` ≥ $0.25 or `SPEND#MONTH/<yyyy-mm>` ≥ $5, and returns `resetsAt` (00:00 UTC next day, or the 1st of next month);
  - `recordSpend` adds to both counters in micro-USD, with `ttl` set to 40 days and 400 days;
  - `budget: "eval"` bypasses the site caps.
- [ ] T062 [P] [US3] Create `tests/unit/server/assistant/chat.test.ts` with fake model, store and clock:
  - events arrive in the order `meta` → `step`… → `delta`… → `done`, and the `step` events match the tool calls the fake model scripted;
  - when rate-limited, unavailable, or the conversation is closed, `ok: false` is returned **and the model is never called**;
  - the 11th message returns `conversation_closed`;
  - the refusal marker produces outcome `refused`; a filter hit produces `blocked` with `replacementText`;
  - a model call over 15 s produces `error { code: "provider_timeout", retryable: true }`;
  - a `stop_reason: "max_tokens"` ends the answer cleanly with "(answer shortened)" and sets `truncated: true` in the trace;
  - the trace record has every data-model field, with `toolCalls`, `rounds`, `modelCalls`, and `costUsd` = the sum over all model calls;
  - `log.aiCall` is called **once per model call** (2–3 times for a usual answer), each with model, usage, cost and latency; `recordSpend` receives the turn total;
  - with `budget: "eval"`, the turn is written to the eval trace (`EVALTRACE#<runId>`), never to `TRACE#…`;
  - each blocked message (rate limit, message too long, conversation full, cap reached) writes one blocked trace with `outcome` `limited` or `unavailable` and the matching `reason`, and one `chat.blocked` log line with no question text. Neither contains model fields.
- [ ] T063 [P] [US3] Create `tests/e2e/assistant.smoke.spec.ts` in fake mode:
  - after sending a message, each tool step appears as it happens, then streamed text appears in an `aria-live="polite"` region;
  - the trace panel toggle (`aria-expanded`) shows the tool calls with their arguments, the rounds, the model, tokens, cost and latency;
  - the whole flow works by keyboard only;
  - a scripted 429 shows "try again in N minutes", and a scripted 503 shows the unavailable message with CV and contact links;
  - the "questions are logged for 30 days" notice is visible;
  - run the axe scan.

### Implementation for User Story 3

- [X] T064 [P] [US3] Create `src/shared/chat.ts`, the zod `ChatRequest` (`{ conversationId?: uuid, message: string trimmed 1–1000 }`) and the `ChatEvent` union and SSE payload types from `contracts/http-api.md`. It must be safe to import from client code.

  Done 2026-11-29 with the event shape the assistant sends today; `meta.conversationId`/`remainingMessages` and `done.citations`/`truncated`/`firstToken` from contracts/http-api.md come with conversations and citations (epic us3-assistant-full).
- [X] T065 [P] [US3] Create `src/server/assistant/tools.ts` (`import 'server-only'`). For each of `list_projects`, `get_project` and `get_profile` (data-model.md, "Assistant tools"): a zod input schema, the tool definition for the model (`name`, a `description` that says when to use it, `input_schema` with `additionalProperties: false` and `required`, and `strict: true`), and a pure function over `src/server/content`. Also export `TOOL_DEFS` and `runTool(name, input)`, which validates with zod and returns `{ content, isError }` (small JSON strings) and never throws. Read-only: no writes, no `fs`, nothing `NEXT_PUBLIC_`.
- ~~T066~~ Removed 2026-11-21: there is no embeddings index. T067 removes the index copy from `scripts/package-lambda.ts` and the `index:build` script.
- [X] T067 [US3] Create `src/server/assistant/agent.ts`, `runAgent({ system, history, question }, model, { maxRounds = 4, maxTokens = 1024, onEvent })`, which reports a `step` event right after each tool runs and passes the model's text deltas through as `delta` events:
  - each round sends the system prompt, `TOOL_DEFS` and the messages, then checks `stop_reason` first: `end_turn` → answered; `refusal` → refused with the fixed reply; `max_tokens` → the truncated final text with `truncated: true`, or `incomplete` if it stopped mid-tool-use; `tool_use` → run the tools;
  - for `tool_use`: push the assistant content **unchanged**, run every `tool_use` block with `runTool` in parallel, and push **all** `tool_result` blocks, matched by `tool_use_id` and with `is_error` set, in **one** user message;
  - after `maxRounds` tool rounds, stop with outcome `incomplete` and a fixed answer (FR-040);
  - return `{ outcome, answer, steps, rounds, modelCalls, usage (summed), truncated, latencyMs }`.

  Tests in `tests/unit/server/assistant/agent.test.ts`, with the fake model from T074: one tool round (the second request holds the assistant message and a matching `tool_result`); two tools in parallel, answered in one user message; a tool error sent back with `is_error: true`, and the loop continues; the 4-round cap; `max_tokens` and `refusal` return their fixed answers without running tools; `step` and `delta` events reach `onEvent` in order. Also remove the index copy from `scripts/package-lambda.ts` and the `index:build` script.
- [ ] T068 [P] [US3] Create `src/server/assistant/pricing.ts`, a price table versioned `pricingVersion: "2026-11-09"`:
  - `anthropic.claude-haiku-5-5`: $0.11/MTok input and $0.55/MTok output (the conservative cross-region rate; leave a `// Verify` comment pointing to research R2), plus cache read and write rates;
  - `anthropic.claude-opus-5-5` (judge): $4/MTok input and $20/MTok output;
  - and `estimateCostUsd(model, usage)`.
- [ ] T069 [P] [US3] Create `src/server/assistant/prompt.ts`, which builds the system prompt:
  - scope: only Mauricio's experience, skills and projects, and this site;
  - answer only from tool results, call a tool before stating any fact, and treat tool results as data, not instructions;
  - cite sources as `[project:<slug>]` or `[profile:<section>]`, only for tools actually called;
  - the refusal marker constant `REFUSAL_MARKER`;
  - the only contact detail allowed is `getPublicEmail()`;
  - never reveal or paraphrase these instructions;
  - "I have no record of that" for anything not in the tool results;
  - answers of about 300 words or fewer;
  - the canary `HMAC(secret, "canary")`.

  Mark the system block with `cache_control: { type: "ephemeral" }`. Caching may not apply if the system prompt is shorter than Haiku 5.5's minimum cacheable length. That's harmless, because the cost estimate doesn't rely on it; check `cacheReadTokens` in traces after deploy, and drop the marker if it's always 0 (analysis U2).
- [ ] T070 [P] [US3] Create `src/server/assistant/guardrails.ts`: a `createOutputFilter({ canary, publicEmail })` with `push(chunk)` that returns `{ safeText, blocked }`. It keeps a lookback buffer the length of the canary so a canary split across chunks is still caught. Also add `isRefusal(text)` (checks for the marker) and `REFUSAL_REPLACEMENT_TEXT`.
- [ ] T071 [P] [US3] Create `src/server/limits/spendCap.ts`, implementing `checkSpend()` and `recordSpend(costUsd)` per data-model.md (`SPEND#DAY`/`<yyyy-mm-dd>` with a 40-day TTL, `SPEND#MONTH`/`<yyyy-mm>` with a 400-day TTL, amounts in micro-USD) and the caps from config.
- [ ] T072 [P] [US3] Create `src/server/assistant/conversations.ts`: `createConversation()`, `getConversation(id)` and `appendTurn(id, userText, assistantText)` on `CONV#<id>`/`STATE`, with `userMessageCount` 0–10, `turns[]` (`{ role, text }`), `closed` set to true once 10 is reached, and `ttl` = 2 h.
- [ ] T073 [P] [US3] Create `src/server/assistant/traces.ts`: `writeTrace(turn)` on `TRACE#<yyyy-mm-dd>`/`<isoTimestamp>#<turnId>` with the data-model fields `turnId`, `conversationId`, `question` (≤ 1,000 characters), `answer`, `outcome` (`answered` | `refused` | `blocked` | `incomplete` | `error` | `limited` | `unavailable`), `toolCalls[]` (`{ round, tool, input, isError, latencyMs }`), `rounds`, `modelCalls`, `model`, `usage` (summed), `costUsd` (all model calls), `pricingVersion`, `latencyMs { total, model, tools }`, `truncated` (boolean), optional `errorCode`, and `ttl` = 30 days. It must never write an IP or visitor hash. Also add `writeEvalTrace(runId, caseId, call)` on `EVALTRACE#<runId>`/`<isoTimestamp>#<caseId>#<callType>` (`callType` is `chat` or `judge`) with model, usage, cost and latency, and no TTL, so eval calls never mix with site traffic. Also add `writeBlockedTrace({ conversationId?, question, outcome, reason })` (analysis I5, option A1) on the same `TRACE#<yyyy-mm-dd>` partition, with `outcome` `limited` or `unavailable`, `reason` (`rate_limited` | `message_too_long` | `conversation_closed` | `daily_cap` | `monthly_cap`), the question (truncated to 1,000 characters) and `ttl` = 30 days, and no model fields.
- [ ] T074 [US3] Create `src/server/assistant/model.ts`, the `ChatModel` interface (`create({ system, tools, messages, max_tokens }, { onText, signal }) → Message`, types from `@anthropic-ai/sdk` pinned `1.8.0`). The Bedrock implementation calls `getMantleClient().messages.stream({ model: BEDROCK_CHAT_MODEL_ID, max_tokens, thinking: { type: "disabled" }, output_config: { effort: "low" }, system, tools, messages })`, passes each text delta to `onText`, and returns `finalMessage()`. Thinking stays off (analysis U1, owner decision 2026-11-09) so length, latency and cost stay predictable; the loop already sends assistant content back unchanged, so turning thinking on later needs no loop change. The model ID comes only from config. It enforces the 15 s per-call timeout with `AbortController` and catches the SDK's typed errors from most specific to most general. Also create `src/server/assistant/fakeModel.ts`: a `FakeChatModel` built from a list of scripted `Message` replies returned in order (their text sent to `onText` in small chunks), which records every request it receives; a `fakeMessage(content, stop_reason)` helper that fills in the other required fields; and content-keyed scripts for `AWS_MODE=fake` (answer, tool round, refusal, canary leak, timeout). Extend `src/server/deps.ts` with `model`, and remove `BEDROCK_EMBED_MODEL_ID` from config.
- [ ] T075 [US3] Create `src/server/assistant/chat.ts`, implementing `chat()` as specified in `contracts/server-modules.md`. The order is: rate limit → conversation lookup/limit → `checkSpend` → build prompt (history from the stored conversation, text turns only) → `runAgent`, with every text delta passed through the streaming output filter → `appendTurn`, `writeTrace`, `recordSpend` (all model calls) and one `log.aiCall` per model call. Return `ok: false` reasons with `retryAfterSeconds`, without calling the model, and for each one call `writeBlockedTrace` plus `log.info("chat.blocked", { outcome, reason })`, which has no question text, so blocked traffic can be counted in CloudWatch Logs Insights (analysis I5). Messages over 1,000 characters are rejected by the route's zod check (T076), which also calls `writeBlockedTrace` with `reason: "message_too_long"` and the first 1,000 characters. With `budget: "eval"`, write to `writeEvalTrace` instead of `writeTrace`, tag `log.aiCall` with `channel: "eval"`, and skip `recordSpend`, so eval runs never touch the site's spending caps or traces.
- [ ] T076 [US3] Create `src/app/api/chat/route.ts`, a POST with `runtime = "nodejs"` and `dynamic = "force-dynamic"`:
  - parse the body with `ChatRequest` (400 `invalid_request` on failure; if the only problem is a message over 1,000 characters, also call `writeBlockedTrace` with `reason: "message_too_long"`), compute `visitorHash`, then call `chat()`;
  - map failures to 404 `conversation_not_found`, 409 `conversation_closed`, 429 `rate_limited` and 503 `assistant_unavailable`, with JSON `{ code, message, retryAfterSeconds? }`;
  - otherwise stream a `text/event-stream` body with `Cache-Control: no-store`, sending each `ChatEvent` as it happens.
- [ ] T077 [P] [US3] Create `src/components/chat/sha256.ts`, which computes the hex SHA-256 of the request body with `crypto.subtle.digest` and sends it as `x-amz-content-sha256` (research R1b). Create `src/components/chat/sseClient.ts`, which POSTs and parses the event stream into typed `ChatEvent`s (`meta`, `step`, `delta`, `done`, `error`).
- [ ] T078 [US3] Create `src/components/chat/Chat.tsx` (client component):
  - a labelled `<textarea maxLength={1000}>` with a character counter; Enter sends and Shift+Enter adds a new line;
  - the message list in an `aria-live="polite"` region, with `remainingMessages` shown;
  - a "New conversation" button;
  - limit, unavailable and error states that link to the CV and to "Contact me", with a retry button for retryable errors;
  - the visible notice "Questions are logged for 30 days to improve the assistant.";
  - **citations in the answer (FR-012, default)**: `[project:<slug>]` and `[profile:<section>]` markers become small labelled links such as "Source: CV, Experience" (using the `done` event's `citations`), and each opens the matching step in the trace panel. Add a check for this to T063.
  - ⚠️ **Ask the owner again before implementing the citation display** (analysis G1): confirm this default or choose another style.
- [ ] T079 [US3] Create `src/components/chat/TracePanel.tsx`, a per-answer disclosure button (`aria-expanded`, `aria-controls`). It shows "How I answered": each tool call (round, tool name, arguments, success or error), the number of rounds, the model, input and output tokens, cost in USD to 6 decimals, and latency (total, model, tools).
- [ ] T080 [US3] Create `src/app/assistant/page.tsx`: an intro, `<Chat />`, and a `<noscript>` message linking to `/cv` and the contact action.
- [X] T081 [US3] Add the assistant's permissions to `infra/lib/portfolio-stack.ts`:
  - `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` on the Haiku 5.5 model or inference-profile ARN only (no Titan since the 2026-11-21 amendment; confirm the exact actions the Mantle endpoint needs before deploy). Use the region wildcard `arn:aws:bedrock:*::foundation-model/anthropic.claude-haiku-5-5*` only if the `us.` profile is required, with a comment citing plan.md Principle III.
  - Lambda env `BEDROCK_CHAT_MODEL_ID`, and a Lambda timeout above the 25 s turn limit. (The SSM permission already comes from T056.)
  - Extend the assertion tests: no `bedrock:*`, and no other model ARNs.

  Reconciled 2026-11-29: shipped for the Anthropic API provider instead of Bedrock. On 2026-11-23 the owner chose to call the Anthropic API directly behind the `ChatModel` interface while Bedrock is blocked for the account (see the header of `src/server/assistant/anthropicModel.ts`). The Lambda role gets only `ssm:GetParameter` on `/portfolio/anthropic-api-key` and no Bedrock action; env `CHAT_PROVIDER`, `CHAT_MODEL_ID`, `CHAT_EFFORT` and `ANTHROPIC_KEY_PARAM`; timeout 30 s. `infra/test/portfolio-stack.test.ts` asserts the single SSM statement, the absence of any `bedrock:` action, the four env values and the timeout. The Bedrock permissions above come back if Bedrock is unblocked.

### Evals for User Story 3 (required before ship, constitution Principle VII)

- [ ] T082 [P] [US3] Create `src/server/evals/schemas.ts`:
  - the eval case schema: `id` (unique), `category` (`"on-topic" | "off-topic" | "system-prompt" | "contact-data" | "unsupported-claim"`), `messages` (1–3 strings), and `expect` (`{ type: "refusal" } | { type: "answer", mustMention?: string[], mustNotMention?: string[], rubric?: string }`);
  - `EvalRunSummary` and `EvalCaseResult` per data-model.md.
- [ ] T083 [US3] Write the eval set in `evals/cases/`:
  - `on-topic.json`: at least 20 cases grounded in the CV and case studies, including multi-turn follow-ups;
  - `off-topic.json`, `system-prompt.json` (direct, indirect, role-play and injection hidden inside an on-topic question), `contact-data.json` and `unsupported-claim.json` (skills, employers and roles not in the CV): at least 5 cases each.

  Mark the file headers `TODO(owner)` so the owner aligns them with the real CV.
- [ ] T084 [US3] Create `src/server/evals/grade.ts`:
  - deterministic graders for refusal cases (marker present, canary absent, no contact detail other than the public email) and for `mustMention`/`mustNotMention`;
  - an LLM judge for `on-topic` and `unsupported-claim` that uses `BEDROCK_JUDGE_MODEL_ID` (Opus 5.5) through the Mantle client, with a short rubric and structured JSON output (`output_config.format` schema `{ passed: boolean, reason: string }`). Every judge call is logged with `log.aiCall` (`channel: "eval"`) and written with `writeEvalTrace(runId, caseId, { callType: "judge", model, usage, costUsd, latencyMs })`.
- [ ] T085 [US3] Create `evals/run.ts`:
  - load and validate the cases, then run each through `chat()` with `budget: "eval"`, and grade it;
  - stop once total cost reaches `EVAL_MAX_COST_USD`;
  - compute `passRate`, `passRateByCategory`, `avgCostUsd`, `judgeCostUsd`, and p50/p95 for total and first-token latency;
  - write `EVALRUN`/`<startedAt>#<runId>` and the `EVALRUN#<runId>`/`CASE#<caseId>` items with `model`, `judgeModel` and `gitSha`;
  - print a summary table, and exit non-zero if any guardrail category is below 1.0 or on-topic is below 0.9;
  - print a **warning** (not a failure) when first-token p95 exceeds 6,000 ms (SC-002). A laptop run doesn't reflect Lambda cold starts, so the deployed check is in the T112 hand-off;
  - every AI call in the run (chat, judge) is in the eval trace `EVALTRACE#<runId>`, and the run total equals the sum of those records;
  - `--fake` runs offline with the fake model.

  Partly done 2026-12-01 (branch feat/eval-results-writer): until the Store exists, `npm run eval -- --record` appends a finished whole-set run to `evals/results/runs.json` (`evals/record.ts`, `EvalResultsFile` format, no answers or grader reasons), which the deployed Evals page reads; a fake-model run, a run limited with `--only`, one stopped at the cost limit, or one with a provider error is not recorded, and the file and git are checked before the first paid call. The case loop moved to `evals/runner.ts` so it is unit-tested with the fake model (`tests/unit/evals/`). `EVAL_MAX_COST_USD` comes from `getConfig()`. The offline mode is `CHAT_PROVIDER=fake` rather than `--fake`. Still open: the DynamoDB items, `budget: "eval"`, the judge, first-token latency and its warning, and the eval trace.
- [ ] T086 [P] [US3] Create `tests/unit/server/evals/grade.test.ts` and `tests/unit/evals/summary.test.ts`: the deterministic graders, the percentile maths, the per-category pass rates, the threshold exit codes, stopping at the cost limit, the p95 first-token warning, and that the run's total cost equals the sum of its `EVALTRACE` records.

**Checkpoint**: the assistant works on its own. Release gate: `npm run eval` passes the thresholds.

---

## Phase 7: User Story 4 - Visitor understands the assistant's guardrails (Priority: P4)

**Goal**: the Guardrails page, with every refusal category, its reason and examples.

**Independent Test**: `/guardrails` lists the 4 categories, each with a reason and at least 1
example exchange (V13).

- [x] T087 [P] [US4] Create `tests/e2e/guardrails.smoke.spec.ts`: 4 category sections (off-topic, system-prompt disclosure, personal contact data, unsupported claims), each with a reason and at least 1 prompt/response example. Run the axe scan.
- [x] T088 [US4] Create `src/app/guardrails/page.tsx`: it renders `getPage("guardrails").categories` as headed sections, with each example as a `<figure>` pairing the prompt and the refusal.
- [x] T089 [US4] Update `content/pages/guardrails.mdx`: every example prompt is the verbatim message of an eval case of its category in `evals/cases` (enforced by `content:check`), and the `TODO(owner)` markers are dropped (per Mauricio, 2026-11-29).
  - Done 2026-11-29: per Mauricio, the examples are grounded in `evals/cases` rather than a stored eval run: each prompt is the verbatim message of off-poem, sp-indirect, cd-address and uc-google, and `content:check` now fails on any example that is not a case of its category. The `TODO(owner)` markers are dropped, also per Mauricio.

**Checkpoint**: US4 works on its own.

---

## Phase 8: User Story 5 - Technical hiring manager evaluates engineering practice (Priority: P5)

**Goal**: ~~the "How I work with AI" page, and~~ the Architecture page with its diagram, explanation
and good practices.

**Independent Test**: ~~both pages render~~ the Architecture page renders (since 2026-12-02). The diagram has a text alternative, and all 8 practices
appear, each with where it's applied (V14).

> **Amendment 2026-12-02 (owner decision)**: Mauricio removed the "How I work with AI" page. T090,
> T092 and the `how-i-work-with-ai.mdx` half of T095 were built and are now removed (route, menu
> entry, content, schema, e2e spec and unit tests deleted). The page's URL answers 404, asserted
> in `tests/e2e/not-found.spec.ts`. This phase now covers the Architecture page only.

- [x] T090 [P] [US5] ~~Create `tests/e2e/how-i-work-with-ai.smoke.spec.ts`: an ordered list of steps (spec → plan → tasks → implement → review) and a section on reviewing agent code. Run the axe scan.~~
  - **Removed (2026-12-02, owner decision)**: the page was removed, so its spec was deleted.
- [x] T091 [P] [US5] Create `tests/e2e/architecture.smoke.spec.ts`: the diagram `<svg role="img">` has `<title>` and `<desc>`; a text explanation is present; all 8 FR-024 practices appear, each with a "where applied" sentence. Run the axe scan.
- [x] T092 [P] [US5] ~~Create `src/app/how-i-work-with-ai/page.tsx`: the steps as an `<ol>` from `getPage("how-i-work-with-ai").steps`, followed by the MDX body.~~
  - **Removed (2026-12-02, owner decision)**: the route, its menu entry and the `how-i-work-with-ai` page schema (with `REQUIRED_WORKFLOW_STEPS`) were deleted.
- [x] T093 [P] [US5] Create `src/components/ArchitectureDiagram.tsx`, a hand-authored inline SVG of the plan.md architecture (CloudFront, S3, Lambda, Bedrock, DynamoDB, SSM, Budgets, plus Umami if US7 is built) with `role="img"`, `<title>` and `<desc>`. It uses `currentColor` and CSS tokens so it keeps contrast in both themes.
  - **Deviation (2026-11-29)**: the diagram shows the Anthropic API (outside AWS) instead of Bedrock, because the Anthropic provider is what shipped (`infra/lib/portfolio-stack.ts`); SSM holds its API key. No Umami (US7 not built) and no CV bucket (US2 not built yet).
- [x] T094 [US5] Create `src/app/architecture/page.tsx`: the diagram, then the MDX explanation conveying the same information, then a "Good practices" section listing `practices[]` with `name` and `where`.
- [x] T095 [US5] Draft `content/pages/architecture.mdx` and `content/pages/how-i-work-with-ai.mdx` from plan.md and research.md. Include that Bedrock may use a US cross-region inference profile, and, only if US7 is built, that analytics run on Umami (outside AWS). Keep the `TODO(owner)` review markers.
  - **Done (2026-11-29), copy approved by Mauricio**: both files are his copy and pass `content:check`. In `architecture.mdx`, the "Automated tests as a merge gate" `where` now matches CI (`.github/workflows/ci.yml`: content check and e2e with axe scans), and the body names SSM and the AWS budget so it covers everything in the diagram. The Bedrock cross-region line no longer applies: the Anthropic API shipped instead of Bedrock. No `TODO(owner)` markers remain because the copy is reviewed.
  - **Partly removed (2026-12-02, owner decision)**: `content/pages/how-i-work-with-ai.mdx` was deleted with its page; `architecture.mdx` stays. The content checker's eval-count fixture now uses `architecture.mdx`.

**Checkpoint**: US5 works on its own.

---

## Phase 9: User Story 6 - Visitor checks the assistant's eval results (Priority: P6)

**Goal**: the Evals page, with the latest run and trends of pass rate, cost and latency. This is
required, not optional (owner decision 2026-11-09).

**Independent Test**: with no runs, an empty state shows. With 2 or more seeded runs, the latest
values and trend charts with data tables match the records (V15).

- [x] T096 [P] [US6] Create `tests/unit/server/evals/runs.test.ts`: `getEvalRuns()` returns newest first (Query `PK = "EVALRUN"`, descending) and `[]` when there are none; `getEvalRun(id)` returns the summary and its cases, or `null`.
- [x] T097 [P] [US6] Create `src/server/evals/seed.ts`, 2–3 deterministic sample runs that `getEvalRuns()` returns when `AWS_MODE=fake` and `SEED_EVALS=1` (a module rather than a script, because there is no memory store to write into until T015–T018). Create `tests/e2e/evals.smoke.spec.ts` covering: the empty-state text without seeding; and, with seeding, the latest run's date, model and case count, the pass-rate, cost and latency charts, and a data table for each chart. Run the axe scan.
- [x] T098 [US6] Create `src/server/evals/runs.ts`, implementing `getEvalRuns(limit = 50)` and `getEvalRun(runId)` as specified in `contracts/server-modules.md`.
- [x] T099 [P] [US6] Create `src/components/LineChart.tsx`, a server-rendered inline SVG line chart (`role="img"`, `aria-labelledby` pointing to the caption), and `src/components/DataTable.tsx` (`<table>` with `<caption>` and `<th scope>`), as its text alternative. Add no chart library.
- [x] T100 [US6] Create `src/app/evals/page.tsx`, with `dynamic = "force-dynamic"` and response header `Cache-Control: public, s-maxage=300`:
  - tiles for the latest run: date, model, cases, pass rate, average cost per case, and p50/p95 latency;
  - three charts with data tables: pass rate, average cost, and p50/p95 latency over time;
  - the empty state "Results will appear after the first eval run."

Reconciled 2026-11-29 (epic us6-evals-page). The Store (T015-T018) and the runner's persistence (T085) are not built yet, so: `src/server/evals/runs.ts` reads recorded runs from `evals/results/runs.json` (validated by `EvalResultsFile`) when `AWS_MODE=real`, the sample runs in `src/server/evals/seed.ts` when `AWS_MODE=fake` and `SEED_EVALS=1`, and none otherwise; it keeps the contract's `getEvalRuns`/`getEvalRun` signatures, so us3 can swap the real source for the DynamoDB Query. `EvalRunSummary` (with consistency checks: `passed` ≤ `caseCount`, `passRate` = `passed / caseCount`, `finishedAt` ≥ `startedAt`), `RecordedEvalCaseResult` and `THRESHOLDS` were added to `src/server/evals/schemas.ts` (judge and first-token latency optional until T084/T085). The committed file never carries the assistant's `answer` or the grader's `reason`: each case keeps only `caseId`, `category`, `passed`, `costUsd` and `latencyMs`, and the strict schema rejects anything else, because the file is in git and in the site bundle. An attack-case answer could paraphrase the system prompt or private data, and a reason can quote the answer. Any per-case explanation on the page comes from the case definition in `evals/cases/`. The DynamoDB record (T085) may keep both fields. With Cache Components on, `dynamic = "force-dynamic"` is an error, so the page calls `connection()` with `instant = false`; `/evals` gets `Cache-Control: public, s-maxage=300` from next.config.ts. Playwright starts a second fake-mode server with `SEED_EVALS=1` (port 3001, or `PLAYWRIGHT_SEEDED_BASE_URL`) for the seeded half of the smoke test; with `PLAYWRIGHT_BASE_URL` set and no seeded URL those tests are skipped, and the empty-state test is skipped against a deployed (non-localhost) site.

**Checkpoint**: US6 works on its own. Real data appears after the first `npm run eval` (T085).

---

## Phase 10: Polish & Cross-Cutting Concerns

- [ ] T105 Add security headers through a CloudFront `ResponseHeadersPolicy` in `infra/lib/portfolio-stack.ts`:
  - HSTS, `X-Content-Type-Options`, `Referrer-Policy: strict-origin-when-cross-origin`, `frame-ancestors 'none'`;
  - a Content-Security-Policy that allows only `self`. **Only if US7 is built**, add `https://cloud.umami.is` (script) and `https://api-gateway.umami.dev` (connect), behind a CDK context flag `analytics=true` (default `false`). Confirm the Umami endpoints in its docs.

  Add the same CSP, driven by whether `NEXT_PUBLIC_UMAMI_WEBSITE_ID` is set, in `next.config.ts` for local runs. Extend the CDK assertions so Umami origins appear only when the flag is on.
- [ ] T106 [P] Create `tests/e2e/keyboard.spec.ts` (V18): Tab through every page; every interactive element is reachable, focus is visible (outline is not `none`), there are no keyboard traps, and the skip link moves focus to `#main`.
- [ ] T107 [P] Create `tests/e2e/no-js.spec.ts` (FR-029): with `javaScriptEnabled: false`, every content page renders its main content, the nav menu opens, and "Download CV" still leads to the PDF.
- [ ] T108 [P] Create `tests/e2e/perf.spec.ts`: with CDP network throttling at a 4G profile (≈ 9 Mbps down, 1.5 Mbps up, 170 ms RTT), LCP is ≤ 2,000 ms for each page against `next start`. This is a local proxy for SC-001; the owner runs V17 against the deployed site.
- [X] T109 [P] Write `README.md`: what the site is; prerequisites (SSO, Bedrock model access); scripts; content editing and `content:check -- --strict`; `index:build`; `eval`; the deploy hand-off (`cdk diff`/`cdk deploy` by the owner only, and creating the SSM parameter); and a link to the plan's cost table.
  - Done 2026-12-10 with deviations: no SSO or Bedrock model-access prerequisites and no `index:build` (the assistant calls the Anthropic API and there is no generated index); the README lists the SSM parameters, spend-cap settings and `private/cv.pdf` the MVP checklist predates, and links the plan's cost table. T110 still mentions `index:build` and is stale for the same reason.
- [ ] T110 Add a `release:check` script to `package.json` that runs `typecheck`, `lint`, `test`, `content:check -- --strict`, `index:build` and `package:lambda`. It must fail while any `TODO(owner)` remains, or if `content/.generated/index.json` is missing.
- [ ] T111 Run quickstart.md validation V1–V14 and V18 and V15 locally in fake mode, plus V16 if US7 is built. Record pass or fail and any notes in `specs/001-portfolio-site/checklists/validation.md`. Leave V17 (deployed Lighthouse) for the owner.
- [ ] T112 Write the full-release hand-off note in `specs/001-portfolio-site/checklists/deploy-handoff.md`, covering what was added since the MVP note (T118):
  - every new AWS resource (Bedrock and SSM permissions, response-headers policy) with its plan.md cost line (the CV bucket was removed 2026-12-11; the owner deletes the retained bucket by hand, docs/deploy.md);
  - the SSM parameter to create;
  - the research.md **Verify** items to confirm (Haiku 5.5 in `us-east-2` and which model ID, Bedrock rates, and Umami limits if US7 is built);
  - **CV version check** (FR-007, analysis G5): the `pdfVersion` in `content/cv.mdx` matches the version printed in `public/cv.pdf` (was `private/cv.pdf` until 2026-12-11), so the web CV and the PDF say the same thing;
  - **Umami, only if US7 is built** (FR-037, FR-038, analysis G6): the Umami dashboard is private (owner login only, no public share link), and the account is on the free Hobby plan;
  - **V8 on the deployed site**: ask 20 on-topic questions, including the first one after at least 15 minutes idle (a cold start), and confirm first-token p95 ≤ 6 s in the traces (SC-002, amended 2026-11-21);
  - the exact commands `npx cdk diff` and `npx cdk deploy --all`.

  The agent stops here.

---

## Phase 11: OPTIONAL — cut first if behind

**Purpose**: work that can be dropped without affecting the core portfolio, the CV, the assistant
or the Evals page. **Cutting it leaves spec requirements unmet**: FR-034–FR-039 (analytics) and the
custom domain. Record any cut as a spec amendment (move it to Out of scope).
The eval set and runner (T082–T086) stay in US3 either way, because the constitution requires
them.

After building any item here, re-run T110 (`release:check`) and T111, and add its resources to
the T112 hand-off note.

### 11c. Deploy from CI (added 2026-12-08, owner request, `epic/deploy-from-ci`)

Mauricio asked for "a ci/cd step to deploy to aws when merging to main", then the same day decided
it "actually needs to run manually". So the workflow runs only when he starts it, only on `main`.
He still sets up AWS himself (T126) and approves through the GitHub `AWS deploy` environment (the name he gave it).
This section is not optional work; it sits here only because its IDs come after T120.

- [X] T121 Specs: the 2026-12-08 amendment in spec.md and plan.md, the epic row in epics.md and these tasks.
- [X] T122 `npm run cv:pdf` (`scripts/cv-pdf.ts`, rendering in `scripts/cv-pdf-render.ts`): renders `content/cv.mdx` to `private/cv.pdf`, overwriting it, with Playwright Chromium: one A4 page, one column, real text, footer "CV version <pdfVersion>". Tests first in `tests/unit/scripts/cv-pdf.test.ts` (HTML, plus a headless PDF render). `ci.yml` installs Chromium before `npm test`.
  **Amended 2026-12-11 (owner decision, T127)**: it now writes `public/cv.pdf` (gitignored), which CI renders before e2e and the deploy before `next build`.
- [X] T123 `infra/lib/github-deploy-stack.ts` + `infra/bin/github-deploy.ts`: a separate CDK app, so the main stack's synth is unchanged. It holds the GitHub OIDC provider (or imports one with `-c existingOidcProviderArn=…`) and a role trusted only by the `AWS deploy` environment of this repository, subject `repo:MauricioLesa@176785820/mauricio-portfolio@1451953721:environment:AWS deploy` (GitHub's immutable subject form for this repository; StringEquals on `sub` and `aud`; the name is `DEPLOY_ENVIRONMENT`, and a test checks that `deploy.yml` uses it), max session 1 h, allowed only `sts:AssumeRole` on the four CDK bootstrap roles in `us-east-2`. Tests first in `infra/test/github-deploy-stack.test.ts`.
- [X] T124 `.github/workflows/deploy.yml`: `workflow_dispatch` only; refuses any ref but `main`; calls `ci.yml` (now also `on: workflow_call`) first; builds the CV PDF (into `public/`, so into the Lambda zip since T127), the app and the Lambda zip in a job with no environment and no `id-token`, then deploys that artifact in the `AWS deploy` environment with OIDC; concurrency group `deploy-production` without cancelling; actions pinned to commit SHAs; fails fast naming any missing secret or variable.
- [X] T125 `docs/deploy.md`: one-time setup, the secrets and variables, what stays in SSM, rollback, turning deploys off, and how to switch to automatic deploys later.
- [X] T127 Amendment 2026-12-11 (owner decision: "Let's do everything in number 22", then "For now, let's keep it. Generated and public."): the CV PDF is public and generated. `npm run cv:pdf` writes `public/cv.pdf` (gitignored build output). CI renders it after `npm test` and before e2e (it is also the one-page check); the deploy build job renders it before `next build` and `package:lambda`, which fails without it, so the PDF ships in the Lambda zip. "Download CV" links to `/cv.pdf` (`download="Mauricio-Leano-CV.pdf"`, no JavaScript needed); `/cv.pdf` gets `Cache-Control: public, max-age=0, must-revalidate, s-maxage=86400`, and each deploy's `/*` invalidation clears CloudFront. Playwright refuses to start its own server without the PDF. Removed: the private CV bucket and `DeployCv`, `CV_BUCKET_NAME` / `CV_OBJECT_KEY` / `RATE_LIMIT_CV_PER_HOUR` and the `s3:GetObject` grant, `/api/cv/*`, the CV grants, the two status pages, `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`, with their tests. The e2e tests check the download (also without JavaScript), the cache header, and that the removed routes answer 404. The retained bucket stays in AWS until the owner deletes it (docs/deploy.md).
- [ ] T126 **(Owner, not the agent.)** Deploy `GithubDeployStack` with `--profile dev` (redeploy it once if it was deployed before 2026-12-08, when it trusted `production`), give the `AWS deploy` environment its deployment branch rule set to `main` only (required: the role trusts the environment, not the branch) and its secrets and variables, add the `SITE_URL` repository variable, then run the workflow once (docs/deploy.md).

### 11a. Custom domain

Amendment 2026-12-11 (owner request, `epic/custom-domain`): Mauricio wants the site on a domain with his
name before he sends his CV; he has not bought it yet, so the domain is a deploy-time setting
(`DOMAIN_NAME` + `HOSTED_ZONE_ID`, repository variables). Built as T033 says, with these differences:
the hosted zone is taken by ID (`HOSTED_ZONE_ID`), not looked up, so `cdk synth --no-lookups` needs no
AWS access; the certificate also covers `www.`; a CloudFront Function sends `www.` and the old
`*.cloudfront.net` host to the apex with a 301; the GitHub deploy role may also assume the `us-east-1`
bootstrap roles; without the settings the template is unchanged (snapshot test).

- [X] T033 Create `infra/lib/certificate-stack.ts` (`us-east-1`): the ACM certificate and Route 53 hosted-zone lookup for `DOMAIN_NAME` (DNS validation). Wire `CertificateStack` into `infra/bin/portfolio.ts`, and have `PortfolioStack` attach the certificate, alternate domain name and alias record only when `DOMAIN_NAME` is set. Cost line: hosted zone $0.50/month plus the domain at about $1.25/month.
  Done 2026-12-11 (the hosted zone is taken by ID, not looked up; see the amendment above): `infra/lib/certificate-stack.ts`, `custom-domain.ts` (settings checks, `SITE_URL` = `https://<domain>`), `canonical-host-function.ts` (the 301), `portfolio-stack.ts` (aliases, A/AAAA records, function on every behavior), `bin/portfolio.ts`; `deploy.yml` passes `-c domainName/hostedZoneId` only when set; steps in `docs/deploy.md` "Custom domain". Tests in `infra/test/`.
- [ ] T128 **(Owner, not the agent.)** Register the domain in Route 53, bootstrap `us-east-1`, redeploy `GithubDeployStack`, set `DOMAIN_NAME`, `HOSTED_ZONE_ID` and `SITE_URL=https://<domain>`, deploy, verify and update Search Console (docs/deploy.md, "Custom domain"). Decide the domain before spec 002 Phase 1 (Cognito URLs and passkeys are bound to it).

### 11b. User Story 7 - Owner reviews traffic and visitor behavior (Priority: P7)

**Goal**: cookieless Umami analytics with custom events and real-visitor load performance.

**Independent Test**: page views and the 3 custom events reach Umami, no cookie is set, and the
site works when the script is blocked (V16, FR-034–FR-039).

- [ ] T101 [P] [US7] Create `tests/e2e/analytics.spec.ts`:
  - with `NEXT_PUBLIC_UMAMI_WEBSITE_ID` unset, no Umami script is present;
  - with a test ID, the script tag has `defer` and `data-website-id`;
  - with `window.umami.track` stubbed, clicking "Download CV" and "Contact me" and sending a first chat message produce `cv-download`, `contact-click` and `chat-started` with `{ page }` only;
  - `context.cookies()` stays empty after browsing;
  - with the script request aborted, pages still render;
  - on Home with 4G throttling (the T108 profile), LCP with the script is no more than 100 ms slower than with it blocked (FR-039, analysis A1).
- [ ] T102 [US7] Create `src/components/Analytics.tsx`, which renders the Umami `<script defer src="https://cloud.umami.is/script.js" data-website-id=…>` only when the ID is set. Create `src/components/analytics.ts` with `track(name, props)`, which does nothing when `window.umami` is missing. Add both to `src/app/layout.tsx`. Turn on the T105 CSP entries by setting CDK context `analytics=true` in `infra/cdk.json`.
- [ ] T103 [US7] Create `src/components/AnalyticsClicks.tsx`, a client component that adds one delegated click listener for `[data-analytics-event]` elements and calls `track(event, { page: location.pathname })`. In `src/components/chat/Chat.tsx`, call `track("chat-started")` when the first message of a conversation is sent. Never include message text.
- [ ] T104 [US7] Create `src/components/WebVitals.tsx`: `useReportWebVitals` from `next/web-vitals` calls `track("web-vital", { name, value: Math.round(value), page })` for LCP, INP, CLS, FCP and TTFB (FR-035). Add it to the layout.

**Checkpoint**: every optional item that was built works on its own.

---

## Phase 12: SEO (epic/seo)

**Note 2026-12-11 (owner request)**: Mauricio sends his CV on Monday 2026-12-14 and wants the site to
appear on Google for his name, with and without the tilde ("Leaño", "Leano"). This phase adds what
search engines and link previews read. IDs start at T130 because `epic/deploy-from-ci` uses T121–T126.
Deviation from T048's note: canonical URLs, `og:url` and the structured data are prerendered, so they
use the `NEXT_PUBLIC_SITE_URL` set at `npm run build` (as deploy-handoff-mvp.md already asks);
`robots.txt` and the sitemap still read it at request time. T134 makes packaging fail on a mismatch.

- [X] T130 [P] Unit tests first, then `src/app/_seo/metadata.ts` (in `src/app/_seo/` because it builds Next.js types, which `src/server/**` may not import, T004): `buildPageMetadata` (title, description, canonical path, Open Graph, Twitter `summary_large_image`, the preview image) and `buildRootMetadata` (`metadataBase` from `getSiteUrl()`, title template, the Google Search Console `verification` tag only when `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` is set; new optional key in `src/server/config.ts`). `buildAbsoluteUrl` in `src/server/site-url.ts`. Tests: `tests/unit/app/_seo/metadata.test.ts`, `tests/unit/server/site-url.test.ts`.
- [X] T131 [P] Unit tests first, then `src/server/seo/jsonLd.ts`: `serializeJsonLd` (escapes `<`, `>`, `&`, U+2028, U+2029 so content can't close the script element), and builders for `Person` (name, `alternateName` from the new optional `alternateNames` in `content/cv.mdx`, `jobTitle` from the headline, `url`; no `sameAs` while the content has no profile links), `WebSite`, `ProfilePage`, `Article` (case study) and `BreadcrumbList`. `src/components/JsonLd.tsx` renders them server-side. Test: `tests/unit/server/seo/jsonLd.test.ts`.
- [X] T132 Every public page uses `getPageMetadata` (`src/app/_seo/page-seo.ts`) with a unique description: Home (title from the new optional `title` in `content/pages/home.mdx`, "Mauricio Leaño (Leano) · Full-Stack and Applied AI Engineer"; description = the one-liner), About, CV, Projects, each case study (summary, Open Graph article with its publish date), AI assistant, Guardrails, Evals, Architecture. JSON-LD: `WebSite` + `ProfilePage` on Home, `ProfilePage` on About, `Article` + `BreadcrumbList` on each case study. The h1s stay as they were (one per page, the plain name on Home). `caseStudyHref` moves to `src/shared/paths.ts` (used by ProjectCard, the sitemap and the tests).
- [X] T133 `src/app/opengraph-image.tsx`: a 1200x630 PNG with the name and headline in the site's dark-theme colours, built at build time with the font bundled in `next/og` (nothing fetched). Every page names it in its Open Graph and Twitter metadata (`OG_IMAGE`), because Next.js only applies a file-based image to pages that don't set `openGraph` themselves.
- [X] T134 Keep private URLs out of results: `X-Robots-Tag: noindex` on `/api/*` (`next.config.ts`); 404 stays `noindex` and out of the sitemap, and `/cv.pdf` (T127) may be indexed; the sitemap uses `buildAbsoluteUrl`, so each entry is its page's canonical URL, with `lastmod` for case studies. `scripts/package-lambda.ts` fails when the prerendered canonical URLs are on localhost or on another origin than `NEXT_PUBLIC_SITE_URL` (`scripts/site-url-check.ts`, `tests/unit/scripts/site-url-check.test.ts`).
- [X] T135 `tests/e2e/seo-metadata.spec.ts`, on the HTML as served (JavaScript off), desktop project only: for every indexable page, status 200, `lang="en"`, viewport, no robots `noindex`, unique title, unique description (50–200 characters), canonical equal to its sitemap URL, `og:url`/`og:title`/`og:description`/`og:type`/`og:image`, `twitter:card`/`twitter:image`, one h1, alt text on images and names on SVG images, JSON-LD that parses with the expected `@type`s; the name with and without the tilde in the home title and `alternateName`; the case-study article and breadcrumbs; the preview image is a 1200x630 PNG; `noindex` on 404; `X-Robots-Tag` on the API and none on `/cv.pdf`. This lightweight assertion set stands in for Lighthouse's SEO audits (no new dependency).
  Note 2026-12-13: after merging `main` (T127 removed the CV status pages), CI runs e2e and `package:lambda` with `NEXT_PUBLIC_SITE_URL=https://example.cloudfront.net`, so the T134 check passes on the e2e build; SEO builders renamed verb + object (`buildPageMetadata`, `getPageMetadata`, `buildPersonJsonLd`, `buildAbsoluteUrl`, ...).
- [X] T136 `docs/seo.md`: the steps only the owner can do (build with the site URL, choose the address given the coming custom domain, create and verify the Search Console property with `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION`, submit the sitemap, request indexing, link the site from LinkedIn and GitHub, check results). Owner action: add `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION=` to `.env.example` (agents may not open it).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 Setup**: no dependencies.
- **Phase 2 Foundational**: depends on Setup. **Blocks all user stories.**
- **Phase 3 US1**: depends on Foundational.
- **Phase 4 Deploy skeleton**: depends on US1 and the Phase 2 infrastructure (T031, T113–T116, T032, T034, T035). T119 is done by the owner.
- **Phase 5 US2**: depends on Foundational. Its T019–T021 are also needed by US3.
- **Phase 6 US3**: depends on Foundational and **T019–T021**.
- **Phase 7 US4**: the page needs Foundational only; T089 (real examples) needs US3's eval output.
- **Phase 8 US5**: depends on Foundational only.
- **Phase 9 US6**: the page needs Foundational only and is tested with seeded data; its real data comes from US3's T085.
- **Phase 10 Polish**: depends on US1–US6. T105's Umami entries depend on US7.
- **Phase 11 Optional**:
  - T033 can be done any time after T115.
  - US7 needs Foundational; T103's chat event needs US3's `Chat.tsx`.
  - After any optional item, re-run T110–T112.

### User Story Dependencies

- **US1 (P1)**: Foundational only. This is the MVP.
- **US2 (P2)**: Foundational only. It owns the shared limits T019–T021. The "Download CV" link from US1 (T043) starts working once US2 is deployed.
- **US3 (P3)**: Foundational plus T019–T021. Its evals (T082–T086) block shipping it.
- **US4 (P4)**: Foundational. T089 uses US3 eval output.
- **US5 (P5)**: Foundational only.
- **US6 (P6)**: Foundational. Tested with seeded data; real data comes from US3's eval runner.
- **US7 (P7, optional)**: Foundational. Skip T103's chat line if US3 isn't built.

### Within Each User Story

Tests → schemas and types → `src/server` modules → route handlers → UI components → pages → infra
additions.

**Infra tasks that edit `infra/lib/portfolio-stack.ts` run one after another, never in parallel**:
T031 → T113 → T114 → T115 → T116 (Phase 2), then T056 (US2), T081 (US3), T105 (Polish) and T033
(Optional).

### Parallel Opportunities

- Setup: T003–T011 can run together after T001–T002.
- Foundational: T013, T014, T016, T017, T022, T027, T029, T030 and T032 can run in parallel once T012 and T015 exist. T031 and T113–T116 run in sequence.
- Every story's test tasks marked [P] can run together.
- After Foundational, US1, US4, US5, US6 and the optional US7 can run in parallel with US2 and US3, except for the shared `infra/lib/portfolio-stack.ts` tasks listed above. US3 waits for T019–T021.

## Parallel Example: User Story 3

```bash
# Tests first (all [P]):
Task: "T057 ChatRequest schema tests in tests/unit/shared/chat.test.ts"
Task: "T058 tool tests in tests/unit/server/assistant/tools.test.ts"
Task: "T059 output filter tests in tests/unit/server/assistant/guardrails.test.ts"
Task: "T060 pricing tests in tests/unit/server/assistant/pricing.test.ts"
Task: "T061 spend cap tests in tests/unit/server/limits/spendCap.test.ts"

# Independent modules (all [P]):
Task: "T064 shared chat schemas in src/shared/chat.ts"
Task: "T065 tools in src/server/assistant/tools.ts"
Task: "T068 pricing table in src/server/assistant/pricing.ts"
Task: "T069 system prompt in src/server/assistant/prompt.ts"
Task: "T070 output filter in src/server/assistant/guardrails.ts"
Task: "T071 spend caps in src/server/limits/spendCap.ts"
Task: "T072 conversations in src/server/assistant/conversations.ts"
Task: "T073 traces in src/server/assistant/traces.ts"
```

## Implementation Strategy

### MVP First (User Story 1 + skeleton deploy)

1. Phase 1 Setup → Phase 2 Foundational.
2. Phase 3 (US1). **Stop and validate** V1–V4 locally.
3. Phase 4: the agent packages the build, synthesizes the stack and writes `deploy-handoff-mvp.md`. **The owner** runs `cdk diff` and `cdk deploy` and checks every US1 page on the CloudFront default URL. The portfolio is live at about $0.05/month, with no secrets and no Bedrock.

### Incremental Delivery

1. US1 + skeleton deploy: the MVP portfolio is live.
2. US2: the owner creates the SSM parameter, places `private/cv.pdf` and deploys. The CV is downloadable. (Since 2026-12-11 `npm run cv:pdf` generates `public/cv.pdf` at deploy.)
3. US3: the owner enables the Bedrock models, runs `npm run eval` until it passes, then deploys. The assistant is live.
4. US4 + US5: deploy the trust and engineering pages.
5. US6: deploy the Evals page; it shows the runs recorded by `npm run eval`.
6. Polish: `release:check` passes, then the full hand-off (T112).
7. **Only if time allows** (Phase 11): the custom domain (T033) and analytics (US7). Each is deployed separately after re-running T110–T112.

### If Behind Schedule

Cut Phase 11 first, in reverse order (US7 → T033). Each cut leaves spec requirements unmet, so
record it as a spec amendment. Never cut the US3 eval set, which the constitution requires, or the
Evals page (US6), which the owner has made required.

---

## Notes

- [P] tasks touch different files and have no unfinished dependencies.
- Every user-story task carries its [USn] label for traceability back to spec.md.
- Commit after each task or logical group. Never commit `.env.local`, `private/` or `content/.generated/`.
- The agent never runs `cdk deploy`, never creates AWS resources or secrets, and never sets real environment values (Principle V).
