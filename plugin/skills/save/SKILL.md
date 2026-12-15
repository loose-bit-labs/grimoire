---
name: save
description: Save the current session to Grimoire — summary, decisions, things learned, next steps. Run at the end of a work session.
argument-hint: [summary]
allowed-tools: [mcp__grimoire__session_save, mcp__grimoire__tome_remember, mcp__grimoire__tome_relate, mcp__grimoire__noise_floor_think, Bash, AskUserQuestion]
---

# /save — Write Save

Close the current session and persist everything worth keeping.

## Arguments

Optional summary hint: $ARGUMENTS

## Instructions

1. Review the conversation and extract:
   - **Summary**: 2-3 sentences — what was accomplished
   - **Decisions**: concrete choices made (as JSON array of strings)
   - **Learned**: things discovered, bugs fixed, patterns noticed (as JSON array of strings)
   - **Next steps**: specific follow-up actions (as JSON array of strings)

2. If any new entities were discovered (people, projects, concepts, systems) that aren't in the KB yet, call `mcp__grimoire__tome_remember` for each

3. If any relationships between existing entities were established, call `mcp__grimoire__tome_relate`

4. **Commit & push check** — follow the procedure below *before* saving, so the summary can record what landed (commit hashes) or what was left uncommitted (put that in next steps).

5. Call `mcp__grimoire__session_save` with the full summary object. If this conversation already saved (or started) a session, pass its `@id` as `sessionId` so the save updates that record. Otherwise omit `sessionId`, and a new session is created. Never pass the ID of an interrupted session from the briefing unless this conversation is resuming that work.

6. Post a brief thought to the noise floor via `mcp__grimoire__noise_floor_think`:
   - type: "decision"
   - text: one-line summary of the session

7. Confirm: *"Save complete. See you next load."*

## Commit & push check

Uncommitted edits left on a box block the next `git pull` there (a roadmap edit is the usual culprit). Never end a session with the repo dirty or unpushed without asking.

For the working-directory repo (and the grimoire repo, if different and touched this session), run:

```bash
git status -sb
```

- **Clean and not `[ahead N]`** → note "clean" and move on.
- **Dirty or ahead** → show the user the list of changed files and unpushed commits, then **ask** (AskUserQuestion) whether to:
  1. **Commit + push** — commit only this session's changes (by name, never `git add -A`; leave unrelated or untracked debris alone and say so), with a conventional message, then `git push`
  2. **Commit only** — commit locally, don't push
  3. **Leave it** — do nothing, but say plainly what's left uncommitted so the next session or box isn't surprised

Never commit or push without that answer. If the push is rejected (behind origin), `git pull --rebase` and retry once; on conflict, stop and report.

**Conflicts (pull, rebase, or stash pop):** never resolve by taking one side wholesale — "keep mine", "keep upstream", `--ours`/`--theirs`, or re-committing your local copy of the file. First show the user what the *other* side would lose (`git diff <yours> <theirs> -- <file>`) and merge by hand so both sides' content survives. A resolution that deletes more than it adds is a red flag — stop and ask. (2026-12-15: a "keep upstream" resolution on meinherz re-committed a stale local ROADMAP.md and silently dropped ~30 lines of other sessions' work.)

## JSON format rules

All list fields (decisions, learned, nextSteps) must be arrays of strings — no nested objects, no markdown inside strings.
