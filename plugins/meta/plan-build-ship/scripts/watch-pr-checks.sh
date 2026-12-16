#!/usr/bin/env bash
# Monitor: after a plan-build-ship or spec-plan-build-ship run delivers its draft PR, print one line
# per CI check state change, then exit when every check has finished.
set -u
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=scripts/lib.sh
. "$here/lib.sh"

interval=${PBS_POLL_SECONDS:-60}
command -v gh >/dev/null && command -v jq >/dev/null || exit 0
# No remote: the Deliver step merges locally and opens no PR.
[ -n "$(git remote 2>/dev/null)" ] || exit 0

# Wait until a run on this branch has a Deliver section, meaning the PR exists.
# Only a journal written after this monitor started counts: a Deliver section
# left by an earlier run on the branch (before "start fresh") is stale.
started=$(mktemp) || exit 0
trap 'rm -f "$started"' EXIT
while :; do
  change_dir=$(pbs_change_dir "$PWD") &&
    [ "$change_dir/journal.md" -nt "$started" ] && pbs_delivered "$change_dir" && break
  sleep "$interval"
done

pr=$(gh pr view --json number,url --jq '"#\(.number) \(.url)"' 2>/dev/null) || {
  echo "plan-build-ship: no PR found for this branch, or gh is not signed in; not watching CI."
  exit 0
}

prev=""
empty=0
while :; do
  cur=$(gh pr checks --json name,bucket,link \
    --jq 'sort_by(.name)[] | "\(.bucket)\t\(.name)\t\(.link)"' 2>/dev/null) || cur=""
  if [ -z "$cur" ] && [ -z "$prev" ]; then
    empty=$((empty + 1))
    [ "$empty" -lt 10 ] || { echo "PR $pr: no CI checks reported; not watching CI."; exit 0; }
  fi
  if [ -n "$cur" ] && [ "$cur" != "$prev" ]; then
    while IFS=$'\t' read -r bucket name link; do
      grep -qxF "$bucket"$'\t'"$name"$'\t'"$link" <<<"$prev" && continue
      case "$bucket" in
        fail) echo "PR $pr: FAIL $name, $link. Read the log with gh run view --log-failed, propose a fix as a new commit, and ask before pushing." ;;
        pass) echo "PR $pr: pass $name" ;;
        pending) ;;
        *) echo "PR $pr: $bucket $name" ;;
      esac
    done <<<"$cur"
    prev="$cur"
    grep -q '^pending' <<<"$cur" || { echo "PR $pr: all checks finished."; exit 0; }
  fi
  sleep "$interval"
done
