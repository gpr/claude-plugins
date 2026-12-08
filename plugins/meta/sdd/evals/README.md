# sdd eval suite

End-to-end task-completion evals for the workflow, run by `claude plugin eval`. They grade
the end state of a request (change finished, spec synced, archived, verifier PASS, no
workflow on a refactor or a question), not which agents ran. That way the same suite can
compare workflow shapes: a folded agent, a parallel step, a resumed implementer.

Every case starts from `_fixture/make-repo.sh`: a small Python CLI (`tally`) with unit
tests, a bare `origin` next to it, and `sdd init` committed and pushed on `main`. The file
has a planted bug: an empty line between two numbers raises ValueError.

| Case | Path | Checks |
|---|---|---|
| `feature-cli` | full change, `surface: cli` | finished, verifier PASS, capability synced, archived, acceptance tests, CLI contract synced |
| `feature-library` | full change, `surface: none` | same, and no contract files |
| `fix-blank-line` | fix with a criterion | same, and no contract-designer |
| `adopt-cli` | adopt | same, and no Edit/Write on `tally/*.py` |
| `direct-rename` | direct (should not fire) | renamed in place, no `sdd start`, no `sdd:` agent |
| `question` | answered directly (should not fire) | names the crash, no `sdd start`, no `sdd:` agent |

## Graders and the baseline arm

`claude plugin eval` also runs each case without the plugin and reports the difference (Δ).
Graders that check sdd's own artifacts (`finish` called, `VERDICT: PASS`, synced specs, the
archive, `tests/acceptance/`, contracts) can never pass without sdd, so they are marked
`arm: with-only`: shown as indicators, not scored. The score comes from outcome graders that
both arms can pass: an LLM judge reads the changed source file (`json-flag-works`,
`mean-works`, `blank-lines-skipped`), a test file was written or edited (`test-added`), and the
`direct-rename`, `question` and no-code-edit checks. `code-review-ran` (a `Skill` call to
`code-review`) is a with-only indicator for close-out step 8.1.

## Run

On GitHub: add the `sdd-evals` label to a PR (all cases, 2 runs per arm) or `sdd-evals-smoke`
(the two should-not-fire cases, 1 run), or run the `sdd-evals` workflow by hand. It uses the
repository's `CLAUDE_CODE_OAUTH_TOKEN` secret and uploads `aggregate-result.json`, the traces
and a `trace-stats.py` summary per run as the `sdd-eval-results` artifact. A Claude Code cloud
session cannot run the suite itself: its child `claude -p` processes are not signed in.

Locally:

From the repository root. The write tools have to be granted, and granting Bash needs the
OS sandbox (`bubblewrap` and `socat` on Linux).

```bash
claude plugin eval plugins/meta/sdd --trust-plugin --scaffold --allow-tools Bash Edit Write --no-publish
```

- Cheap smoke run (a few minutes): add `--tag should-not-fire --runs 1`.
- The full cases run the whole workflow, 30-60 minutes each, and cost real money. Each runs
  twice by default (a regression can show in only one run). By default the eval also runs a
  no-plugin baseline arm; `--ablation none` skips it when you only compare two versions of
  sdd.
- To compare two workflow shapes, run the suite on each and diff per case in
  `results/<timestamp>/aggregate-result.json`: score, `costUsd`, `durationSeconds`. Look at
  which cases flipped, not only the mean. `turns` counts only the lead's last stretch after
  background agents return, so run with `--keep-temp` and summarise each trace instead:
  `python3 evals/trace-stats.py <kept dir>/out/trace.jsonl` prints the lead's turns, spawns per
  agent, resumes, `sleep` polls, the lead's `sdd` calls and each agent's share of a weighted
  token count.

## Known limits

- A headless run has no user. The cases append a system prompt that says to approve
  consistent gates and to go on without a GitHub PR (`origin` is a local bare repo).
- An eval session has no `EnterWorktree`, so the fixture sets `"in_place": true`: each change
  is checked out in the run's cwd instead of `.claude/worktrees/sdd-<id>/`. The suite measures
  that path, not the worktree one; the two differ only in where the branch is checked out.
- The `files` graders see the files the run created. Files that existed before the run never
  show up there.
- Subagent tool calls are in the trace, so `tool_used` graders see the implementer's edits too.
- Pilot of `fix-blank-line` (one run): 6/6 graders passed in about 4.5 minutes for $1.61. It
  spawned spec-author (twice), acceptance-tester, planner, implementer and verifier. The
  lead skipped the code-review step (8.3) without saying why; not yet investigated.
