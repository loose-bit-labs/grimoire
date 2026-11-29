# Phase 104 — Outbox (FR-1: Paced Output Delivery)

**Authority:** VGm, 2026-11-29. **Repo:** grimoire. **Track: Always-on agents FR-1.**
**Depends on:** nothing.

## Why

Anthropic's "Building Always-On Agents" article identifies outbox as one of three core
primitives (event inbox, timers, durable memory). Grimoire has the inbox (research queue)
and timers (phase 103) but no output delivery primitive. Every result goes out immediately
when ready — no pacing, no "start quiet" behavior, no deferred delivery.

Key insight from the article: *"It's better for the agent to start quiet and then earn more
of the user's attention over time."*

## What lands

### `lib/outbox.js` — Durable message queue

Atomic temp+rename writes, single-writer mutate() queue (same discipline as research-queue,
timers).

Entry shape:
```js
{
  id:            string (random hex),
  to:            string (destination identifier — e.g. channel id, room name, user id),
  msg:           string (message content),
  state:         "pending" | "delivering" | "delivered" | "silent",
  createdAt:     ISO 8601,
  deliveredAt:   ISO 8601 or null,
  deliverBy:     ISO 8601 or null (null = now, set for delayed delivery),
  attempt:       number (delivery attempt count, for backoff),
}
```

States:
- `pending` — ready for delivery
- `delivering` — scanner is processing (claim)
- `delivered` — successfully delivered
- `silent` — queued but not proactively delivered; for later review

Methods:
- `add(root, { to, msg, deliverBy })` → `{ id }` — add a message
- `list(root, { state })` → `[ ...entries ]` — list messages
- `scan(root, max = 5)` → `[ ...entries ]` — claim up to N pending/delivering messages for
  delivery. Skips messages with `deliverBy > now` (delayed). Increments `attempt` on
  re-claims (backoff tracking).

### `bin/grim-outbox.js` — CLI

```
grim outbox add <to> <msg> [--delay <seconds>]    Add a message
grim outbox list [--state pending|delivered|silent]  List messages
grim outbox cancel <id>                             Cancel a pending message
```

### `bin/grim-outbox-scan.js` — Outbox scanner

Scans for pending messages, marks them as delivered/silent, logs delivery to journal.
- Accepts `--dry-run` flag (list due messages without marking delivered).
- In v1: logs each delivery to journal (no external delivery — Swandive owns Discord
  integration, which is in the flimflams repo).
- Designed to be called by a systemd timer (every 5 min, or whenever outbox messages arrive).

The actual Discord delivery will be added by Swandive later — it subscribes to outbox
delivery events (the `delivered` state transition) and posts embeds. For now, the outbox
is the *store*; the *delivery* is a simple log.

### Deploy hooks

- `deploy/grim-outbox-scan.service` — systemd service
- `deploy/grim-outbox-scan.timer` — systemd timer (OnBootSec=1min, OnUnitActiveSec=5min)

## Footprint

- **New files:**
  - `lib/outbox.js` — outbox store
  - `test/outbox.test.js` — tests
  - `bin/grim-outbox.js` — CLI
  - `bin/grim-outbox-scan.js` — scanner
  - `deploy/grim-outbox-scan.{service,timer}` — deploy hooks
- **No existing files modified** (except ROADMAP.md + grim.js dispatch)

## Success checks

- All outbox CRUD operations work: add, list, cancel, scan.
- `scan` respects `deliverBy` — messages with future deliverBy are NOT claimed.
- Backoff: a message that was previously "delivering" and wasn't completed gets a higher
  attempt count (scan increments it).
- Atomic writes survive a mid-write crash.
- Silent messages are never claimed by scan.
- 100% of tests green.

## Why v1 delivery is log-only

The outbox is a *primitive* — a durable queue that any front-end can drain. Swandive
(Discord bot) lives in the flimflams repo, not here. Adding Discord delivery here would
couple this repo to flimflams in a way that doesn't survive repo boundaries.

Instead, the outbox provides the *shape* (to + msg + state + deliverBy) that Swandive can
consume later. For v1, `grim outbox-scan` logs deliveries to journal. The user can verify
messages land in the outbox, are scanned, and marked delivered.

## Design notes

- No rate-limiting built into the store (that's a scanner concern).
- No "silent mode" escalation (agent starts quiet, earns attention) — that's a policy
  decision Swandive makes based on the outbox entries.
- `deliverBy` is absolute ISO 8601, not relative seconds. The CLI accepts `--delay Ns`
  and converts to `deliverBy`.
