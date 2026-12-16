# autoplan

Plans a code change the way plan mode does, without entering plan mode:

1. **Explore** — 1..x `Explore` agents, each on its own non-overlapping scope, in parallel.
2. **Design** — 1..y `Plan` agents (architects), each with a distinct lens (minimal change,
   clean design, risk and testability), in parallel, fed a merged digest of the exploration.
3. **Synthesize** — the main session checks the cited code, merges the designs into one
   recommended approach and asks you about real forks.
4. **Write** — one plan file: Context, Approach, Files, Steps, Reuse, Verification, Unknowns.

## Install

```
/plugin install autoplan@gpr-plugins
```

## Usage

```
/autoplan:autoplan <what to plan> [explorers=N] [architects=M] [out=<path>]
```

| Option | Default | Range |
|---|---|---|
| `explorers` | sized by the lead from the scope of the change | 1-5 |
| `architects` | sized by the lead (1 unless the design has real options) | 1-3 |
| `out` | `~/.claude/plans/<slug>.md` | any path |

Values outside the range are clamped, and the clamp is reported. Each agent starts cold, so
cost grows with every agent.

The skill runs only when you type it (`disable-model-invocation: true`): one run can spawn
up to eight subagents.

## Limits

- **Read-only by instruction, not by the harness.** Plan mode blocks edits; this skill only
  tells the main session to write nothing but the plan file. The `Explore` and `Plan` agents
  have no Edit or Write tools, but they do have Bash, so their briefs restrict it to read
  commands. After each agent phase the main session compares `git status --porcelain` and
  `git diff HEAD --stat` with their values at the start, and stops if anything changed.
  That check cannot see git-ignored files or files outside the repo, and it is off outside a
  git repo. Use real plan mode when you need the guarantee.
- The skill stops at the plan. It does not implement; for plan-to-PR, use the `plan-build-ship` plugin (`/plan-build-ship:plan-build-ship`).
