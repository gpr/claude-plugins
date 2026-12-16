---
name: plan-build-ship
description: Runs a change from idea to draft PR — plan mode with clarifying questions, Opus plan review, Sonnet implementation with tests, simplify, /code-review --fix, docs update, verify, capture learnings into CLAUDE.md or project memory, then a draft PR.
argument-hint: "<feature-or-change> [effort=low|medium|high|xhigh|max]"
disable-model-invocation: true
allowed-tools: Bash(git status *) Bash(git branch *) Bash(git rev-parse *) Bash(git symbolic-ref *) Bash(git remote *) Bash(git check-ignore *) Bash(git log *) Bash(git show *) Bash(git diff *) Bash(git add *) Bash(git commit *) Bash(git checkout *) Bash(git switch *)
---

## Context

- Intent: <intent>$ARGUMENTS</intent>
- Repo status: !`git status --porcelain || true`
- Current branch: !`git branch --show-current || true`
- Baseline SHA: !`git rev-parse --verify -q HEAD || true`
- Default branch: !`git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || echo main`
- Remotes: !`git remote || true`
- Repo root: !`git rev-parse --show-toplevel || true`

You (the main session) are the **lead**. Steps 1-3 stay with the lead because
subagents cannot use plan mode or `AskUserQuestion`. Steps 4, 5 and 7 go to
Sonnet subagents to cut cost. Each subagent starts cold, so every brief
carries `<plan-file>`, `<journal-file>`, `<branch>`, `<baseline-sha>` and
`<test-command>`.

All run files live in `<change-dir>` = `<Repo root>/.claude/changes/<branch-slug>/`
(`<branch-slug>`: `<branch>` with `/` replaced by `-`): `plan.md`,
`journal.md` (`<journal-file>`) and `pr-body.md`. `.claude/changes/` must be
git-ignored (Preflight 5 checks, Step 3 fixes); the folder stays after the run
as its record and lets an interrupted run resume.

## Preflight

1. Empty <intent> → ask what to build with `AskUserQuestion`.
2. Non-empty Repo status → ask: proceed, or stash first. Uncommitted work would
   leak into the pipeline's commits.
3. Empty Baseline SHA → the pipeline diffs against a base commit:
   - Not a git repo → stop and say why.
   - Repo with no commits → `AskUserQuestion`: create
     `git commit --allow-empty -m "chore: initial commit"` (Recommended) or
     stop. On yes, run it and use the new SHA as `<baseline-sha>`.
   Otherwise `<baseline-sha>` is Baseline SHA.
4. Current branch equals Default branch minus its `origin/` prefix, or is
   empty (detached HEAD) → create a feature branch. Name it by the branch
   convention in CLAUDE.md or `CONTRIBUTING.md` when one exists. Otherwise: an
   issue key in the <intent> (for example `PROJ-123`) → `<key>-<slug>`; no key
   → `<slug>`, named after the change.
   Record the working branch as `<branch>`.
5. `git check-ignore -q <change-dir>/journal.md` (works before the folder
   exists; read-only, so it is safe in plan mode). Not ignored → set
   `<needs-ignore>` and go on; Step 3 adds the rule. Note it in the plan's
   `Codebase notes`.
6. `<journal-file>` already exists:
   - Its header has a `pipeline:` line → another pipeline (`spec-plan-build-ship`)
     wrote it, with different step numbers. Ask with `AskUserQuestion`: stop, or
     start fresh (delete the folder's files, including `.deliver-approved`).
   - It has a `## Step 10 — Deliver` section → this change already shipped. Ask
     with `AskUserQuestion`: stop, or start fresh (delete the folder's files,
     including `.deliver-approved`).
   - Otherwise a previous run was interrupted. Ask: resume (`<plan-file>` is
     `<change-dir>/plan.md`; take `<baseline-sha>` and `<test-command>` from the
     journal header; continue after its last `## Step` section) or start fresh
     (delete the folder's files, including `.deliver-approved`).
7. `effort=<level>` in the arguments → review-effort override
   (`low|medium|high|xhigh|max`). Never pick `xhigh`/`max` yourself.

## Journal

The run's shared memory, so no step re-explores what an earlier one found.
Steps 1-2 keep it in the plan's `Codebase notes` (plan mode allows editing
only the plan file). Right after Step 3 the lead creates `<journal-file>`,
seeded with those notes.

Each step appends one `## Step N — <name>` section with these headings (omit
empty ones):

- **Facts** — `path:line` and what it does, verified by reading the code.
- **Decisions** — the choice and why.
- **Gotchas** — commands or environment quirks that failed, and the fix.
- **Deviations** — from the plan.
- **For later steps** — what simplify, review or docs must know.

Rules for every step:

1. Read the whole journal before exploring. Trust its facts unless the code
   contradicts them; then record the correction in your own section — never
   edit an earlier one.
2. Append your section before reporting. Every later step reads the whole
   journal, so write only what one of them needs: no narration, no file dumps.

After each subagent returns, and after each `SendMessage` to one, the lead
treats the report as a claim and checks the disk:
`git log <baseline-sha>..HEAD --oneline`, `git show --stat` of each new commit,
`git status --short`, `<test-command>`. Then it checks the journal section
against that and strikes through anything wrong. Why: reports arrive late or
repeat an older state.

## Step 1 — Plan (plan mode)

Call `EnterPlanMode` unless already in plan mode. Ask with `AskUserQuestion`
whenever <intent> is ambiguous — a wrong assumption here is multiplied by every
later step.

The plan must contain: Context, `Complexity: low|medium|high` (by scope and
risk), `Test command: <cmd>`, files to change, concrete steps, **tests** (the
cases that define "done"), a verification section, and `Codebase notes`:
verified facts from exploration (`path:line` + behavior), conventions to
follow, commands that work; and `Unknowns`: what exploration could not verify
and what is not decided, each with how the code behaves until then (fail
loudly, no guess). Steps cover only the code change: branch creation, merging
and delivery belong to this pipeline, so keep them out of the plan.

The change adds or edits a skill → its tests are eval cases run with and
without the skill; build the run copies as `references/eval_isolation.md` says,
with `bash "${CLAUDE_PLUGIN_ROOT}/scripts/make-eval-copy.sh"`.

## Step 2 — Plan review (Opus, still in plan mode)

Spawn `Agent` with `model: "opus"`, `subagent_type: "Plan"`:

> Review the plan at <plan-file> against the codebase (baseline
> <baseline-sha>). Find missing steps, wrong file/function names, untested
> scenarios, risky assumptions, simpler alternatives, and facts in
> `Codebase notes` that the code contradicts. Return a numbered list
> of proposed improvements, each with the reason and the exact plan change.

Edit the plan file with the improvements you agree with. For an item you
disagree with, or one that changes scope or interfaces, call
`AskUserQuestion` showing both positions. Never silently drop or apply a
contested item.

## Step 3 — Approve

Call `ExitPlanMode`. The user approves the reviewed plan.

`<needs-ignore>` set → before creating `<change-dir>`:

1. Append `.claude/changes/` on its own line at the end of
   `<Repo root>/.gitignore` (create the file if missing). End of file, so no
   earlier `!` rule overrides it.
2. Re-run `git check-ignore -q <change-dir>/journal.md`. Still not ignored →
   stop and report (a later rule, for example in a nested `.gitignore`, wins).
3. `git add .gitignore`, commit as `chore: ignore .claude/changes`.

Then copy the approved plan to `<change-dir>/plan.md`; from here on `<plan-file>` means that
copy. Create `<journal-file>`, opening with a header:

```
baseline: <baseline-sha>
branch: <branch>
test: <test-command>
```

followed by a `## Step 1-2 — Plan` section holding the plan's `Codebase notes`.

## Step 4 — Implement (Sonnet)

Spawn `Agent` with `name: "implementer"`, `model: "sonnet"`,
`subagent_type: "general-purpose"`:

> Implement the plan at <plan-file> on branch <branch> (baseline
> <baseline-sha>). Read <journal-file> first and follow its rules: trust
> recorded facts, append a `## Step 4 — Implement` section (Facts, Decisions,
> Gotchas, Deviations, For later steps) before reporting. Done = every test
> case in the plan passes with `<test-command>` and the feature works. Commit
> as you go. Never push. If the plan is wrong or incomplete, stop and report
> instead of improvising.
> Report: commits (SHA + subject), test results, and that your journal section
> is written.

On a failed check, `SendMessage` the failures to `implementer`; after 2 rounds,
ask the user.

## Step 5 — Simplify (Sonnet)

Spawn `Agent` with `model: "sonnet"`, `subagent_type: "general-purpose"`:

> Read <journal-file> first: keep its recorded Decisions unless you can show
> they are wrong. Invoke the `simplify` skill on <baseline-sha>..HEAD (branch
> <branch>). Re-run `<test-command>`; it must still pass. Commit as
> `refactor: ...` (skip if nothing changed). Never push. Append a
> `## Step 5 — Simplify` section to <journal-file> (same headings) before
> reporting.
> Report: commits, test results.

## Step 6 — Code review (lead)

Effort: the user override, else the plan's `Complexity` (low→`low`,
medium→`medium`, high→`high`). Invoke the `code-review` skill with
`<effort> --fix` on <branch>. Do not pass the journal to the reviewers — it
would anchor them — but use it to judge their findings (a flagged pattern may
be a recorded Decision). Run `<test-command>`, then commit the fixes. Append a
`## Step 6 — Review` section: findings fixed, findings not fixed and why.

## Step 7 — Docs (Sonnet)

Spawn `Agent` with `model: "sonnet"`, `subagent_type: "general-purpose"`:

> Read <journal-file> first; its Facts and Decisions tell you what changed
> and why. Update `docs/`, `README.md` and `specs/` to match
> <baseline-sha>..HEAD. Edit only files that exist; do not create new
> directories or docs unasked. Describe what the code does now, not history.
> Commit as `docs: ...` (skip if nothing needs updating). Never push. Append a
> `## Step 7 — Docs` section to <journal-file> before reporting.
> Report: files touched, pages checked and left unchanged, commits, anything
> undocumented that needs a decision.

## Step 8 — Verify (lead)

A `verify` skill is listed → invoke it. Otherwise run `<test-command>` and each
check in the plan's verification section yourself. Append a
`## Step 8 — Verify` section: what ran, the result, and what could not be
checked.

## Step 9 — Learn (lead)

Read the whole journal and the verify result. Keep only lessons a future
session in this repo will need again:

- **CLAUDE.md** (repo root, checked in): Gotchas (command or environment quirk
  plus its fix), conventions, test/build commands that work. One line each.
- **Rule file**: a convention for one part of the tree goes to the
  `.claude/rules/` file whose `paths` match, when one exists.
- **Project memory** (`type: project`): Facts and Decisions about the current
  state of an area, following any memory rules in the user's CLAUDE.md.
- Skip anything already in CLAUDE.md or memory, one-off fixes, what the code
  or git history already shows, and the change's own history.

Before drafting a CLAUDE.md or rule line, read the rule files in
`~/.claude/rules/` and `<Repo root>/.claude/rules/` that govern how to write
CLAUDE.md or instruction files, if any exist. Why: a path-scoped rule loads
only when a matching file is read, so a new CLAUDE.md is written without it.

No candidate → say so and move on. Otherwise call `AskUserQuestion` with
`multiSelect: true`: one question per destination, at most 4 candidates each,
each option labelled with the exact line or memory to write. Apply only the
selected ones. Commit CLAUDE.md edits as `docs: update CLAUDE.md with <topic>`;
memory files live outside the repo and are never committed. Append a
`## Step 9 — Learn` section: what was saved where, what was rejected.

## Step 10 — Deliver

Remotes empty → no PR is possible. Fast-forward merge `<branch>` into the
default branch locally (`git switch <default> && git merge --ff-only <branch>`).
Merge without asking only when the user's CLAUDE.md asks for a local merge
when there is no remote; otherwise confirm first with `AskUserQuestion`
(merge / stop). If `--ff-only` fails, report it and stop; never fall back to a
merge commit or a rebase.

Otherwise pushing is outward-facing: confirm with `AskUserQuestion` (push +
draft PR / stop). On yes:

1. Create the empty file `<change-dir>/.deliver-approved`, then
   `git push -u origin <branch>`. The plugin's guard hook denies a push while
   that file is missing.
2. Write the body to `<change-dir>/pr-body.md` (plan Context, the journal's
   Decisions and Deviations, its Step 6 section, verify result), then
   `gh pr create --draft --title "<conventional title>" --body-file <change-dir>/pr-body.md`

If `gh` is missing or auth fails, print the exact commands for the user
(suggest `! <cmd>`) and stop — do not search for workarounds.

Once the PR is created or the merge succeeds, append a `## Step 10 — Deliver`
section to the journal: PR URL or merge result. Keep `<change-dir>`.

## Final report

Commits (`git log --oneline <baseline-sha>..HEAD`), test results, review
verdict, verify result, learnings saved (CLAUDE.md lines, memory files), PR
URL, merge result (or the commands to run), and the `<change-dir>` path.

## Guardrails

- Never push before the Step 10 confirmation, and never merge before Step 10.
  While `<journal-file>` exists without a Step 10 section, the plugin's hook
  denies `git push` without `.deliver-approved`, force pushes, `git add -A`,
  `.` or a directory, staging `<change-dir>`, `git commit -a`, merges and pulls
  without `--ff-only` and rebases. A denial quotes the rule: follow it, never work
  around it.
- The lead edits files only in Steps 1-2 (plan file), Step 3 (`.gitignore`,
  only the `.claude/changes/` line), Step 6 (review fixes),
  Step 9 (CLAUDE.md, `.claude/rules/`, project memory) and `<change-dir>`
  (create after Step 3, curate the journal, Step 6, 8, 9 and 10 sections, PR
  body, `.deliver-approved`).
- The lead stages by explicit file path (not `git add -A`, `.` or a
  directory) and reads `git status --short` before each commit. Why: a file
  the user adds during the run would be committed unread.
- Never stage or commit `<change-dir>`. If its files show up in `git status`,
  stop: the ignore rule is missing.
- Use `gh`, not the GitHub MCP server.
