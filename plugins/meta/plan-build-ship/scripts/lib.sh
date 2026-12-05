#!/usr/bin/env bash
# Shared helpers for plan-build-ship hooks and monitors.

# pbs_change_dir <dir>: print <repo root>/.claude/changes/<branch-slug> for the
# repo that contains <dir>. Returns 1 outside a git repo or on a detached HEAD.
pbs_change_dir() {
  local root branch
  root=$(git -C "$1" rev-parse --show-toplevel 2>/dev/null) || return 1
  branch=$(git -C "$1" branch --show-current 2>/dev/null)
  [ -n "$branch" ] || return 1
  printf '%s/.claude/changes/%s\n' "$root" "${branch//\//-}"
}

# pbs_run_active <change-dir>: true while a run is between Step 3 and Step 10,
# meaning the journal exists and has no Deliver section yet.
pbs_run_active() {
  [ -f "$1/journal.md" ] && ! grep -q '^## Step 10 — Deliver' "$1/journal.md"
}
