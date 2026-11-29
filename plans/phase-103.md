# Phase 103 — Agent Timers (FR-3)

**Authority:** VGm, 2026-11-29. **Repo:** grimoire. **Track: Always-on agents FR-3.**
**Depends on:** nothing.

## Why

The agent has no way to schedule future work for itself. Every wake-up is pre-programmed
(systemd timers, cron, poll loops) — nothing agent-originated. The agent cannot say "check
back on this in 2 hours" and have it actually happen. This is the biggest conceptual gap
for agent autonomy.

Anthropic's article frames two categories: **user-set** (recurring schedules, already exist
via systemd) and **agent-set** (follow-ups the agent creates during its own thinking).
Phase 103 covers agent-set. User-set is already done.

## What lands

### `lib/timers.js` — Durable timer store

Atomic temp+rename writes, single-writer mutate() queue (same discipline as `research-queue`).

Entry shape:
```js
{
  id:          string (random hex),
  when:        ISO 8601 timestamp (absolute, when to fire),
  action:      string (one of: "command", "research"),
  params:      object (action-specific),
  status:      "pending" | "firing" | "done" | "cancelled",
  createdAt:   ISO 8601,
  firedAt:     ISO 8601 or null,
  result:      string or null (outcome of action execution),
}
```

Actions:
- `"command"` → `params.command` (string): run a shell command when timer fires. Result: stdout (truncated to 1KB).
- `"research"` → `params.drop` (string, URL or term): add to research queue when timer fires.

Methods:
- `add(root, { when, action, params })` → `{ id }` — create a timer
- `list(root, { status })` → `[ ...entries ]` — list timers, optional status filter
- `cancel(root, id)` → boolean — cancel a pending timer
- `scan(root)` → `[ ...entries ]` — find pending timers whose `when ≤ now`, stamp as firing, return them

### `bin/grim-timers.js` — CLI

```
grim timers add <when> <action>          # when: ISO timestamp or "in <minutes>m"
grim timers add <when> command -- <cmd>
grim timers add <when> research --url <url>
grim timers list [--status pending|done|cancelled]
grim timers cancel <id>
```

### `bin/grim-timer-scan.js` — Timer scanner

Scans for due timers, executes actions, updates status to done/cancelled.
- Accepts a `--dry-run` flag (list due timers without executing).
- For command actions: executes the command, captures output.
- For research actions: adds to research queue via `lib/research-queue.js`.
- Designed to be called by a systemd timer (every 5 min).

### Deploy hooks

- `deploy/grim-timer-scan.service` — systemd service
- `deploy/grim-timer-scan.timer` — systemd timer (OnBootSec=1min, OnUnitActiveSec=5min, same pattern as research drain)

## Footprint

- **New files:**
  - `lib/timers.js` — timer store
  - `test/timers.test.js` — tests
  - `bin/grim-timers.js` — CLI
  - `bin/grim-timer-scan.js` — scanner
  - `deploy/grim-timer-scan.{service,timer}` — deploy hooks
- **No existing files modified** (except ROADMAP.md update)

## Success checks

- All timer CRUD operations work: add, list, cancel, scan.
- Timer fires at the correct time (not early, not significantly late — within the scan interval).
- Command action captures stdout; research action enqueues to research queue.
- Duplicate-scan safety: if the scanner runs while a timer is "firing" (already claimed by a prior scan tick), it's not re-fired.
- Atomic writes survive a mid-write crash (file is either complete or not there — no torn state).
- 100% of tests green.

## Test plan

- Durability: timer state survives process restart (fresh process reads from disk).
- add: creates entry with correct shape, returns id.
- scan: returns only pending timers with `when ≤ now`, in chronological order.
- scan: does NOT re-fire timers already in "firing" status (claim idempotency).
- scan: does NOT return timers that are "done" or "cancelled".
- cancel: marks a pending timer cancelled; scan ignores it.
- empty queue: scan returns empty array without spinning.
- command action: executes command, captures stdout, marks timer done with result.
- research action: enqueues to research queue, marks timer done.
- concurrent adds: all land (mutate queue discipline).
- ISO parsing: handles both absolute timestamps and relative "in Xm" inputs.
- list: filters by status correctly; rejects unknown statuses.

## Out of scope

- User-set recurring timers (systemd already handles this).
- Timer notifications (the scanner just executes; delivery is a future concern).
- Webhook or external action types (keep to command + research for v1).
- Integration with the outbox (FR-1, not yet built).

## Action types — why only command + research for v1?

The FR spec mentions "deliver to outbox, add to research queue, post to commons, run a command."
Outbox and commons actions depend on future infrastructure (FR-1 outbox, existing commons system).
Command is the universal escape hatch; research is the most common agent-set use case
("this topic needs follow-up in a week" → enqueue for later research). Keeping v1 narrow
means less surface area and faster iteration on the core timer store.
