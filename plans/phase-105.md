# Phase 105 — Feedback Loop (FR-5: Research Result Evaluation)

**Authority:** VGm, 2026-11-29. **Repo:** grimoire. **Track: Always-on agents FR-5.**
**Depends on:** research-queue (phase 84).

## Why

Swandive posts research results but has no feedback channel. Users can react 👍/👎/🔄/❌ to
results, but there's no structured way to capture, store, or act on that feedback. The queue
doesn't know if a result was useful, wrong, or needs follow-up.

Anthropic's pattern: user replies route back into the event inbox. User corrections feed
into memory.

## What lands

### `lib/feedback.js` — Durable feedback store

Atomic temp+rename writes, single-writer mutate() queue (same discipline as research-queue).

Entry shape:
```js
{
  id:          string (random hex),
  entryId:     string (research queue entry id),
  reaction:    string (one of: thumbsup, thumbsdown, followup, ignore),
  comment:     string or null,
  createdAt:   ISO 8601,
}
```

Reactions:
- `thumbsup` — useful result
- `thumbsdown` — wrong result
- `followup` — needs follow-up
- `ignore` — irrelevant/wrong topic

Methods:
- `add(root, { entryId, reaction, comment })` → `{ id }` — record feedback
- `list(root, { entryId })` → `[ ...entries ]` — list feedback for an entry
- `count(root, entryId)` → `{ thumbsup, thumbsdown, followup, ignore }` — aggregate counts
- `listFeedback(root)` → `[ ...entries ]` — list all feedback, optionally with entry summary

### `lib/research-queue.js` extension

Research queue entries gain a `feedbackCount` field:
```js
feedbackCount: { thumbsup: 0, thumbsdown: 0, followup: 0, ignore: 0 }
```

- `list(root)` returns entries with their `feedbackCount` populated
- This is computed from the feedback store on each list call (no need to mutate entries)

### `bin/grim-research.js` extension

- `grim research queue list` — shows feedback counts next to each entry
  ```
  abc123  pending  https://example.com/topic  👍 2  👎 1  🔄 0
  ```
- `grim research queue feedback <entry_id> <reaction> [--comment <text>]` — record feedback
  (thin CLI wrapper over feedback store)

### Deploy hooks

- None needed — feedback is a store + CLI, no scanner.

## Footprint

- **New files:**
  - `lib/feedback.js` — feedback store
  - `test/feedback.test.js` — tests
- **Modified files:**
  - `lib/research-queue.js` — add feedbackCount to list output
  - `bin/grim-research.js` — add `queue feedback` subcommand + feedback display in `queue list`
- **No deploy hooks** — feedback is event-driven (Swandive records reactions), not timed

## What's NOT in this phase

- **Discord reaction handlers** — Swandive's Discord bot (in flimflams repo) handles reaction
  events and calls `grim research queue feedback`. This phase provides the CLI; Swandive
  wires the Discord → CLI bridge.
- **Adaptive diving** — long-term goal: swandive's strategy adapts based on feedback patterns.
  Not implemented here; feedback data just needs to exist first.
- **Feedback on outbox messages** — not needed; outbox messages don't need the same
  quality signal as research results.

## Success checks

- `add` creates feedback with correct shape, linked to entryId.
- `list` returns feedback for a given entryId.
- `count` returns correct aggregation.
- `research-queue list` returns entries with feedbackCount populated.
- `grim research queue feedback <id> <reaction>` records feedback via CLI.
- `grim research queue list` shows feedback counts.
- Duplicate feedback for same reaction on same entryId: rejected (idempotent per reaction).
- Unknown reaction rejected.
- Missing/invalid entryId rejected (no feedback for ghost entries).
- 100% of tests green.

## Test plan

- add: creates entry with correct shape
- add: rejects unknown reaction
- add: rejects missing entryId
- add: rejects entryId that doesn't exist in research queue
- add: duplicate reaction on same entryId rejected (idempotent)
- list: returns feedback filtered by entryId
- list: empty returns empty array
- count: correct aggregation
- count: returns zeros for entry with no feedback
- research-queue list: feedbackCount populated correctly
- CLI: feedback command records feedback
- CLI: list shows feedback counts
