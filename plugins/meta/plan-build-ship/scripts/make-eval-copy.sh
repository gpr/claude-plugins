#!/usr/bin/env bash
# Build one run copy for a skill eval, as references/eval_isolation.md says.
#
#   make-eval-copy.sh copy <repo> <dest> <with|without> <skill-name> [<ref>]
#   make-eval-copy.sh gate <dest> <skill-name>
#
# copy: clone <repo> at <ref> (default HEAD) into <dest> as a single orphan
# commit with no remote, reflog or other refs. In a "without" copy it first
# deletes every skills/<skill-name> directory and every line that names the
# skill in CLAUDE.md files, .claude/rules/ and other SKILL.md or agent files,
# then runs the gate.
# gate: exit 1 and list the files if the history still names the skill.
# Run it again after committing the eval seed.
set -euo pipefail

die() { echo "make-eval-copy: $*" >&2; exit 2; }

gate() {
  local dest=$1 skill=$2 n
  git -C "$dest" rev-parse --git-dir >/dev/null 2>&1 || die "$dest is not a git repo"
  n=$(git -C "$dest" log -p --all | grep -c -F -- "$skill" || true)
  if [ "$n" -ne 0 ]; then
    echo "GATE FAIL: $n history lines name $skill. Files that still name it:"
    git -C "$dest" grep -l -F -- "$skill" || true
    echo "Remove those mentions, rebuild the copy, and do not start the runs."
    return 1
  fi
  echo "GATE OK: no history line names $skill."
}

scrub() {
  local skill=$1 f
  find . -path ./.git -prune -o -type d -path "*/skills/$skill" -print0 | xargs -0r rm -rf
  while IFS= read -r -d '' f; do
    case "$f" in
      CLAUDE.md | */CLAUDE.md | .claude/rules/* | */.claude/rules/* | SKILL.md | */SKILL.md | agents/*.md | */agents/*.md)
        grep -v -F -- "$skill" "$f" >"$f.tmp" || true
        mv "$f.tmp" "$f" ;;
    esac
  done < <(git grep -z -l -F -- "$skill" || true)
}

case "${1:-}" in
  copy)
    [ $# -ge 5 ] || die "usage: copy <repo> <dest> <with|without> <skill-name> [<ref>]"
    repo=$2 dest=$3 mode=$4 skill=$5 ref=${6:-HEAD}
    case "$mode" in with | without) ;; *) die "mode must be with or without" ;; esac
    [ ! -e "$dest" ] || die "$dest already exists"
    sha=$(git -C "$repo" rev-parse --verify -q "$ref^{commit}") || die "$ref is not a commit in $repo"
    git clone -q --no-local "$repo" "$dest"
    dest=$(cd "$dest" && pwd)
    cd "$dest"
    git checkout -q --detach "$sha"
    git checkout -q --orphan clean
    [ "$mode" = without ] && scrub "$skill"
    git add -A
    git -c user.name=eval -c user.email=eval@localhost commit -q -m "state before the change"
    git for-each-ref --format='%(refname)' | grep -v '^refs/heads/clean$' | xargs -r -n1 git update-ref -d
    git remote remove origin
    git reflog expire --expire=now --all
    git gc -q --prune=now
    echo "copy: $dest ($mode $skill, from $ref)"
    if [ "$mode" = without ]; then
      gate "$dest" "$skill"
      echo "Next: commit the eval seed, then run: $0 gate $dest $skill"
    else
      echo "Next: commit the eval seed."
    fi
    ;;
  gate)
    [ $# -eq 3 ] || die "usage: gate <dest> <skill-name>"
    gate "$2" "$3"
    ;;
  *) die "usage: copy <repo> <dest> <with|without> <skill-name> [<ref>] | gate <dest> <skill-name>" ;;
esac
