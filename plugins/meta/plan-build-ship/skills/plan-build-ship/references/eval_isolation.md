# Run copies for a skill eval

Read this when the change adds or edits a skill. Each eval case runs twice, with the skill and
without it (the baseline). A baseline that can read the skill text measures nothing.

## One copy per run

`make-eval-copy.sh copy <repo> <dest> <with|without> <skill-name> [<ref>]` (path in SKILL.md)
does steps 1, 2 (without the seed), 4 and the gate. It deletes only the skill directory and the
lines in CLAUDE.md, rules, SKILL.md and agent files; the gate lists any other file that still
names the skill. Commit the seed, then run `make-eval-copy.sh gate <dest> <skill-name>`.

1. `git clone` the repo into the scratchpad, one clone per run.
2. `git checkout --orphan clean`. In the baseline copy, first delete the skill directory and
   each line that names the skill (CLAUDE.md, rules, other skills).
3. Commit the state before the change, then commit the seed of the eval case. The history has
   two commits.
4. Delete the old branch, `git remote remove origin`,
   `git reflog expire --expire=now --all`, `git gc --prune=now`.
5. Install the dependencies in the copy.

Gate: in the baseline copy, `git log -p --all | grep -c <skill-name>` prints 0. Start the runs
only then. Why: an agent reads `git show HEAD`; a commit that removes the skill shows its text.

## What differs in a copy

- Hooks and path-scoped rules of the project do not fire. Give the validator command in the
  prompt, the same text for both configurations.
- Do not count on the CLAUDE.md of the copy to load. Tell both configurations to read it.

## Grading

- Check the files on disk with a script. Read a report only for what the files cannot show.
- A baseline run that reports seeing the skill is discarded: rebuild its copy and run it again.
- Run all configurations of a case in the same turn, on the model the skill names.
