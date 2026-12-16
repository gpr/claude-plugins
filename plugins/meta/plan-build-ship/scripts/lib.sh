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

# pbs_delivered <change-dir>: true once the journal has a Deliver section
# (Step 10 in plan-build-ship, Step 11 in spec-plan-build-ship).
pbs_delivered() {
  grep -Eq '^## Step [0-9]+ — Deliver' "$1/journal.md" 2>/dev/null
}

# pbs_run_active <change-dir>: true while a run is between its approval and
# its Deliver step, meaning the journal exists and has no Deliver section yet.
pbs_run_active() {
  [ -f "$1/journal.md" ] && ! pbs_delivered "$1"
}
