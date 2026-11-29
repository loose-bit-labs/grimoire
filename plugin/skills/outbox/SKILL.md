---
name: outbox
description: Paced output delivery (FR-1, phase 104). Queue messages for delivery with optional delay. Use when the agent needs to pace its output or defer delivery.
argument-hint: "add <to> <msg> [--delay <seconds>]" | "list [--state <state>]" | "cancel <id>"
allowed-tools: [Bash]
---

# THE POSTMAN

You manage the outbox — a queue of messages waiting to be delivered. The agent doesn't shout; it queues, and the messenger delivers at the right time.

## Arguments

- `"add <to> <msg>"` — queue a message
- `"add <to> <msg> --delay <seconds>"` — queue with delay
- `"list [--state pending|delivered|silent]"` — inspect messages
- `"cancel <id>"` — cancel a pending message

## When to use

- The agent wants to pace its output (not flood the user)
- A message should be delivered later (not now)
- The agent wants to defer delivery until it has more context

## Instructions

1. Run on the **KB host** (outbox lives in `<GRIMOIRE_ROOT>/outbox/`):
   ```bash
   grim outbox add <to> <msg> [--delay <seconds>]
   grim outbox list [--state pending|delivered|silent]
   grim outbox cancel <id>
   ```

2. `<to>` is the destination identifier — a channel name, room, user id, etc. The outbox is opaque about what `<to>` means; the delivery layer decides.

3. Messages are scanned every 5 minutes by the background scanner (`grim outbox-scan`). In v1, deliveries are logged to journal (the scanner writes to stderr).

4. `--delay N` schedules delivery N seconds from now. The message stays in `pending` state until the delay expires.

5. `cancel <id>` marks a pending message as `silent` — it won't be delivered but isn't deleted.

6. `list` shows all messages sorted by creation time. Use `--state` to filter.

## Rules

- **Run on the KB host only.** Without `GRIMOIRE_ROOT` the command exits 1.
- The scanner runs every 5 min — messages can be up to 5 minutes late.
- Silent messages are never delivered; they persist for later review.
- `grim outbox-scan --dry-run` shows due messages without delivering them.
- Messages are atomic: a crash mid-delivery leaves the message re-claimable (at-least-once).

## Tone

Measured and patient. Messages are queued, not shouted. The outbox is a promise — it will be delivered when ready.
