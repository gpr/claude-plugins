#!/usr/bin/env bash
# PreToolUse(Bash) guard for plan-build-ship and spec-plan-build-ship. While a run is active in the
# current repo and branch, deny the git commands the skill's Guardrails forbid.
# Outside a run it allows everything. It is a heuristic on the command text,
# not a sandbox.
set -u
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=scripts/lib.sh
. "$here/lib.sh"

input=$(cat)
cmd=$(jq -r '.tool_input.command // empty' <<<"$input")
cwd=$(jq -r '.cwd // empty' <<<"$input")
[ -n "$cmd" ] && [ -n "$cwd" ] || exit 0

change_dir=$(pbs_change_dir "$cwd") || exit 0
pbs_run_active "$change_dir" || exit 0

deny() {
  jq -n --arg r "[plan-build-ship] $1" \
    '{hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: $r}}'
  exit 0
}

# Check each simple command separately.
segments=$(sed -E 's/(\&\&|\|\||;|\|)/\n/g' <<<"$cmd")
while IFS= read -r seg; do
  read -r -a w <<<"$seg" || true
  [ "${#w[@]}" -gt 0 ] || continue
  # Skip leading VAR=value assignments.
  i=0
  while [ "$i" -lt "${#w[@]}" ] && [[ ${w[$i]} == *=* ]]; do i=$((i + 1)); done
  [ "${w[$i]:-}" = git ] || continue
  i=$((i + 1))
  # Skip git global options (-C <dir>, -c <k=v>, --no-pager, ...).
  dir="$cwd"
  while [ "$i" -lt "${#w[@]}" ] && [[ ${w[$i]} == -* ]]; do
    case "${w[$i]}" in
      -C) dir="${w[$((i + 1))]:-$cwd}"; [[ $dir == /* ]] || dir="$cwd/$dir"; i=$((i + 2)) ;;
      -c) i=$((i + 2)) ;;
      *) i=$((i + 1)) ;;
    esac
  done
  sub="${w[$i]:-}"
  args=("${w[@]:$((i + 1))}")
  # Bash 3.2 (macOS /bin/bash) treats "${args[@]}" on an empty array as unset under set -u.
  [ "${#args[@]}" -gt 0 ] || args=("")
  case "$sub" in
    push)
      for a in "${args[@]}"; do
        case "$a" in
          -f | --force | --force-with-lease* | --force-if-includes | +* | -f* | -[!-]*f*)
            deny "force push is never part of a run." ;;
        esac
      done
      [ -f "$change_dir/.deliver-approved" ] ||
        deny "git push before the Deliver step's go-ahead. plan-build-ship: confirm with AskUserQuestion first (spec-plan-build-ship: the spec approval already covers it). Then create $change_dir/.deliver-approved and push."
      ;;
    add)
      for a in "${args[@]}"; do
        case "$a" in
          -A | --all | -u | --update | . | ./ | :/ | '*' | -p | --patch | -i | --interactive | -[Aupi]* | -[!-]*[Aupi]*)
            deny "git add with $a. Stage by explicit file path and read git status --short first." ;;
          -*) continue ;;
        esac
        [ -n "$a" ] || continue
        [[ $a == /* ]] && p="$a" || p="$dir/$a"
        [ -d "$p" ] && deny "git add of a directory ($a). Stage by explicit file path."
        case "$p" in
          */.claude/changes/*) deny "staging $a: never stage or commit the run folder .claude/changes/." ;;
        esac
      done
      ;;
    commit)
      for a in "${args[@]}"; do
        case "$a" in
          --all | -a* | -[!-]*a*)
            deny "git commit $a stages every tracked change. Stage by explicit file path, then commit." ;;
        esac
      done
      ;;
    merge)
      ff=0
      for a in "${args[@]}"; do
        case "$a" in --ff-only | --abort | --quit) ff=1 ;; esac
      done
      [ "$ff" = 1 ] || deny "git merge without --ff-only. The Deliver step merges with --ff-only and stops if it fails."
      ;;
    pull)
      ff=0
      for a in "${args[@]}"; do
        case "$a" in --ff-only) ff=1 ;; esac
      done
      [ "$ff" = 1 ] || deny "git pull without --ff-only merges or rebases. The Deliver step merges with --ff-only and stops if it fails."
      ;;
    rebase)
      deny "git rebase is not part of a run. The Deliver step stops when --ff-only fails."
      ;;
  esac
done <<<"$segments"
exit 0
