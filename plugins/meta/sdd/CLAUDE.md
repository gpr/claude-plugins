# sdd

- `tools/sdd-engine.ts` is the only code that writes specs, ADR statuses, `frozen.json` or the
  archive. Keep it deterministic (no model calls) and its output terse: agents read it.
  Every behavior change gets a case in `tests/test_sdd.py`
  (`python3 -m unittest discover -s plugins/meta/sdd/tests -p 'test_*.py'`; it runs the engine
  through `tools/sdd.ts` on Node 22.18+). The engine imports nothing: the mod runs it in-process
  through `hooks/host.ts` (`$.fs`, `$.process`), and `tools/sdd.ts` runs it on node:fs. Keep its
  syntax erasable (no parameter properties, enums or namespaces) so Node can strip the types.
- `hooks/guard.ts` holds the write rules as pure functions; `hooks/register.tsx` only does
  I/O (`$.fs`, `$.process`, `$.agent.list`) and drawing. Every rule change gets a case in
  `tests/guard.test.ts` (`claude plugin test plugins/meta/sdd`).
- The guard identifies the caller from `tool.call`'s `agentId` → `$.agent.list()` type.
  Plugin agents report `sdd:<name>`; `roleOf` maps only that prefix. Renaming an agent
  file renames its role: update `ROLES` and the agent tables in README and `skills/change`.
- The main conversation is the lead because `register.tsx`'s `prompt.compose` hook appends
  the `sdd:lead` section (`LEAD`). Keep it a short router: the workflow lives in
  `skills/change`. Not an agent with `settings.json` `agent`: a plugin agent's prompt
  would replace Claude Code's whole system prompt.
- `state.json` (phase, branch, base, PR, requires, baseline) is written only by `sdd-engine.ts` (`start`,
  `checkpoint`, `set-pr`, `requires`, `finish`, `freeze`); the guard refuses other writes. `PHASES` in `sdd-engine.ts` and
  `hooks/phase.ts` list the same ids (plus `done`): change both, and `PHASE_STATUSES`
  and the step names in `skills/change`, together. The git and `gh` calls stay in `sdd-engine.ts`
  (deterministic, tested against a real bare origin with a fake `gh` in `tests/test_sdd.py`).
  `baseline-tree` creates the base worktree for the Baseline re-run, but the agents run the
  test commands: sdd-engine.ts never runs `acceptance_cmd` or `unit_cmd`.
- `hooks/phase.ts` maps a change (status, tasks, running agents) to a phase of
  `skills/change`, as pure functions tested in `tests/phase.test.ts`. A new step or
  status in the workflow changes `PHASES`/`phaseOf` and their tests together.
- Every workflow agent has `memory: project`. Claude Code names the directory after the
  agent type with every character but `[a-zA-Z0-9_-]` folded to `-` (`.claude/agent-memory/sdd-planner/`);
  `memoryDirs` in guard.ts is the only `.claude/` exception for subagents. An agent added
  or renamed keeps its `memory:` line and its role-specific Memory section.
- Guard failure policy: refuse for subagents, allow for the lead (`.catch` in register.tsx).
  An `agentId` that `$.agent.list()` does not know throws in `roleFor`, so it takes that path.
- The status rule compares front matter before and after the write (`applyEdit`,
  `statusChanged`); register.tsx reads the file only when `statusMatters`.
- `sync` and `finish` merge `origin/<base>` into a started change first (`base_moved`,
  `bring_in_base`), and a CapabilityDelta merge never touches `generated.at`: together with
  the `merge=union` lines `init` writes for the logs, that keeps concurrent changes
  mergeable in git. `freeze` is lead-only and hashes the whole acceptance dir
  (`frozen.json` v2); `verify-frozen` accepts only what a base merge brought in.
- A `<change>` argument is an id, never a path: `change_dir` validates it.
- The `sdd` tool's per-subcommand roles live in `SDD_RULES` (guard.ts) and are restated in
  the tool description and README. Change all three together.
- Agents call `mcp__sdd__sdd`, never `node .../sdd.ts`; the guard refuses the latter
  for subagents.
- File formats (Capability and Invariant concepts, CapabilityDelta sections, `<!-- base: -->`,
  citations, task lines, the OKF layout and index/log format of `specs/`, `adrs/` and
  `changes/<id>/`) are parsed by `sdd-engine.ts` and described in `skills/formats/SKILL.md` and
  `docs/reference/file-formats.md`. Change them together. The Capability, Invariant and ADR
  templates in `skills/change/templates/*.md.tmpl` are copies of lintel's
  (`specs/.templates/`, `adrs/.templates/`), except that capability.md.tmpl says how a test
  cites a criterion (comment or docstring, not the name) and when to add a Baseline line:
  keep the section names `sdd-engine.ts` checks in step.
- Contract files (`changes/<id>/contracts/{api,cli,ui}/`, living in `contracts_dir`) are checked by
  `check_contracts`, not by the OKF bundle checks; a file is the unit, carried with a `base:` line from
  `contract-stub` and promoted whole by `sync`. `SURFACES` in `sdd-engine.ts` and `guard.ts` list the same
  kinds. sdd-engine.ts never runs `contract_cmd`.
- `build_indexes` mirrors `okf index` (okf-core `index.rs`) byte for byte, dot-directories
  aside; `TestSync.test_synced_bundles_are_okf_conformant` diffs them when `okf` is on PATH.
- `sdd-engine.ts bundle` (`bundle_check`, `check_specs`, `check_adrs`, `check_change`) is the one
  validator of the OKF layout; `collect` (`sdd check`) and `sync` call it, and the `bundle` mod tool in
  `register.tsx` wraps it with `checkBundle` (guard.ts). A new layout rule is a check there
  plus, if repairable, a fixer, with a case in `TestBundle`; fixes must stay idempotent.
- `docs/` is an OKF v0.2 bundle (Diátaxis). Each "change together" set above also has a
  page in `docs/reference/`; `docs/contributing/keep-in-sync.md` maps them. Update it in the
  same commit and add a dated entry to `docs/log.md`.
