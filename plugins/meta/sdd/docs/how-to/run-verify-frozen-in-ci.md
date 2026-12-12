---
type: How-to Guide
title: Run verify-frozen and check in CI
description: Fail a pull request when its frozen acceptance tests were modified or its traceability is broken.
tags: [sdd, how-to, ci, freeze]
sources:
  - resource: ../../tools/sdd-engine.ts
  - resource: ../../README.md
generated:
  by: claude-code
  at: 2026-10-17T00:00:00Z
---

# Run verify-frozen and check in CI

The guard's Bash check is a heuristic. Hashing the acceptance dir in CI catches any change to it (a test, a helper, a new `conftest.py`), however it was made.

1. Vendor or fetch the sdd CLI: `tools/sdd.ts` and the engine it loads, `tools/sdd-engine.ts`. Two files, no dependencies, run by Node 22.18+ as they are. Pin a release tag of the plugin, e.g. copy both from `plugins/meta/sdd/tools/` at tag `sdd-<version>` into `tools/`. `check` and `verify-frozen` need nothing else (the templates are only read by commands that create files).

2. Add a job that runs, for every open change in the PR:

   ```yaml
   # .github/workflows/sdd.yml
   name: sdd
   on: pull_request
   jobs:
     frozen:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v4
           with: { fetch-depth: 0 }   # verify-frozen compares with origin/<base> and the freeze commit
         - uses: actions/setup-node@v4
           with: { node-version: '24' }   # runs the TypeScript files directly (22.18+)
         - name: verify frozen tests and traceability
           run: |
             set -e
             for d in changes/*/; do
               id=$(basename "$d")
               [ "$id" = archive ] && continue
               [ -f "$d/intent.md" ] || continue
               if [ -f "$d/frozen.json" ]; then node tools/sdd.ts verify-frozen "$id"; fi
               node tools/sdd.ts check "$id"
             done
   ```

3. What a failure looks like:

   ```
   ERROR tests/acceptance/test_greeting.py modified after freeze
   FAIL 1 frozen file(s), 1 tampered
   ```

## Notes

- Only changes that already ran `freeze` have a `frozen.json`. Before the acceptance phase, there's nothing to verify.
- `verify-frozen` accepts a file the base changed after the freeze (a merge brought it in) only when it can read `origin/<base>` and the commit recorded at freeze: hence `fetch-depth: 0`. With a shallow checkout every such file is reported as tampered.
- `check` without `--tests` passes while tasks are open. Add `--tests` only for changes whose status is `verified`, if you want CI to require full coverage before sync.
- A legitimate test change goes through a reopened spec and a new `freeze` (see [Reopen a spec](reopen-a-spec.md)), which updates `frozen.json` in the same PR.
