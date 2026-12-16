---
name: spec-plan-build-ship
description: Runs a change from idea to draft PR with one approval of what is built, not how — plan mode writes only the spec (acceptance criteria), API contract and UI design proposal, Opus reviews them, they are committed under specs/, then autoplan-style planning, Sonnet implementation with tests, simplify, /code-review --fix, docs, verify, learnings and a draft PR (or a local merge with no remote) run without further questions. Use instead of plan-build-ship to approve only the spec.
argument-hint: "<feature-or-change> [effort=low|medium|high|xhigh|max]"
disable-model-invocation: true
allowed-tools: Bash(git status *) Bash(git branch *) Bash(git rev-parse *) Bash(git symbolic-ref *) Bash(git remote *) Bash(git check-ignore *) Bash(git log *) Bash(git show *) Bash(git diff *) Bash(git add *) Bash(git commit *) Bash(git checkout *) Bash(git switch *) Bash(git push -u origin *) Bash(git merge --ff-only *) Bash(git revert --no-edit *) Bash(git restore *) Bash(gh pr create *)
---

## Context

- Intent: <intent>$ARGUMENTS</intent>
- Repo status: !`git status --porcelain || true`
- Current branch: !`git branch --show-current || true`
- Baseline SHA: !`git rev-parse --verify -q HEAD || true`
- Default branch: !`git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || echo main`
- Remotes: !`git remote || true`
- Repo root: !`git rev-parse --show-toplevel || true`

You (the main session) are the **lead**. This pipeline has one approval: the user approves
the spec at the end of Step 3, and that approval covers the whole run, delivery included.
Before it, ask whenever something is unclear. After it, never call `AskUserQuestion`, even when a
skill you invoke says to ask: decide (its Recommended option, or the one that keeps the
spec), record the decision in the journal, and go on. Why: the user reviews *what* is built; *how*
is delegated.

Steps 1-3 stay with the lead because subagents cannot use plan mode or `AskUserQuestion`.
Steps 5, 6 and 8 go to Sonnet subagents to cut cost. Each subagent starts cold, so every
brief in Steps 5-8 carries `<spec-dir>`, `<plan-file>`, `<journal-file>`, `<branch>`,
`<baseline-sha>` and `<test-command>`.

`<spec-plan-file>` is the plan-mode file (its path is given by plan mode); Steps 1-2 write
the spec there, and Step 3 copies it to `<change-dir>/spec-plan.md`. `<plan-file>` is the
implementation plan, `<change-dir>/plan.md`, written in Step 4.

Run files live in `<change-dir>` = `<Repo root>/.claude/changes/<branch-slug>/`
(`<branch-slug>`: `<branch>` with `/` replaced by `-`): `spec-plan.md`, `plan.md`,
`journal.md`
(`<journal-file>`) and `pr-body.md`. `.claude/changes/` must be git-ignored (Preflight 5
checks, Step 3 fixes); the folder stays after the run as its record and lets an interrupted
run resume. The spec itself is committed: `<spec-dir>` = `<Repo root>/specs/<branch-slug>/`,
unless the repo has its own spec layout (Step 3). `<default>` = Default branch minus its
`origin/` prefix.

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
   - Its header has no `pipeline: spec-plan-build-ship` line → another pipeline
     (`plan-build-ship`) wrote it. Ask: stop, or start fresh (delete the folder's
     files, including `.deliver-approved`).
   - It has a `## Step 11 — Deliver` section → this change already shipped. Ask:
     stop, or start fresh.
   - Otherwise a previous run was interrupted. Ask: resume (take `<baseline-sha>`,
     `<test-command>` and `<spec-dir>` from the journal header; continue after its
     last `## Step` section; the approval given then still holds) or start fresh.
     On resume, a `Step 1-3` section without the spec commit SHA means the run stopped
     inside Step 3: first write and commit the spec files from `<change-dir>/spec-plan.md`
     as Step 3 says, then go on with Step 4.
   Start fresh after a spec run that committed its spec: Step 3 overwrites the files in
   `<spec-dir>`; the new baseline already contains the old commits.
7. `effort=<level>` in the arguments → review-effort override
   (`low|medium|high|xhigh|max`). Never pick `xhigh`/`max` yourself.

## Journal

The run's shared memory, so no step re-explores what an earlier one found. Steps 1-2 keep it
in the `Codebase notes` of `<spec-plan-file>` (plan mode allows editing only that file).
Step 3 creates `<journal-file>`, seeded with those notes.

Each step appends one `## Step N — <name>` section with these headings (omit empty ones):

- **Facts** — `path:line` and what it does, verified by reading the code.
- **Decisions** — the choice and why.
- **Gotchas** — commands or environment quirks that failed, and the fix.
- **Deviations** — from the spec or the plan.
- **Open failures** — checks still failing when the step ended, with the command and the
  error. The Step 9 list is the one that counts; earlier ones show history.
- **For later steps** — what simplify, review or docs must know.

Rules for every step:

1. Read the whole journal before exploring. Trust its facts unless the code
   contradicts them; then record the correction in your own section — never
   edit an earlier one.
2. Append your section before reporting. Every later step reads the whole
   journal, so write only what one of them needs: no narration, no file dumps.

After each subagent returns, and after each `SendMessage` to one, the lead treats the report
as a claim and checks the disk: `git log <baseline-sha>..HEAD --oneline`, `git show --stat`
of each new commit, `git status --short`, `<test-command>`. Then it checks the journal
section against that and strikes through anything wrong. Why: reports arrive late or repeat
an older state.

A check that passed before a step fails after it:

- Step 5 → see Step 5.
- Step 6, 7 or 8 → undo that step's change (`git revert --no-edit <sha>` for its commits,
  `git restore <file>` for uncommitted fixes), record it under Decisions, and go on.
- Files a subagent left uncommitted → read them; commit them by path when the plan names
  them, otherwise list them under Open failures and leave them unstaged.

Lead notes outside a step (Open failures after Step 5, a stop reason) go in a bold
`**Lead note (Step N)**` block appended to the current section, never under a new `## Step`
heading: resume reads the last heading.

## Step 1 — Spec (plan mode)

Call `EnterPlanMode` unless already in plan mode. Ask with `AskUserQuestion` whenever
<intent> is ambiguous: Steps 1-2 are the last points where the user is asked anything, and a
wrong assumption here is multiplied by every later step.

Explore only as far as the spec needs: existing behavior, the API style and error format
already in use, existing screens and components. `<spec-plan-file>` holds, in this order:

1. **Approval scope** — this line, verbatim: "Approving this spec authorizes the whole run
   without further questions: implementation plan, code, tests, review fixes, docs,
   CLAUDE.md lines and project memory, then push and a draft PR (or a local fast-forward
   merge when the repo has no remote). To run unattended, choose auto-accept edits when
   approving; a command outside this skill's allowed list (the test command, for example)
   may still show a permission prompt."
2. **Context** — the problem, why the change is made, the intended outcome.
3. **Spec** — goal, users and scenarios, functional requirements, non-goals, and numbered,
   testable **acceptance criteria** (`AC-1`, `AC-2`, …): each one observable from outside
   the code, with a concrete input and expected result.
4. **API contract** — every operation the change adds or changes (endpoint, CLI command,
   public function, event): request and response shapes with types, required and optional
   fields, status or exit codes, error bodies, compatibility with existing clients. Follow
   the conventions found in exploration. No API surface → `N/A — <reason>`.
5. **UI design proposal** — screens and flows, components (reuse existing ones by name),
   states (empty, loading, error, success), copy, and an ASCII wireframe per screen. No UI →
   `N/A — <reason>`.
6. **Codebase notes** — verified facts from exploration (`path:line` + behavior), conventions
   the contract and UI follow, commands that work.
7. **Unknowns** — what exploration could not verify and what is not decided, each with the
   behavior the spec expects until then.

No implementation: no files to change, no steps, no test command, no internal design,
classes or schemas beyond the public contract. Step 4 plans all of that after approval.

## Step 2 — Spec review (Opus, still in plan mode)

Spawn `Agent` with `model: "opus"`, `subagent_type: "Plan"`:

> Review the spec at <spec-plan-file> against the codebase (baseline <baseline-sha>). It defines
> what is built, not how: do not propose an implementation. Find acceptance criteria that
> are ambiguous or not testable from outside the code, missing scenarios and error cases,
> API contract operations or fields that are missing, inconsistent with each other or with
> the API conventions already in the code, UI states or flows the proposal skips,
> implementation detail that leaked into the spec, and facts in `Codebase notes` that the
> code contradicts. Return a numbered list of proposed improvements, each with the reason
> and the exact spec change.

Edit `<spec-plan-file>` with the improvements you agree with. For an item you disagree with, or
one that changes scope or the contract, call `AskUserQuestion` showing both positions. Never
silently drop or apply a contested item.

## Step 3 — Approve

Call `ExitPlanMode`. The user approves the reviewed spec, and with it the rest of the run.
Feedback instead of approval → revise the spec, rerun Step 2 when acceptance criteria or the
contract changed, and call `ExitPlanMode` again.

`<needs-ignore>` set → before creating `<change-dir>`:

1. Append `.claude/changes/` on its own line at the end of `<Repo root>/.gitignore` (create
   the file if missing). End of file, so no earlier `!` rule overrides it.
2. Re-run `git check-ignore -q <change-dir>/journal.md`. Still not ignored → stop and report
   (a later rule, for example in a nested `.gitignore`, wins).
3. `git add .gitignore`, commit as `chore: ignore .claude/changes`.

Decide `<spec-dir>`: the repo has a spec layout (CLAUDE.md, `CONTRIBUTING.md` or an existing
`specs/` tree says where specs go) → follow it. Otherwise `<spec-dir>` =
`<Repo root>/specs/<branch-slug>/`.

Copy `<spec-plan-file>` to `<change-dir>/spec-plan.md`. Create `<journal-file>` now, before
the spec commit, so the guard hook is active and an interruption can resume. It opens with a
header:

```
baseline: <baseline-sha>
branch: <branch>
pipeline: spec-plan-build-ship
spec: <spec-dir>
test: pending
```

followed by a `## Step 1-3 — Spec` section holding the spec's `Codebase notes`.

Then write the spec files: `spec.md` (Context, Spec and Unknowns sections), plus
`api-contract.md` and `ui-design.md` only when that section is not `N/A`. Copy the approved
text; do not rephrase it. Stage the files by path, commit as `docs(spec): <topic>`, and add
the commit SHA to the `Step 1-3` section.

## Step 4 — Implementation plan (lead)

Read [references/autoplan.md](references/autoplan.md) and follow it: Explore agents, then
Plan agents, then one merged plan written to `<plan-file>` = `<change-dir>/plan.md`. It asks
nothing: forks are decided and recorded.

The change adds or edits a skill → its eval run copies are built with
`bash "${CLAUDE_PLUGIN_ROOT}/scripts/make-eval-copy.sh"`, as
[eval_isolation.md](../plan-build-ship/references/eval_isolation.md) says; put that command
in the plan's Verification.

Then replace the header's `test: pending` with `test: <test-command>` from the plan (the
header is not a step section) and append a `## Step 4 — Implementation plan` section: agent
counts (`explorers=<x> architects=<y>`), Decisions with their alternatives, Deviations from
the spec.

## Step 5 — Implement (Sonnet)

Spawn `Agent` with `name: "implementer"`, `model: "sonnet"`,
`subagent_type: "general-purpose"`:

> Implement the plan at <plan-file> on branch <branch> (baseline <baseline-sha>). The
> approved spec is in <spec-dir>: the API contract and UI design proposal there are binding
> — names, fields, status codes, error bodies, states and copy exactly as written. Never
> edit files in <spec-dir>. Read <journal-file> first and follow its rules: trust recorded
> facts, append a `## Step 5 — Implement` section (Facts, Decisions, Gotchas, Deviations,
> Open failures, For later steps) before reporting. Done = every test case in the plan
> passes with `<test-command>` and the feature meets each acceptance criterion. Commit as
> you go, staging by explicit file path. Never push. If the plan or the spec cannot be met
> as written, do the closest thing that keeps the contract, and record it as a Deviation
> instead of stopping.
> Report: commits (SHA + subject), test results, deviations, and that your journal section
> is written.

On a failed check, `SendMessage` the failures to `implementer`. Still failing after 2 rounds
→ do not ask the user: record each failing check under **Open failures** in a lead note and
go on. Step 9 decides which are still open; Delivery flags them.

## Step 6 — Simplify (Sonnet)

Spawn `Agent` with `model: "sonnet"`, `subagent_type: "general-purpose"`:

> Read <journal-file> first: keep its recorded Decisions unless you can show they are wrong.
> Do not change the public surface defined in <spec-dir>. Invoke the `simplify` skill on
> <baseline-sha>..HEAD (branch <branch>). Re-run `<test-command>`; it must pass at least as
> well as before. Commit as `refactor: ...`, staging only files you changed (skip if
> nothing changed). Never push. Append a
> `## Step 6 — Simplify` section to <journal-file> (same headings) before reporting.
> Report: commits, test results.

## Step 7 — Code review (lead)

Effort: the user override, else the plan's `Complexity` (low→`low`, medium→`medium`,
high→`high`). Invoke the `code-review` skill with `<effort> --fix` on <branch>. Do not pass
the journal to the reviewers — it would anchor them — but use it to judge their findings (a
flagged pattern may be a recorded Decision). After `--fix`, read `git diff`: restore every hunk that changes a
name, field, status code, error body or UI copy defined in <spec-dir>, and record it as not
fixed and why. Run `<test-command>`, then commit the fixes. Append a `## Step 7 — Review` section: findings fixed, findings not fixed and why.

## Step 8 — Docs (Sonnet)

Spawn `Agent` with `model: "sonnet"`, `subagent_type: "general-purpose"`:

> Read <journal-file> first; its Facts, Decisions and Deviations tell you what changed and
> why. Update `docs/`, `README.md` and `specs/` to match <baseline-sha>..HEAD. In
> <spec-dir>, change only what a recorded Deviation makes untrue, and mark it as such.
> Edit only files that exist; do not create new directories or docs unasked. Describe what
> the code does now, not history. Commit as `docs: ...`, staging only files you changed
> (skip if nothing needs updating).
> Never push. Append a `## Step 8 — Docs` section to <journal-file> before reporting.
> Report: files touched, pages checked and left unchanged, commits, anything undocumented
> that needs a decision.

Items "that need a decision" → decide them yourself and record them in the journal.

## Step 9 — Verify (lead)

A `verify` skill is listed → invoke it. Otherwise run `<test-command>` and each check in the
plan's verification section yourself. Then check the spec: each `AC-n` (which test or check
proves it), each contract operation (called or tested with the documented inputs, status
codes and errors) and each UI state that can be checked. Append a `## Step 9 — Verify`
section: what ran, the result, and **Open failures**: every check that fails now, and every
AC or contract operation that is not met. Earlier Open failures that now pass are resolved;
do not repeat them. Criteria that cannot be checked are listed under Verify, not as Open
failures.

## Step 10 — Learn (lead)

Read the whole journal and the verify result. Keep only lessons a future session in this repo
will need again:

- **CLAUDE.md** (repo root, checked in): Gotchas (command or environment quirk plus its
  fix), conventions, test/build commands that work. One line each.
- **Rule file**: a convention for one part of the tree goes to the `.claude/rules/` file
  whose `paths` match, when one exists.
- **Project memory** (`type: project`): Facts and Decisions about the current state of an
  area, following any memory rules in the user's CLAUDE.md.
- Skip anything already in CLAUDE.md or memory, one-off fixes, what the code or git history
  already shows, and the change's own history.

Before drafting a CLAUDE.md or rule line, read the rule files in `~/.claude/rules/` and
`<Repo root>/.claude/rules/` that govern how to write CLAUDE.md or instruction files, if any
exist. Why: a path-scoped rule loads only when a matching file is read, so a new CLAUDE.md is
written without it.

Do not ask: the approval covers this step. Write only the candidates you are sure a future
session needs and drop the rest: nobody reviews these lines before they load, and a wrong
line in CLAUDE.md costs every later session. Commit CLAUDE.md and rule edits as
`docs: update CLAUDE.md with <topic>`; memory files live outside the repo and are never
committed. Append a `## Step 10 — Learn` section: what was saved where, what was dropped.

## Step 11 — Deliver

No question here: the user authorized delivery in Step 3. Open failures = the list in the
Step 9 section.

Remotes empty → no PR is possible:

- Open failures → do not merge: failing code would land on the default branch with no
  review. Print `git switch <default> && git merge --ff-only <branch>` for the user, append
  the Deliver section (merge held back), then give the Final report.
- Otherwise fast-forward merge `<branch>` into the default branch
  (`git switch <default> && git merge --ff-only <branch>`). If `--ff-only` fails, report it
  and stop; never fall back to a merge commit or a rebase.

Otherwise:

1. Create the empty file `<change-dir>/.deliver-approved`, then `git push -u origin <branch>`.
   The plugin's guard hook denies a push while that file is missing.
2. Write the body to `<change-dir>/pr-body.md`: the spec's Context, links to the files in
   `<spec-dir>`, the journal's Decisions and Deviations, its Step 7 section, the verify
   result, and an **Open failures** section first when there are any. Then
   `gh pr create --draft --title "<conventional title>" --body-file <change-dir>/pr-body.md`

If `gh` is missing or auth fails, print the exact commands for the user (suggest `! <cmd>`)
and stop — do not search for workarounds.

Once the PR is created, the merge succeeds or the merge is held back, append a
`## Step 11 — Deliver` section to the journal: PR URL or merge result. Keep `<change-dir>`.

## Final report

Spec files (`<spec-dir>`), commits (`git log --oneline <baseline-sha>..HEAD`), test results,
review verdict, verify result per acceptance criterion, Decisions taken without asking,
Deviations from the spec, Open failures, the stop reason when the run stopped early, learnings saved (CLAUDE.md lines, memory files), PR
URL, merge result (or the commands to run), and the `<change-dir>` path.

## Guardrails

- No `AskUserQuestion` after Step 3. Decide, record in the journal, report in the PR.
- Never push before Step 11, and never merge before Step 11. While `<journal-file>` exists
  without a Deliver section, the plugin's hook denies `git push` without
  `.deliver-approved`, force pushes, `git add -A`, `.` or a directory, staging
  `<change-dir>`, `git commit -a`, merges and pulls without `--ff-only` and rebases. A denial
  quotes the rule: follow it, never work around it.
- The lead edits files only in Steps 1-2 (`<spec-plan-file>`), Step 3 (`.gitignore`, only the
  `.claude/changes/` line, and the files in `<spec-dir>`), Step 7 (review fixes), Step 10
  (CLAUDE.md, `.claude/rules/`, project memory) and `<change-dir>` (create after Step 3,
  `plan.md` in Step 4, curate the journal: its header, lead notes, Step 4, 7, 9, 10 and 11
  sections; PR body, `.deliver-approved`).
- The lead stages by explicit file path (not `git add -A`, `.` or a directory) and reads
  `git status --short` before each commit. Why: a file the user adds during the run would be
  committed unread.
- Never stage or commit `<change-dir>`. If its files show up in `git status`, stop: the
  ignore rule is missing.
- Use `gh`, not the GitHub MCP server.
