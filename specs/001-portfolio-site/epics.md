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
| 3 | `epic/polish` | 10 | 8 | cross-cutting; runs alone, after the others merge | 1, 2 |
| 4 | `epic/optional-domain-analytics` | 11 | 5 | custom domain, US7 analytics | ask Mauricio before starting |

Order 1 epics touch separate folders and can run in parallel.

## Work already in the working tree (uncommitted, on build/fix, made on 2026-11-29)

- `src/app/guardrails/page.tsx` -> starting point for `epic/us4-guardrails-page`
- `src/app/how-i-work-with-ai/page.tsx`, `src/app/architecture/page.tsx` -> `epic/us5-engineering-pages`
- `src/app/evals/page.tsx` -> `epic/us6-evals-page`
- Eval count corrected to 38 in `content/pages/architecture.mdx`, `content/pages/how-i-work-with-ai.mdx`,
  `content/projects/portfolio-ai-assistant.mdx` -> `epic/reconcile`
- `src/app/api/chat/route.ts` was already committed in 7e86335; nothing pending there.

These are drafts: check each against its tasks and the spec before keeping it.
