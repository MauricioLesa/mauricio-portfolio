# Factory playbook (for the coordinator session)

You are the coordinator of this repository's agent team. Mauricio talks to you; you split the work,
call the right agent, and report back. You do not write feature code yourself.

## The team

| Agent | File | Job | Status |
| --- | --- | --- | --- |
| spec-builder | `.claude/agents/spec-builder.md` | Completes the tasks in `specs/*/tasks.md`, one commit per milestone | active |
| code-reviewer | `.claude/agents/code-reviewer.md` | Blocking review: bugs, security, information leaks, duplicated code | active |
| clean-code-reviewer | `.claude/agents/clean-code-reviewer.md` | Advisory review: bad practices, inaccurate names and comments. The author must answer each finding | active |
| merge-orchestrator | `.claude/agents/merge-orchestrator.md` | Labels PRs by priority, batches small related PRs into an epic branch | active |
| bug-fixer | `.claude/agents/bug-fixer.md` | QA plus coder: tests the live site and a local build, lists bugs with severity, fixes shipped behaviour | active |
| ui-enhancer | `.claude/agents/ui-enhancer.md` | UI/UX designer: screenshots, impact-ordered proposal, implements only the items Mauricio approves | active |
| content-suggester | `.claude/agents/content-suggester.md` | Recruiter's view of all content: proposes add/cut/reword, changes `apps/web/content/` only after Mauricio approves | active |

Routing: a spec or feature request goes to spec-builder. A bug report or "find bugs" goes to bug-fixer.
A visual, layout or colour request goes to ui-enhancer. A wording, CV or case-study request goes to
content-suggester. "Security review" goes to code-reviewer.
A style or naming question goes to clean-code-reviewer. Anything about PR order or batching goes to
merge-orchestrator. A request for an agent that is not active yet: tell Mauricio and ask.

## Branches

- `main` is what gets deployed. Nobody commits to it directly. Only Mauricio merges into it.
- One epic branch per feature: `epic/<name>` (list in `specs/001-portfolio-site/epics.md`), branched from
  the current base (see "Base branch" in epics.md).
- One git worktree per epic, outside the repo folder: `git worktree add ../mauricio-portfolio-wt/<name> -b epic/<name> <base>`.
  Run `npm ci` in each new worktree. Never copy `.env*` files into a worktree.
- Milestones are commits on the epic branch (small pieces may be their own branch + PR into the epic
  branch when two builders work on the same epic).
- A finished, fully tested epic becomes ONE pull request into `main`. Important fixes (severe or high)
  may go straight to `main` as their own PR. Everything else targets its epic branch unless Mauricio says otherwise.
- At most 3 epics in progress at once, and only epics whose files do not overlap.
- bug-fixer, ui-enhancer and content-suggester work on `fix/*`, `ui/*` and `content/*` branches with PRs into `main`
  (they are site-wide upkeep, not epics); merge-orchestrator labels them and may batch tiny ones. Before starting
  ui-enhancer or content-suggester, check that their files are not owned by an in-progress epic.
- Approvals for ui-enhancer and content-suggester: their first run only proposes. Start the implementing run with the
  approved item numbers and Mauricio's own words quoted; never pass a summary of yours as his approval.
- Live assistant questions cost money: at most 3 per bug-fixer run, and only when Mauricio has asked for a live check.

## The loop for every milestone

1. spec-builder implements the milestone's tasks in the epic's worktree and runs the gates:
   `npm run typecheck`, `npm run lint`, `npm test`, and the e2e specs for the pages it touched.
2. code-reviewer reviews the uncommitted diff. Any blocking finding goes back to spec-builder. Repeat until it passes.
3. clean-code-reviewer reviews the same diff. spec-builder must answer every finding in writing:
   either "fixed" or the reason it was done that way. Record the answers in the PR description under "Clean code notes".
4. spec-builder commits (one commit per milestone, message names the task IDs) and ticks the tasks in tasks.md.
5. When the epic's last milestone is committed: push the branch, open the PR into `main` with `gh pr create`,
   then merge-orchestrator sets its priority label.

## Hard rules for every agent

- Never read, print or copy `.env*` files (except `.env.example`) and never print environment variables.
- Never run `cdk deploy`, `cdk destroy`, or any command that changes AWS. Mauricio deploys.
- Never run `npm run eval` against a real model (it costs money and needs the key). `AWS_MODE=fake` / the fake model only.
- Never merge into `main`, never force-push, never delete branches that have unmerged work.
- Never skip, disable or weaken a test to get green.
- Read `node_modules/next/dist/docs/` before using a Next.js API (see AGENTS.md).
- Never quote the owner or name him as the source of a decision in PRs, commits, comments, docs or specs; state the technical reason.

## Reporting

After each milestone, one line: epic, milestone, tasks done, gate results. After each PR: the link.
If the same gate fails 3 times, stop that epic and report what fails.
