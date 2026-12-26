# Automatic code review

`.github/workflows/claude-review.yml` reviews pull requests with Claude Code
([claude-code-action](https://github.com/anthropics/claude-code-action)), authenticated with a Claude
subscription token.

## How a review works

It runs when a pull request into `main` is opened, reopened or marked ready for review. Pull
requests into an epic branch are not reviewed; the epic's pull request to `main` is. New pushes to an open
pull request do not start a review, so a pull request is not re-reviewed on every push. Drafts and
pull requests from forks are skipped; a skipped fork pull request shows the check as passing without
a review. Because a new push gets no **Claude review** check, a pull request that must pass it
needs a re-run (below) after its last push.

The job, named **Claude review**, runs two passes:

1. **Code-review plugin** (advisory). The official
   [`code-review`](https://github.com/anthropics/claude-plugins-official/tree/main/plugins/code-review)
   plugin posts each high-confidence finding as an inline comment, or one "No issues found" comment.
   It never fails the job. It usually skips a pull request it has already commented on, so delete its earlier
   comment to get a fresh one.
2. **Code-reviewer verdict** (blocking). The repository's own reviewer,
   [`.claude/agents/code-reviewer.md`](../.claude/agents/code-reviewer.md), returns `PASS` or `BLOCK`
   with its findings. The findings appear in the job summary, and the job fails on `BLOCK`.

On pull request events claude-code-action restores `.claude/`, `CLAUDE.md` and `AGENTS.md` from the
base branch before Claude starts. The workflow file itself still runs from the pull request, so a
pull request that changes `.github/workflows/`, `.claude/`, `CLAUDE.md` or `AGENTS.md` needs a
human review of those files before merging.

## Re-run a review

- **Close and reopen the pull request.** This runs both passes and updates the required check.
- **Actions → Claude review → Run workflow**, with `main` as the branch and the pull request number.
  It shows the verdict in that run, but it does not update the check on the pull request, and the
  plugin's findings go to the run log instead of inline comments (inline comments need a pull
  request event).

## What a BLOCK means

The code-reviewer found at least one blocker or should-fix issue: a bug, a security problem, an
information leak, duplicated code or a change outside the epic's scope. Open the failed **Claude
review** check and read the job summary, fix the findings, then re-run the review.

## One-time setup (owner)

1. On your PC, run `claude setup-token` and copy the token. It is shown only once and expires, so
   replace the secret when reviews start failing to authenticate.
2. In GitHub: Settings → Secrets and variables → Actions → New repository secret, named
   `CLAUDE_CODE_OAUTH_TOKEN`, with that token. Until it exists, the job ends successfully with a
   notice that reviews are off.
3. After the first successful review, protect `main` (Settings → Rules → Rulesets, or Branches →
   branch protection): require a pull request before merging, and require these status checks:
   - `Lint, types, content, unit and e2e tests` (the job in the CI workflow)
   - `Claude review`

To use the code-review plugin locally too, run once per clone:
`claude plugin install code-review@claude-plugins-official --scope local`, or accept the install
prompt Claude Code shows when you trust the folder. The project settings
already enable it.

## Switch to an API key

1. Add a repository secret `ANTHROPIC_API_KEY` with a key from the Claude Console, and delete
   `CLAUDE_CODE_OAUTH_TOKEN`.
2. In `claude-review.yml`, replace both `claude_code_oauth_token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}`
   inputs with `anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}`. In the first step, point
   `REVIEW_SECRET_IS_SET` at `secrets.ANTHROPIC_API_KEY` and name that secret in the notice.

Keep only one of the two secrets, so it is always clear which account pays for the reviews.
