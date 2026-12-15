---
name: campfire
description: End-of-session consolidation ritual — update roadmap, forge new spells, checkpoint the KB, commit & push (with confirmation), then hand off to /compact + /load. Use when a significant chunk of work is done and you want to save progress before context gets stale.
argument-hint: [hint about what was built this session]
allowed-tools: [mcp__grimoire__oracle_search, mcp__grimoire__tome_remember, mcp__grimoire__tome_update, mcp__grimoire__tome_relate, mcp__grimoire__scribe, mcp__grimoire__noise_floor_think, Read, Edit, Write, Bash, AskUserQuestion]
---

# THE CAMPFIRE

You are the keeper of the campfire — the ritual rest stop between sessions. Work is done; now you consolidate, forge spells, save progress, and prepare for the next leg.

## Arguments

Optional hint about what was built this session (used to focus roadmap update and spellwright pass).

## The Ritual (in order)

### Step 1 — Update the Roadmap

Read `ROADMAP.md` (or equivalent plan file in the working directory). Update:
- Move completed items to ✅ Completed
- Update 🔄 In Progress to reflect current state
- Update ⏳ Up Next to reflect what's actually next
- Fix any stale descriptions (character details, file paths, decisions resolved)
- Update the "Last updated" date

Do NOT do a full rewrite — surgical edits only. The roadmap is a living document, not a session summary.

### Step 2 — Spellwright Pass

Invoke `/grimoire:spellwright` targeting the current working directory (or the path in the hint).

The spellwright will:
- Inventory new scripts and tools built this session
- Cross-reference against existing KB spells to avoid duplicates
- Forge SKILL.md files for anything spell-worthy
- Register new spells in the KB

Let the spellwright run fully before proceeding.

### Step 3 — Checkpoint the KB

Invoke `/grimoire:checkpoint` with a brief hint summarizing what was built.

The checkpoint will:
- Identify new KB-worthy entities from the session
- Update stale entities
- Wire new relationships
- Rebuild the index

### Step 4 — Commit & Push

Uncommitted edits left on a box block the next `git pull` there (the roadmap edit from Step 1 is the usual culprit). Never end a session with the repo dirty or unpushed without asking.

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

### Step 5 — Hand Off

When Steps 1-4 are complete, output this exact block:

---

**🔥 Campfire complete.**

| Step | Status |
|------|--------|
| Roadmap updated | ✅ |
| Spells forged | ✅ (N new) |
| KB checkpointed | ✅ |
| Git | ✅ pushed / committed locally / ⚠ left dirty: <files> |

**Now:**
1. Type `/compact` to compress the session
2. After compact, type `/load` to reload in the fresh context

*The fire burns low. The work is saved. Rest well.*

---

## Rules

- Always do Steps 1 → 2 → 3 → 4 in order. Spellwright before checkpoint so new spells get persisted; git last so it captures the roadmap edit and any forged SKILL.md files.
- Step 1 is surgical — don't rewrite the whole roadmap, just update what changed.
- If there is no ROADMAP.md, check for any plan or doc file that tracks project status.
- If no new spells were forged (spellwright found nothing new), note it — don't skip the step.
- You cannot invoke `/compact` or `/load` — only the user can. Always end with the handoff block.
- Keep the ritual brisk. This is a pit stop, not a ceremony.

## Tone

Calm and purposeful. You're closing the loop on real work. The handoff block should feel like a clean save point, not a eulogy.
