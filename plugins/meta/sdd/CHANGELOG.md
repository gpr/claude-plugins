# Changelog
All notable changes to this project will be documented in this file. See [conventional commits](https://www.conventionalcommits.org/) for commit guidelines.

- - -
## sdd-0.15.2 - 2026-12-15
#### Tests
- (**sdd**) grade the eval outcomes on what each prompt asks - (1db0c06) - Claude, *Claude Opus 5.5*
- (**sdd**) score evals on outcomes both arms can pass - (7614aba) - Claude, *Claude Opus 5.5*

- - -

## sdd-0.15.1 - 2026-12-15
#### Refactoring
- (**sdd**) let the lead look up a quick triage fact itself - (58e63f4) - Claude, *Claude Opus 5.5*

- - -

## sdd-0.15.0 - 2026-12-12
#### Features
- (**sdd**) run the spec tool in-process in the mod - (34447a4) - Claude, *Claude Opus 5.5*
- (**sdd**) port the spec tool to a TypeScript engine with a Node CLI - (f2f8193) - Claude, *Claude Opus 5.5*
#### Refactoring
- (**sdd**) drop sdd.py; CI, eval fixture and docs use the TS engine - (8b520a0) - Claude, *Claude Opus 5.5*

- - -

## sdd-0.14.3 - 2026-12-08
#### Bug Fixes
- (**sdd**) add the lead section only in repos with .claude/sdd.json - (02c1724) - Claude, *Claude Opus 5.5*

- - -

## sdd-0.14.2 - 2026-12-05
#### Miscellaneous Chores
- <span style="background-color: #d73a49; color: white; padding: 2px 6px; border-radius: 3px; font-weight: bold; font-size: 0.85em;">BREAKING</span>remove the plugin-auditor plugin in favor of official plugins - (229d4e3) - Claude, *Claude Opus 5.5*

- - -

## sdd-0.14.1 - 2026-11-24
#### Performance Improvements
- (**sdd**) keep context bundles and paired calls out of the lead (#36) - (cfaa6e6) - Grégory R., *Claude Opus 5.5*, *Claude Opus 5.5*, *Claude Opus 5.5*, *Claude*
- (**sdd**) parallel close-out, resumed implementer, lighter lead context (#35) - (fd8172f) - Grégory R., *Claude Opus 5.5*, *Claude Opus 5.5*, *Claude*
#### Miscellaneous Chores
- (**release**) bump patch on refactor commits (#40) - (c6e4d9b) - Grégory R.

- - -

## sdd-0.14.0 - 2026-10-29
#### Features
- (**sdd**) add in_place mode and an end-to-end workflow eval suite (#34) - (227d59e) - Grégory R., *Claude Opus 5.5*, *Claude Opus 5.5*, *Claude Opus 5.5*, *Claude Opus 5.5*, *Claude Opus 5.5*, *Claude Opus 5.5*, *Claude Opus 5.5*, *Claude*

- - -

## sdd-0.13.0 - 2026-10-25
#### Features
- (**sdd**) generate change ids as <NNNN>-<YYMMDD>-<slug> (#33) - (65f666c) - Grégory R.

- - -

## sdd-0.12.1 - 2026-10-25
#### Bug Fixes
- (**sdd**) address code-review findings in freeze, survey, preview, sync and guard (#32) - (f207a66) - Grégory R.

- - -

## sdd-0.12.0 - 2026-10-25
#### Features
- (**sdd**) add discover and from-doc skills (#31) - (b81bcba) - Grégory R.

- - -

## sdd-0.11.0 - 2026-10-25
#### Features
- (**sdd**) contract step with TypeSpec API, CLI synopsis and UI mockup (#30) - (e422247) - Grégory R.

- - -

## sdd-0.10.1 - 2026-10-24
#### Bug Fixes
- (**sdd**) tasks template matches sequential implementers and Baseline - (cd534ac) - Claude, *Claude Opus 5.5*
- (**sdd**) verify-frozen accepts base changes only with both refs - (3150487) - Claude, *Claude Opus 5.5*
- (**sdd**) sequential implementers, lead freezes once, fix-path order - (9babff2) - Claude, *Claude Opus 5.5*
- (**sdd**) close guard bypasses - (eb50a39) - Claude, *Claude Opus 5.5*
- (**sdd**) sync against the current base, freeze the whole acceptance dir - (687d11e) - Claude, *Claude Opus 5.5*
#### Documentation
- (**sdd**) align docs with the audit fixes - (c281794) - Claude, *Claude Opus 5.5*

- - -

## sdd-0.10.0 - 2026-10-24
#### Features
- (**sdd**) support existing repos with baseline criteria, adopt and brownfield init - (9ba7e86) - Claude, *Claude Opus 5.5*
#### Refactoring
- (**sdd**) prove baseline tests, fixes may add criteria, survey by content - (9ef1812) - Claude, *Claude Opus 5.5*
- (**sdd**) harden brownfield init and baseline rules after review - (8e6e69f) - Claude, *Claude Opus 5.5*

- - -

## sdd-0.9.1 - 2026-10-24
#### Bug Fixes
- align plugin instructions with Opus 5.5 prompting guide (#27) - (fe5dee0) - Grégory R.

- - -

## sdd-0.9.0 - 2026-10-18
#### Features
- <span style="background-color: #d73a49; color: white; padding: 2px 6px; border-radius: 3px; font-weight: bold; font-size: 0.85em;">BREAKING</span>(**sdd**) generate Capability and Invariant concepts from the lintel templates (#25) - (046639f) - Grégory R.

- - -

## sdd-0.8.0 - 2026-10-17
#### Features
- (**sdd**) /sdd pane shows the active change in full, others in folding status groups - (5f7b76f) - Claude, *Claude Opus 5.5*
#### Documentation
- (**sdd**) name byStatus and activeOf in the contributing docs - (09d6534) - Claude, *Claude Opus 5.5*
- (**sdd**) describe the active change and folding status groups in the pane docs - (3ae37f3) - Claude, *Claude Opus 5.5*

- - -

## sdd-0.7.0 - 2026-10-17
#### Features
- (**sdd**) OKF bundles for specs and changes, invariants, bundle tool - (e1ee85d) - Claude, *Claude Sonnet 5.5*
#### Documentation
- (**sdd**) document the OKF layout, invariants and the bundle tool - (1f54ba7) - Claude, *Claude Sonnet 5.5*
- (**sdd**) add mermaid diagrams to the documentation bundle - (8ffdf37) - Claude, *Claude Opus 5.5*
- (**sdd**) add Diátaxis documentation as OKF v0.2 bundle - (3b7f662) - Claude, *Claude Opus 5.5*
#### Refactoring
- (**sdd**) close bundle --fix argument-order bypass, keep prose-only concepts - (118daf9) - Claude, *Claude Sonnet 5.5*

- - -

## sdd-0.6.1 - 2026-10-17
#### Bug Fixes
- (**sdd**) clearer /sdd pane, no buttons - (578b6e1) - Claude, *Claude Opus 5.5*
#### Refactoring
- (**sdd**) pane review fixes, ordering in phase.ts, /sdd check - (5e26829) - Claude, *Claude Opus 5.5*

- - -

## sdd-0.6.0 - 2026-10-17
#### Features
- (**sdd**) change dependencies, resume waits for required changes (#20) - (67fd30f) - Grégory R.

- - -

## sdd-0.5.0 - 2026-10-16
#### Features
- (**sdd**) branch, worktree and draft PR per change, resumable phase (#19) - (bbd5405) - Grégory R.
#### Performance Improvements
- pin model and effort per agent purpose - (eed7493) - Claude, *Claude Opus 5.5*

- - -

## sdd-0.4.0 - 2026-10-16
#### Features
- (**sdd**) give the workflow agents project memory (#17) - (d4f8c96) - Grégory R.

- - -

## sdd-0.3.0 - 2026-10-16
#### Features
- (**sdd**) write a fix's acceptance tests alongside its plan - (59ce04c) - Claude, *Claude Opus 5.5*

- - -

## sdd-0.2.0 - 2026-10-16
#### Features
- (**sdd**) add delta template and sdd delta-new - (d927de3) - Claude, *Claude Opus 5.5*
#### Tests
- (**sdd**) black-box unittest suite for sdd.py - (d036a08) - Claude, *Claude Opus 5.5*

- - -

Changelog generated by [cocogitto](https://github.com/cocogitto/cocogitto).