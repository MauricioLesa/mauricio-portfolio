# Epics: the open tasks of tasks.md grouped by feature

Each epic is one branch (`epic/<name>`), one worktree and, when finished, one pull request into `main`.
Counts are the unticked tasks on 2026-11-29; some are already implemented and only need reconciling.

## Base branch

`build/fix` is 7 commits ahead of `main` (the whole assistant lives there). Step 0 is a PR `build/fix` -> `main`.
Until Mauricio merges it, epics branch from `build/fix`; their PRs still target `main`.

| Order | Epic | Phases in tasks.md | Open tasks | Owns | Depends on |
| --- | --- | --- | --- | --- | --- |
| 0 | `epic/reconcile` | 1, 2, 3, 4, 6 | 45 | tasks.md ticks, small gaps in foundation and US1/US3 (T004, T025 content:check, T027, T030 not-found/error, T040, T048 headers/robots/sitemap) | none |
| 1 | `epic/us4-guardrails-page` | 7 | 3 | `src/app/guardrails/`, its e2e spec | 0 |
| 1 | `epic/us5-engineering-pages` | 8 | 6 | `src/app/how-i-work-with-ai/`, `src/app/architecture/`, their e2e specs | 0 |
| 1 | `epic/us6-evals-page` | 9 | 5 | `src/app/evals/`, eval results output | 0 |
| 2 | `epic/us2-cv-download` | 5 | 11 | `src/server/cv/`, `src/app/api/cv/`, `src/app/cv/` status pages, `src/server/limits/` (visitor, rateLimit), CV bucket in `infra/` | 0; needs the CV PDF from Mauricio |
| 2 | `epic/us3-assistant-full` | 6 (unbuilt remainder) | ~30 | Milestones, privacy first: M1 PII output filter for phone, street address and foreign email (T059, T070) plus the "Questions are logged for 30 days" notice (from T078); M2 Store layer, keys, dynamo/memory, deps (T015-T018); M3 conversations and multi-turn (T072, T075, T076); M4 traces and blocked traces (T073, T079); M5 remaining chat UI states (T077, T078, T080); M6 spend-cap, chat and assistant e2e tests (T061-T063); M7 eval schema redesign, LLM judge, runner and summary (T082-T086), fake model only | 0, 1; shares the Store and limits code with `epic/us2-cv-download`, so it runs after it, or alongside only if their files do not overlap |
| 3 | `epic/polish` | 10 | 8 | cross-cutting; runs alone, after the others merge | 1, 2, us3-assistant-full |
| 3 | `epic/seo` | 12 | 7 (T130–T136) | page metadata (`src/app/_seo/`), JSON-LD (`src/server/seo/`), `src/app/opengraph-image.tsx`, the metadata of every page, `tests/e2e/seo-metadata.spec.ts`, `docs/seo.md` | none |
| 4 | `epic/optional-domain-analytics` | 11 | 5 | custom domain, US7 analytics | ask Mauricio before starting |
| 5 | `epic/deploy-from-ci` | 11c | 6 | `.github/workflows/deploy.yml`, `ci.yml` (`workflow_call`), `infra/lib/github-deploy-stack.ts`, `infra/bin/github-deploy.ts`, `scripts/cv-pdf*.ts`, `docs/deploy.md` | none; T126 is the owner's |
| 6 | `epic/custom-domain` | 11a | 2 | `infra/lib/certificate-stack.ts`, `custom-domain.ts`, `canonical-host-function.ts`, the domain parts of `portfolio-stack.ts` and `bin/portfolio.ts`, `deploy.yml` domain variables, `docs/deploy.md` "Custom domain" | `epic/deploy-from-ci` (merged); T128 is the owner's |

Order 1 epics touch separate folders and can run in parallel.

Note 2026-12-11 (owner request): `epic/seo` (Phase 12, T130–T136) was added so the site can appear on Google for
Mauricio's name before he sends his CV on Monday 2026-12-14. It touches every page's metadata, so it should not run
alongside an epic that edits the same page files. Manual Search Console steps are in `docs/seo.md`.

Amendment 2026-12-11 (owner decision): inside `epic/deploy-from-ci` (PR #22), the CV PDF became public and
generated (`npm run cv:pdf` → `public/cv.pdf`), and the whole `epic/us2-cv-download` flow (bucket, routes, grants,
status pages, CV rate limit) was removed (T127).

Added 2026-12-08 (owner request): `epic/deploy-from-ci`, a GitHub Actions deploy that Mauricio starts by
hand (`workflow_dispatch`, `main` only, his decision the same day) and approves through the `AWS deploy`
environment. He keeps control of the AWS setup. Tasks T121–T126, tasks.md section 11c.

Added 2026-12-11 (owner request): `epic/custom-domain`, T033 taken out of `epic/optional-domain-analytics`
because Mauricio wants his own domain before sending his CV. The domain is not bought yet, so it is a
deploy-time setting; without it nothing changes. Branched from `epic/deploy-from-ci` (it changes `deploy.yml`).

Amendment 2026-12-02 (owner decision): the "How I work with AI" page that `epic/us5-engineering-pages` built
was removed (route, content, schema, tests); its URL now answers 404. Its mentions in the table above and the notes below are history.

## Work already in the working tree (uncommitted, on build/fix, made on 2026-11-29)

- `src/app/guardrails/page.tsx` -> starting point for `epic/us4-guardrails-page`
- `src/app/how-i-work-with-ai/page.tsx`, `src/app/architecture/page.tsx` -> `epic/us5-engineering-pages`
- `src/app/evals/page.tsx` -> `epic/us6-evals-page`
- Eval count corrected to 38 in `content/pages/architecture.mdx`, `content/pages/how-i-work-with-ai.mdx`,
  `content/projects/portfolio-ai-assistant.mdx` -> `epic/reconcile`
- `src/app/api/chat/route.ts` was already committed in 7e86335; nothing pending there.

These are drafts: check each against its tasks and the spec before keeping it.
