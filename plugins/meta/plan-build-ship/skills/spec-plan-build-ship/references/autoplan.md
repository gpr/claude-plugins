# Implementation plan, autoplan-style (non-interactive)

Read this in Step 4. It is an adapted copy of the `autoplan` skill (plugin `autoplan` 0.1.0,
`skills/autoplan/SKILL.md`, Steps 2-5). That skill cannot be called from here: it sets
`disable-model-invocation: true`, asks the user about design forks and stops for approval.
This copy asks nothing and returns to the pipeline. When autoplan changes, update this file.

Inputs, from SKILL.md: `<spec-dir>`, `<change-dir>`, `<journal-file>`, `<branch>`,
`<baseline-sha>`. Output: `<change-dir>/plan.md` (`<plan-file>`).

The approved spec is `<spec-dir>/spec.md`, plus `api-contract.md` and `ui-design.md` when
they exist. The user already answered what to build and what counts as
done, so do not ask; an open point the spec left goes under **Unknowns**.

## Change check

Before Step A, record `git status --porcelain` and `git diff HEAD --stat`. Run them again
after Step A and after Step B. Any difference means an agent wrote a file the read-only
brief forbids: stop the run, record the files in a lead note appended to the
`## Step 1-3 — Spec` section (no new `## Step` heading, so a resume reruns Step 4), change
nothing yourself, and give the Final report with the stop reason. Why: implementing on top of unknown edits would commit them unread.
The check cannot see git-ignored files (the run folder is one) or files outside the repo.

## Step A — Explore (`<x>` Explore agents, in parallel)

Size `<x>`:

- 1 — the change lives in known files or one module, including its tests.
- 2-3 — it spans a few areas (for example API + UI + tests), or the entry point is unknown.
- 4-5 — only for cross-cutting changes (a rename across packages, a shared contract).

Why the cap: each agent starts cold and re-reads the code, so cost grows with every agent
while overlap grows faster than coverage. The journal's Codebase notes already hold facts:
pass them, so the explorers do not re-find them.

Split the work into `<x>` scopes that do not overlap: directories, layers or concerns. Two
agents reading the same files is waste. Spawn all `<x>` agents in **one message**, each with
`subagent_type: "Explore"`:

> Context: we are planning the implementation of the approved spec at `<spec-dir>`. Read it
> first. Known facts (trust them unless the code contradicts them; say so if it does):
> `<Codebase notes from the journal>`. Your scope: `<scope>` — stay inside it unless a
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

When they return, run the change check. Merge the reports into one `<digest>`: drop
duplicates, keep `path:line`, and mark facts that conflict between reports. Read a file
yourself only to settle a conflict or fill a gap the plan depends on.

## Step B — Design (`<y>` Plan agents, in parallel)

Size `<y>`: 1 for a clear change with one obvious shape; 2-3 when the design has real options
(a new abstraction or not, where the logic lives, a migration strategy).

With `<y>` = 1 the lens is "balanced — weigh diff size, design quality and risk". With
`<y>` > 1, give each agent a different lens that fits the task, for example:

- **minimal change** — the smallest diff that meets the spec, reusing what exists;
- **clean design** — the shape the code should have, even if the diff is larger;
- **risk and testability** — failure modes, migration or rollback, what the tests must prove.

Spawn all `<y>` agents in **one message**, each with `subagent_type: "Plan"`:

> Design an implementation plan for the approved spec at `<spec-dir>`. The spec, its
> acceptance criteria (AC-n), the API contract and the UI design proposal are fixed: design
> within them, and name any point where they cannot be met as written. Lens: `<lens>`. What
> exploration found (trust it unless the code contradicts it; say so if it does):
> `<digest>`.
> Read-only: do not create or edit files; use Bash only for read commands (`ls`,
> `git log`, `git grep`, …), never installs, builds or writes.
> The lead compares your plan side by side with the other architects', so keep it
> compact. Return: approach (why this shape), files to change, ordered steps,
> existing code to reuse with paths, tests (at least one per AC-n; one per contract
> operation when there is a contract) and the command that runs them, trade-offs, risks,
> how to verify the change end to end, and **Decisions** — choices left open (internal
> structure, naming, data layout), each with your pick and the alternative.

Pass `<digest>`, not the raw reports. When they return, run the change check again.

## Step C — Synthesize

Agent reports are claims. Check that every file the plan changes and every function it reuses
exists (Grep or Glob); read the critical ones and confirm they do what the plans say.

Merge the designs into **one** recommended approach. Where the designs agree, take it. Where
they differ, nobody is asked: the user approved the spec and delegated the rest. Pick the
option that meets the spec with the smallest risk, and record it under **Decisions** with the
alternative and a one-line reason. Same for every item the architects listed under Decisions.

An option that would change the spec (scope, a contract field, a UI flow) is never picked
over one that keeps it. When no option can meet the spec as written, pick the closest, and
record it as a **Deviation**: what in the spec cannot hold, why, and what the code does
instead. Deviations go into the PR body.

## Step D — Write the plan

Write `<plan-file>` with these sections:

- **Context** — one paragraph and a link to `<spec-dir>`; do not copy the spec.
- `Complexity: low|medium|high` (by scope and risk) and `Test command: <cmd>`.
- **Approach** — the chosen approach, with the reason for each choice made between designs.
- **Files** — critical files to create or change. For an edit repeated across many files,
  describe the pattern once and list a few representative paths.
- **Steps** — ordered and concrete. Only the code change: branch, merge and delivery belong
  to the pipeline.
- **Tests** — the cases that define done: at least one per AC-n (cite it), one per contract
  operation, and the UI states the proposal lists when they are testable.
- **Reuse** — existing functions and utilities to call, with paths.
- **Verification** — commands to run and checks that prove the change works end to end.
- **Decisions** and **Deviations** — as recorded in Step C.
- **Unknowns** — what exploration could not verify, and how the code behaves until then (fail
  loudly, no guess).

The change adds or edits a skill → its tests are eval cases run with and without the skill;
SKILL.md Step 4 gives the command that builds the run copies.

Then return to SKILL.md Step 4. Do not stop or wait for approval.

## Rules

- Writes only `<plan-file>` (and the stop note above). No other file edits, no commits, no installs, no Bash that
  changes state.
- No `AskUserQuestion`, in this file or in a brief.
