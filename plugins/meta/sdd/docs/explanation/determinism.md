---
type: Explanation
title: Why sdd-engine.ts exists
description: Why spec merging, conflict detection, traceability and test freezing live in a deterministic script instead of in agent prompts.
tags: [sdd, explanation, determinism, sync, traceability]
sources:
  - resource: ../../tools/sdd-engine.ts
  - resource: ../../tests/test_sdd.py
  - resource: ../../README.md
generated:
  by: claude-code
  at: 2026-10-18T00:00:00Z
---

# Why sdd-engine.ts exists

A language model is good at writing a requirement. It is bad at copying one exactly: it rephrases, drops a clause, or reorders criteria. In a workflow where the spec is the contract, a silent paraphrase is a bug nobody reviewed. So every operation that must be exact is done by `tools/sdd-engine.ts`, a plain TypeScript module with no model calls (the mod runs it in-process), and agents only read its terse output.

## Sync merges by id, never by prose

`sdd sync` writes each new concept as it was approved and merges each CapabilityDelta by unit: MODIFIED replaces the whole criterion with the delta's text, RETIRED keeps only its heading and the reason (so the id is never reused), ADDED inserts it, SECTIONS replace whole sections, and then the criteria are sorted by id; the indexes and `specs/log.md` are regenerated. Nothing is summarised or rewritten. The text you approved at Gate 1 is the text that lands in `specs/`.

## Base hashes turn races into conflicts

Two open changes may modify the same criterion. When the spec-author runs `delta-stub`, the script copies the living criterion (or section, or invariant) and records an 8-character hash of it as `<!-- base: ... -->`. If another change syncs first and edits that unit, the hashes differ, and `sdd check` and `sdd sync` fail with:

```
ERROR changes/polite-greeting/specs/capabilities/greeting.md capabilities/greeting#AC-01: CONFLICT base f1452e6a != current 59e67d47 (living spec changed since this delta was written)
```

```mermaid
sequenceDiagram
    participant A as change A
    participant S as specs/greet/greeting.md
    participant B as change B
    A->>S: delta-stub greeting#AC-01
    S-->>A: copy + base f1452e6a
    B->>S: delta-stub greeting#AC-01
    S-->>B: copy + base f1452e6a
    A->>S: sync (base matches), PR merged into main
    Note over S: AC-01 now hashes 59e67d47 on main
    B->>S: sync: merges origin/main in first, then checks
    S-->>B: CONFLICT base f1452e6a != current 59e67d47
    Note over B: re-stub, re-edit, Gate 1 for that criterion
```

Without this, the second sync would silently overwrite the first change's work. The hash ignores trailing whitespace, so reformatting alone is not a conflict. Agents are told never to edit a hash: a conflict is real information, and the fix is to re-stub and re-review that unit. Units are small on purpose: two changes that touch different criteria of one capability do not conflict.

Each change lives on its own branch, so "syncs first" has to mean "merged into the base first": a branch cut before the other change merged still holds the old living spec. That's why `sync` begins by merging `origin/<base>` into the change's branch when the base has moved, and only then compares the hashes. Two things keep independent changes from colliding in git afterwards: merging a CapabilityDelta leaves the capability's `generated.at` alone, and `sdd init` marks `specs/log.md` and `adrs/log.md` `merge=union` in `.gitattributes`.

One window remains: both changes sync before either is merged, while both PRs are in review. If they edited the same unit, git sees it when the second branch takes the base in, at `finish` (or on the PR). That is a real conflict, and it is resolved by hand: see [Conflict after sync](../how-to/resolve-sync-conflict.md#conflict-after-sync).

## Traceability is checked, not hoped for

`sdd check` fails when a criterion has no Given/When/Then, no test task or no implementation task, an invariant has no check or no test task, or anything points at a criterion, invariant, ADR or task that doesn't exist. `check --tests` adds that every one has an acceptance test citing it and every task is ticked. Gate 2 can be automatic because of this. "Is everything covered?" is a question with a mechanical answer, so nobody has to judge it.

## Freezing makes "don't touch the tests" verifiable

`sdd freeze`, run by the lead once the batch of test tasks is back, records sha256 hashes of every file in the acceptance dir: the tests, and the helpers and fixtures they rely on (a changed `conftest.py` can neuter a test as well as an edit to the test itself). It also records the base commit. `sdd verify-frozen` compares them again and reports a file modified, deleted or added since. A difference counts as tampering unless a merge of the base brought it in: the file must be exactly as `origin/<base>` has it, and the base must have changed it since the recorded commit. The guard already refuses implementer writes to the tests, but it inspects tool calls heuristically. The hash check doesn't care how a file was changed, so a tampered test is a hard FAIL for the verifier, and CI can run the same check.

## Context bundles are computed, not chosen

`sdd context` assembles each agent's input from the files: the criteria and invariants a task cites, the ADR Decision paragraphs, and the plan's Contracts or the whole plan. An agent therefore can't receive a stale or paraphrased copy of the requirement it works on. See [Context bundles](context-bundles.md).

## Git and gh calls are scripted too

Branch, worktree, commit, push, PR creation, dependency checks and the base merge all live in `sdd-engine.ts`. They are tested against a real bare `origin` with a fake `gh`. A phase is recorded only together with a commit and a push, so the stored state never gets ahead of what is on the remote.

## Terse on purpose

The output is read by agents, whose context is the scarce resource. One fact per line, `ERROR` lines that name the file and the fix, and a one-line `OK|FAIL` summary.
