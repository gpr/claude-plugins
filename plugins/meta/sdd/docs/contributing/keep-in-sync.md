---
type: Reference
title: Things that must change together
description: The sets of files that restate the same fact in the sdd plugin, so a change to one must update the others in the same commit.
tags: [sdd, contributing, maintenance]
sources:
  - resource: ../../CLAUDE.md
  - resource: ../../hooks/guard.ts
  - resource: ../../hooks/phase.ts
  - resource: ../../hooks/register.tsx
  - resource: ../../tools/sdd-engine.ts
generated:
  by: claude-code
  at: 2026-10-18T00:00:00Z
---

# Things that must change together

| When you change | Also update |
|---|---|
| Phase ids | `PHASES` in `tools/sdd-engine.ts` and `hooks/phase.ts` (sdd-engine.ts adds `done`), `PHASE_STATUSES` and `PHASE_STEPS` in `sdd-engine.ts`, step names in `skills/change/SKILL.md`, `tests/phase.test.ts`, [Phases and states](../reference/phases-and-states.md) |
| A change `size` (`change`, `fix`, `baseline`) | `SIZES` and the size rules in `collect` (`sdd-engine.ts`), `phasesOf` in `hooks/phase.ts`, `skills/change` (triage, Adopt, fix with a criterion), `agents/spec-author.md`, `skills/formats`, the intent template, [File formats](../reference/file-formats.md#intentmd), [Phases and states](../reference/phases-and-states.md) |
| The Baseline proof (`freeze` record, `baseline-tree`) | `freeze_baseline` / `cmd_baseline_tree` in `sdd-engine.ts`, `SDD_RULES` and `TOOL_DESCRIPTION`, `agents/verifier.md`, `agents/acceptance-tester.md`, `skills/change` (step 9), [sdd subcommands](../reference/cli.md) |
| A workflow step or a status | `PHASES` / `phaseOf` and their tests, `STATUSES` in `sdd-engine.ts`, `skills/change`, [Phases and states](../reference/phases-and-states.md) |
| Which role may run an `sdd` subcommand | `SDD_RULES` in `hooks/guard.ts`, `TOOL_DESCRIPTION` in `hooks/register.tsx`, the README, `tests/guard.test.ts`, [sdd tool roles](../reference/sdd-tool-roles.md) |
| A new `sdd` subcommand (`bundle` included) | `COMMANDS` and the docstring in `sdd-engine.ts`, `MUTATING` in `register.tsx` if it writes, `SDD_RULES` if restricted (`checkBundle` for `bundle`), `TOOL_DESCRIPTION` (and `BUNDLE_DESCRIPTION`), `tests/test_sdd.py`, [sdd subcommands](../reference/cli.md) |
| A guard rule | `hooks/guard.ts`, a case in `tests/guard.test.ts`, the README's guard list, [Guard rules](../reference/guard-rules.md) |
| What `freeze` covers or `frozen.json`'s format | `acceptance_files` / `frozen_set` / `cmd_freeze` / `cmd_verify_frozen` in `sdd-engine.ts`, `TestFreeze` and `TestFreezeAcrossBase`, step 6 of `skills/change`, `agents/acceptance-tester.md`, the README's Determinism section, [File formats](../reference/file-formats.md#frozenjson), [sdd subcommands](../reference/cli.md), [Run verify-frozen in CI](../how-to/run-verify-frozen-in-ci.md), [Why sdd-engine.ts exists](../explanation/determinism.md) |
| How `sync` and `finish` take the base in, or what keeps concurrent changes mergeable (`generated.at`, the `.gitattributes` lines) | `base_moved` / `bring_in_base` / `cmd_sync` / `cmd_finish` / `apply_delta` / `union_lines` in `sdd-engine.ts`, `TestSyncAcrossBranches`, step 8 of `skills/change`, the README (Branches, Determinism, Known limits), [sdd subcommands](../reference/cli.md), [Why sdd-engine.ts exists](../explanation/determinism.md), [Resolve a spec conflict](../how-to/resolve-sync-conflict.md), [Install and configure](../how-to/install-and-configure.md) |
| A skill's name or routing (`discover`, `from-doc`, `change`) | `LEAD` in `register.tsx`, the README table, [Slash commands](../reference/slash-commands.md), `skills/change` (Adopt, step 2.2) where it hands over, the how-tos that name it |
| An agent file name | its role in `ROLES` (`guard.ts`), the agent tables in the README and `skills/change`, its memory dir name, [Workflow agents](../reference/agents.md) |
| An agent's tools, model or job | the agent file, [Workflow agents](../reference/agents.md) |
| A file format (Capability, Invariant, CapabilityDelta section, base marker, citation, task line, index or log) | the parser in `sdd-engine.ts`, `skills/formats/SKILL.md`, the templates, `tests/test_sdd.py`, [File formats](../reference/file-formats.md) |
| The OKF layout or a bundle check (concept paths, front matter, indexes, `log.md`, the `bundle` fixers, the `bundle` tool roles) | `check_specs` / `check_adrs` / `check_change` / `build_indexes` / `append_log` in `sdd-engine.ts`, `checkBundle` in `guard.ts`, `BUNDLE_DESCRIPTION` in `register.tsx`, `skills/formats/SKILL.md`, the templates, `agents/spec-author.md`, the README section "Capabilities, invariants and OKF bundles", `TestBundle` in `tests/test_sdd.py`, [OKF bundles](../reference/bundles.md), [File formats](../reference/file-formats.md), [Repository layout](../reference/repo-layout.md) |
| Contract files (kinds, suffixes, CLI sections, base line, `surface`, `retire_contracts`, `contracts_dir`) | `SURFACES` / `CLI_SECTIONS` / `CONTRACT_BASE_RE` / `check_contracts` / `cmd_contract_stub` / `cmd_contract_diff` / `cmd_contract_preview` / `context_contract` / `cmd_sync` in `sdd-engine.ts`, `SURFACES` / `isLivingContract` in `guard.ts`, `phasesOf` / `phaseOf` (`surface`, `contracts`) in `phase.ts`, `types/index.d.ts`, the templates in `skills/change/templates/contracts/` and `intent.md`, `skills/formats`, `skills/change` (steps 2.4, 3, 8.4, 9), `agents/contract-designer.md` and the agents that read contracts, `TestContracts`, [File formats](../reference/file-formats.md#contract-files), [sdd subcommands](../reference/cli.md), [Guard rules](../reference/guard-rules.md) |
| The change id format (`<NNNN>-<YYMMDD>-<slug>`, how the number is chosen) | `SLUG_RE` / `GENERATED_ID_RE` / `taken_numbers` / `new_change_id` / `cmd_start` in `sdd-engine.ts`, `TestStart`, `TOOL_DESCRIPTION`, `skills/change` (Branch section, step 2.1), `skills/from-doc` (steps 2-4), the README (Branches), [sdd subcommands](../reference/cli.md), [Repository layout](../reference/repo-layout.md) |
| `state.json` fields or its writers | `sdd-engine.ts`, `types/index.d.ts`, the guard's `state.json` message, [Phases and states](../reference/phases-and-states.md#statejson) |
| A config key | `CFG` in `sdd-engine.ts`, `Cfg`/`DEFAULT_CFG` in `guard.ts` if the guard needs it, [Configuration](../reference/configuration.md) |
| Band or pane content | `register.tsx`, `tests/mod.test.tsx`, the README, [Slash commands, band and panes](../reference/slash-commands.md) |

## Invariants

- `tools/sdd-engine.ts` is the only code that writes specs, ADR statuses, `frozen.json`, `state.json` or the archive. It stays deterministic, with no model calls, and keeps its output terse.
- Agents call `mcp__sdd__sdd`, never `node .../sdd.ts`.
- The guard identifies the caller from `tool.call`'s `agentId` → `$.agent.list()` type, and maps only the `sdd:` prefix.
- Guard failure policy: refuse for subagents, allow for the lead.
- The lead is a `prompt.compose` section (`LEAD`), not a `settings.json` agent: a plugin agent's prompt would replace Claude Code's whole system prompt. Keep it a short router.
- Every workflow agent keeps its `memory: project` line and its role-specific Memory section. `memoryDirs` is the only `.claude/` exception for subagents.

Source of these rules: the plugin's `CLAUDE.md`.
