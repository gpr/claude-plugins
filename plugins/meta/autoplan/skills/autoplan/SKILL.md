---
name: autoplan
description: Plans a code change the way plan mode does, without entering plan mode — up to 5 Explore agents map non-overlapping parts of the code, up to 3 Plan agents design it from distinct lenses, and the main session merges them into one plan file. Writes only the plan file; does not implement.
argument-hint: "<what to plan> [explorers=N] [architects=M] [out=<path>]"
disable-model-invocation: true
allowed-tools: Bash(git rev-parse *) Bash(git status *) Bash(git diff *) Bash(echo "$HOME/.claude/plans")
---

## Context

- Request: <request>$ARGUMENTS</request>
- In git repo: !`git rev-parse --is-inside-work-tree 2>/dev/null || true`
- Repo root: !`git rev-parse --show-toplevel 2>/dev/null || pwd`
- Repo status: !`git status --porcelain 2>/dev/null || true`
- Repo diff: !`git diff HEAD --stat 2>/dev/null || true`
- Plans dir: !`echo "$HOME/.claude/plans"`

You (the main session) are the **lead**. You plan; you do not implement. Plan mode is
not active, so nothing but these instructions keeps this run read-only: the only file
you write is `<out>`. Subagents cannot ask the user, so every question goes through you
with `AskUserQuestion`.

## Step 0 — Parse

From <request>, take out the options; the rest is `<intent>`.

- `explorers=N` → `<x>`, clamped to 1..5. Absent → you size it in Step 2.
- `architects=M` → `<y>`, clamped to 1..3. Absent → you size it in Step 3.
- A non-integer value → ignore that option and say so.
- `out=<path>` → `<out>`; a relative path resolves against Repo root. Absent →
  `<Plans dir>/<slug>.md`, `<slug>` = 3-6 kebab-case words from `<intent>` (the default
  location of built-in plan mode, so the repo stays clean).
- An existing file at `<out>` → ask: overwrite, or write next to it with a `-2` suffix
  before the extension.

Say the clamp when you apply one (`explorers=9 → 5`). Why the caps: each agent starts
cold and re-reads the code, so cost grows with every agent while overlap grows faster
than coverage.

Empty `<intent>` → ask what to plan with `AskUserQuestion`, then continue.

## Step 1 — Understand

Read what the request names (files, errors, paths). Which part to change and what
counts as done are the user's choice, not a code fact: if `<intent>` leaves them open,
ask with `AskUserQuestion` now, even when exploring could list the candidates. Glance at
the top-level layout first (Glob or `ls`) so the question offers concrete options. A
wrong assumption here is paid for by every agent after it. Do not ask how the code
works; the explorers find that.

Fold the answers into `<intent>` (for example "make it faster" → "cut the p95 latency
of services/search queries"). Every brief below uses that version.

## Step 2 — Explore (`<x>` Explore agents, in parallel)

Size `<x>` when not given:

- 1 — the change lives in known files or one module, including its tests.
- 2-3 — it spans a few areas (for example API + UI + tests), or the entry point is unknown.
- 4-5 — only for cross-cutting changes (a rename across packages, a shared contract).

Split the work into `<x>` scopes that do not overlap: directories, layers or concerns.
Two agents reading the same files is waste. A given `<x>` is honored: with fewer
natural scopes than `<x>`, split by concern instead (implementation, callers and
config, tests). Spawn all `<x>` agents in **one message**, each with
`subagent_type: "Explore"`:

> Context: we are planning `<intent>`. Your scope: `<scope>` — stay inside it unless a
> reference leads out, then follow it only as far as needed. Question: `<what this scope
> must answer>`. Thoroughness: `<"very thorough" when <x> = 1 and the entry point is
> unknown, otherwise "medium">`.
> Read-only: do not create or edit files; use Bash only for read commands (`ls`,
> `git log`, `git grep`, …), never installs, builds or writes.
> The lead merges your report with the other explorers' reports, so return facts,
> not narration, under these headings:
> - **Facts** — `path:line` and what it does, verified by reading the code.
> - **Conventions** — patterns the change must follow, with one example path each.
> - **Reuse** — existing functions or utilities the change should call, with paths.
> - **Tests** — where tests for this area live and the command that runs them.
> - **Unknowns** — what you could not verify.

When they return, run the change check (see Guardrails). Then merge the reports into
one `<digest>`: drop duplicates, keep `path:line`, and mark facts that conflict between
reports. Read a file yourself only to settle a conflict or fill a gap the plan depends on.

## Step 3 — Design (`<y>` Plan agents, in parallel)

Size `<y>` when not given: 1 for a clear change with one obvious shape; 2-3 when the
design has real options (a new abstraction or not, where the logic lives, a migration
strategy).

With `<y>` = 1 the lens is "balanced — weigh diff size, design quality and risk". With
`<y>` > 1, give each agent a different lens that fits the task, for example:

- **minimal change** — the smallest diff that meets the intent, reusing what exists;
- **clean design** — the shape the code should have, even if the diff is larger;
- **risk and testability** — failure modes, migration or rollback, what the tests must prove.

Spawn all `<y>` agents in **one message**, each with `subagent_type: "Plan"`:

> Design an implementation plan for `<intent>`. Lens: `<lens>`. What exploration found
> (trust it unless the code contradicts it; say so if it does): `<digest>`.
> Read-only: do not create or edit files; use Bash only for read commands (`ls`,
> `git log`, `git grep`, …), never installs, builds or writes.
> The lead compares your plan side by side with the other architects', so keep it
> compact. Return: approach (why this shape), files to change, ordered steps,
> existing code to reuse with paths, trade-offs, risks, how to verify the change end to
> end, and **Decisions** — choices the user may want to make (scope, public interface,
> data shape), each with your pick and the alternative.

Pass `<digest>`, not the raw reports: the architects need the facts, not five versions
of them. When they return, run the change check again.

## Step 4 — Synthesize

Agent reports are claims. Check that every file the plan changes and every function it
reuses exists (Grep or Glob); read the critical ones and confirm they do what the plans
say.

Merge the designs into **one** recommended approach. Where the designs agree, take it.
Where they differ only in quality, pick the better one and give the reason in one line
under **Approach**. Where they differ on scope, a public interface or data shape, the
user decides: call `AskUserQuestion` with each position as an option (mark yours
"(Recommended)"). Never pick such a fork silently. The same applies to every item under
**Decisions**, even with `<y>` = 1.

## Step 5 — Write the plan

Write `<out>` with these sections:

- **Context** — the problem, why the change is made, the intended outcome.
- **Approach** — the recommended approach only, with the reason for each choice made
  between designs.
- **Files** — critical files to create or change. For an edit repeated across many
  files, describe the pattern once and list a few representative paths.
- **Steps** — ordered and concrete.
- **Reuse** — existing functions and utilities to call, with paths.
- **Verification** — commands to run and checks that prove the change works end to end.
- **Unknowns** — what exploration could not verify or the user did not decide, and how
  the code should behave until then.

Plan mode pre-approves its plan file and this skill does not, so writing under Plans dir
may show a permission prompt; if the write is refused, put the whole plan in your reply
instead so it is not lost. Keep the plan short enough to scan and precise enough to
execute. Then reply with a short summary, the agent counts used
(`explorers=<x> architects=<y>`) and the path of `<out>`, and stop. Do not start
implementing, even if the next step looks obvious: the user approves the plan first.

## Guardrails

- The lead writes only `<out>`. No other file edits, no commits, no installs, no Bash
  that changes state.
- **Change check**, after Step 2 and after Step 3: run `git status --porcelain` and
  `git diff HEAD --stat`; they must match Repo status and Repo diff. The diff stat
  catches a further edit to a file that already had uncommitted changes, which the
  status line alone does not show. Any difference → stop, tell the user which files
  changed, and do not write `<out>`. The check cannot see git-ignored files or files
  outside the repo.
- In git repo is not `true` → there is nothing to compare against: skip the change
  check and tell the user once that it is off for this run.
- Questions go to the user through `AskUserQuestion`, never inside a subagent brief.
